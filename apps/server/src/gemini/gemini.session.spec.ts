import WebSocket from "ws";
import { GeminiSession, USER_QUIET_MS } from "./gemini.session";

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
type FakeSocket = any;

describe("GeminiSession system notes", () => {
  let client: FakeSocket;
  let gemini: FakeSocket;
  let session: GeminiSession;
  let unsubscribe: jest.Mock;

  const fromGemini = (msg: object) =>
    gemini.emit("message", Buffer.from(JSON.stringify(msg)));
  const notesSent = () =>
    gemini.sent.filter((m: any) =>
      m.clientContent?.turns?.[0]?.parts?.[0]?.text?.startsWith(
        "[Grok update]",
      ),
    );

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.instances = [];
    client = new FakeSocket();
    unsubscribe = jest.fn();
    session = new GeminiSession(
      client as any,
      "key",
      "conv",
      "user-1",
      { updateTokens: jest.fn() } as any,
      [],
      { subscribe: jest.fn().mockReturnValue(unsubscribe) },
    );
    gemini = FakeSocket.instances[1];
    gemini.emit("open");
    fromGemini({ setupComplete: {} });
  });

  afterEach(() => jest.useRealTimers());

  const update = {
    agentId: "bc-dark",
    state: "finished" as const,
    note: "[Grok update] Session is now finished.",
    card: { type: "grok" as const, data: { kind: "session" } },
  };

  it("sends the card to the client and the note when idle", () => {
    session.onAgentUpdate(update);
    expect(client.sent).toContainEqual({
      type: "content",
      integration: update.card,
    });
    expect(notesSent()).toHaveLength(1);
    expect(notesSent()[0].clientContent.turnComplete).toBe(true);
  });

  it("waits for the model to finish its turn", () => {
    fromGemini({ serverContent: { modelTurn: { parts: [{ text: "Hi" }] } } });
    session.onAgentUpdate(update);
    expect(notesSent()).toHaveLength(0);

    fromGemini({ serverContent: { turnComplete: true } });
    expect(notesSent()).toHaveLength(1);
  });

  it("waits until the user has been quiet", () => {
    fromGemini({ serverContent: { inputTranscription: { text: "so" } } });
    session.onAgentUpdate(update);
    expect(notesSent()).toHaveLength(0);

    jest.advanceTimersByTime(USER_QUIET_MS);
    expect(notesSent()).toHaveLength(1);
  });

  it("batches notes queued while busy into one turn", () => {
    fromGemini({ serverContent: { modelTurn: { parts: [{ text: "Hi" }] } } });
    session.onAgentUpdate(update);
    session.onAgentUpdate({ ...update, note: "[Grok update] Another." });
    fromGemini({ serverContent: { turnComplete: true } });
    expect(notesSent()).toHaveLength(1);
    expect(notesSent()[0].clientContent.turns[0].parts[0].text).toContain(
      "Another.",
    );
  });

  it("flushes queued notes after an interruption", () => {
    fromGemini({ serverContent: { modelTurn: { parts: [{ text: "Hi" }] } } });
    session.onAgentUpdate(update);
    fromGemini({ serverContent: { interrupted: true } });
    expect(notesSent()).toHaveLength(1);
  });

  it("treats loud microphone audio as speech, but not silence", () => {
    session.sendAudio(Buffer.alloc(3200));
    session.onAgentUpdate(update);
    expect(notesSent()).toHaveLength(1);

    const loud = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++)
      loud.writeInt16LE(i % 2 ? 8000 : -8000, i * 2);
    fromGemini({ serverContent: { modelTurn: { parts: [{ text: "Ok" }] } } });
    fromGemini({ serverContent: { turnComplete: true } });
    session.sendAudio(loud);
    session.onAgentUpdate({ ...update, note: "[Grok update] Second." });
    expect(notesSent()).toHaveLength(1);
    jest.advanceTimersByTime(USER_QUIET_MS);
    expect(notesSent()).toHaveLength(2);
  });

  it("unsubscribes on destroy", async () => {
    await Promise.resolve();
    session.destroy();
    expect(unsubscribe).toHaveBeenCalled();
  });
});

describe("GeminiSession profile setup", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });

  function createSession(
    profile: {
      voiceName: string;
      defaultLanguage: string;
      personalityPrompt: string | null;
    },
    tools: any[] = [],
  ) {
    const client = new FakeSocket();
    const session = new GeminiSession(
      client as any,
      "key",
      "conv",
      "user-1",
      { updateTokens: jest.fn() } as any,
      tools,
      undefined,
      profile,
    );
    const gemini = FakeSocket.instances[1];
    gemini.emit("open");
    return { session, gemini };
  }

  it("enforces server-side voiceName even if the client sends a different speechConfig", () => {
    const { session, gemini } = createSession({
      voiceName: "Aoede",
      defaultLanguage: "auto",
      personalityPrompt: null,
    });

    session.sendSetup({
      model: "models/gemini-3.1-flash-live-preview",
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } },
        },
      },
      systemInstruction: "You are Puding.",
    });

    const setup = gemini.sent[0].setup;
    expect(setup.generationConfig.speechConfig).toEqual({
      voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } },
    });
    const text: string = setup.systemInstruction.parts[0].text;
    expect(text).toBe("You are Puding.");
  });

  it("layers base identity, tool instructions, default language, and delimited personality in order", () => {
    const tool = {
      name: "grok_start",
      declaration: { name: "grok_start" },
      instructions: "Always ask for confirmation before starting Grok.",
      execute: jest.fn(),
    };
    const { session, gemini } = createSession(
      {
        voiceName: "Kore",
        defaultLanguage: "he",
        personalityPrompt: "Speak like a calm pirate.",
      },
      [tool],
    );

    session.sendSetup({
      model: "models/gemini-3.1-flash-live-preview",
      systemInstruction: "You are Puding.",
    });

    const setup = gemini.sent[0].setup;
    expect(setup.generationConfig.speechConfig).toEqual({
      voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
    });
    const text: string = setup.systemInstruction.parts[0].text;
    const baseIdx = text.indexOf("You are Puding.");
    const toolIdx = text.indexOf(
      "Always ask for confirmation before starting Grok.",
    );
    const langIdx = text.indexOf("Default reply language: Hebrew.");
    const personalityIdx = text.indexOf("<user_personality>");
    const promptIdx = text.indexOf("Speak like a calm pirate.");

    expect(baseIdx).toBeGreaterThanOrEqual(0);
    expect(toolIdx).toBeGreaterThan(baseIdx);
    expect(langIdx).toBeGreaterThan(toolIdx);
    expect(personalityIdx).toBeGreaterThan(langIdx);
    expect(promptIdx).toBeGreaterThan(personalityIdx);
    expect(text).toContain("</user_personality>");
  });
});
