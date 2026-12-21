import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from "@nestjs/common";
import WebSocket from "ws";
import { ConfigService } from "../config/config.service";
import { UsageLimiter } from "../database/usage-limiter";
import { wrapPcmAsWav } from "./pcm-to-wav";
import {
  PREVIEW_TIMEOUT_MS,
  VoicePreviewService,
} from "./voice-preview.service";

jest.mock("ws", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { EventEmitter } = require("events");
  class FakeSocket extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    static instances: FakeSocket[] = [];
    readyState = 1;
    sent: any[] = [];
    constructor() {
      super();
      FakeSocket.instances.push(this);
    }
    send(payload: string) {
      this.sent.push(JSON.parse(payload));
    }
    close() {
      this.readyState = 3;
    }
  }
  return { __esModule: true, default: FakeSocket };
});

const FakeSocket = WebSocket as any;

describe("wrapPcmAsWav", () => {
  it("writes a valid 44-byte RIFF/WAVE header around 24kHz mono 16-bit PCM", () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const wav = wrapPcmAsWav(pcm);
    expect(wav.length).toBe(48);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(4)).toBe(40);
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(40)).toBe(4);
    expect(wav.subarray(44)).toEqual(pcm);
  });
});

describe("VoicePreviewService", () => {
  let service: VoicePreviewService;
  let tryConsume: jest.Mock;
  let getGeminiApiKey: jest.Mock;

  beforeEach(() => {
    FakeSocket.instances = [];
    tryConsume = jest.fn().mockResolvedValue(true);
    getGeminiApiKey = jest.fn().mockReturnValue("gem-key");
    service = new VoicePreviewService(
      { getGeminiApiKey } as unknown as ConfigService,
      { tryConsume } as unknown as UsageLimiter,
    );
  });

  function drivePreviewSocket(pcm: Buffer) {
    const ws = FakeSocket.instances[FakeSocket.instances.length - 1];
    ws.emit("open");
    ws.emit("message", Buffer.from(JSON.stringify({ setupComplete: {} })));
    ws.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          serverContent: {
            modelTurn: {
              parts: [{ inlineData: { data: pcm.toString("base64") } }],
            },
            turnComplete: true,
          },
        }),
      ),
    );
    return ws;
  }

  it("synthesizes a 1-turn WAV preview and caches stock (voice, language) samples", async () => {
    const pcm = Buffer.from([10, 20, 30, 40]);
    const profile = {
      voiceName: "Aoede",
      defaultLanguage: "en",
      personalityPrompt: null,
    };

    const pending = service.synthesize("u1", profile);
    await Promise.resolve();
    const ws = drivePreviewSocket(pcm);
    const wav = await pending;

    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.subarray(44)).toEqual(pcm);
    expect(ws.sent[0].setup.generationConfig.speechConfig).toEqual({
      voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } },
    });
    expect(ws.sent[1].clientContent.turnComplete).toBe(true);
    expect(tryConsume).toHaveBeenCalledTimes(1);

    // Second stock request hits cache without opening a socket or consuming quota
    const cached = await service.synthesize("u2", profile);
    expect(cached).toEqual(wav);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(tryConsume).toHaveBeenCalledTimes(1);
  });

  it("bypasses stock cache when personalityPrompt is provided", async () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const profile = {
      voiceName: "Kore",
      defaultLanguage: "he",
      personalityPrompt: "Speak enthusiastically.",
    };

    const p1 = service.synthesize("u1", profile);
    await Promise.resolve();
    drivePreviewSocket(pcm);
    await p1;

    const p2 = service.synthesize("u1", profile);
    await Promise.resolve();
    drivePreviewSocket(pcm);
    await p2;

    expect(FakeSocket.instances).toHaveLength(2);
    expect(tryConsume).toHaveBeenCalledTimes(2);
  });

  it("returns 429 when the user exceeds the daily preview limit", async () => {
    tryConsume.mockResolvedValueOnce(false);
    await expect(
      service.synthesize("u1", {
        voiceName: "Puck",
        defaultLanguage: "auto",
        personalityPrompt: "Hi",
      }),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it("rejects and does not cache when Gemini closes mid-stream before turnComplete", async () => {
    const profile = {
      voiceName: "Charon",
      defaultLanguage: "en",
      personalityPrompt: null,
    };

    const p1 = service.synthesize("u1", profile);
    await Promise.resolve();
    const ws1 = FakeSocket.instances[FakeSocket.instances.length - 1];
    ws1.emit("open");
    ws1.emit("message", Buffer.from(JSON.stringify({ setupComplete: {} })));
    ws1.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          serverContent: {
            modelTurn: {
              parts: [
                { inlineData: { data: Buffer.from([1, 2]).toString("base64") } },
              ],
            },
          },
        }),
      ),
    );
    ws1.emit("close");
    await expect(p1).rejects.toThrow(ServiceUnavailableException);

    // Retry must not hit a cached truncated clip
    const p2 = service.synthesize("u2", profile);
    await Promise.resolve();
    drivePreviewSocket(Buffer.from([9, 8, 7, 6]));
    const wav = await p2;
    expect(wav.subarray(44)).toEqual(Buffer.from([9, 8, 7, 6]));
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("returns 503 when GEMINI_API_KEY is missing or the preview times out", async () => {
    getGeminiApiKey.mockReturnValueOnce("");
    await expect(
      service.synthesize("u1", {
        voiceName: "Puck",
        defaultLanguage: "auto",
        personalityPrompt: null,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    jest.useFakeTimers();
    const pending = service.synthesize("u1", {
      voiceName: "Fenrir",
      defaultLanguage: "auto",
      personalityPrompt: null,
    });
    await Promise.resolve();
    jest.advanceTimersByTime(PREVIEW_TIMEOUT_MS);
    await expect(pending).rejects.toBeInstanceOf(HttpException);
    jest.useRealTimers();
  });
});
