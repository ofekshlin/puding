import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import WebSocket from "ws";
import { ConfigService } from "../config/config.service";
import { UsageLimiter } from "../database/usage-limiter";
import { GeminiClientMessage, GeminiServerMessage } from "../types";
import { wrapPcmAsWav } from "./pcm-to-wav";
import { buildProfileInstructions, buildSpeechConfig } from "./profile-prompt";
import { UserProfile } from "./profile.types";

export const PREVIEW_MODEL = "models/gemini-3.1-flash-live-preview";
export const PREVIEW_TIMEOUT_MS = 10_000;
/** Cap at 12 seconds of 24kHz 16-bit mono PCM (576 KB). */
export const MAX_PREVIEW_PCM_BYTES = 24_000 * 2 * 12;
export const VOICE_PREVIEW_DAILY_LIMIT = 30;
export const VOICE_PREVIEW_METRIC = "voice_preview";

const PREVIEW_BASE_INSTRUCTION =
  "You are Puding, a friendly voice assistant. Speak a single short sentence (under 15 words) as a voice preview greeting.";
const PREVIEW_PROMPT =
  "Introduce yourself in one short, natural sentence as Puding.";

@Injectable()
export class VoicePreviewService {
  private readonly logger = new Logger(VoicePreviewService.name);
  private readonly stockCache = new Map<string, Buffer>();

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(UsageLimiter) private readonly usageLimiter: UsageLimiter,
  ) {}

  public async synthesize(
    userId: string,
    profile: UserProfile,
  ): Promise<Buffer> {
    const isStock = !profile.personalityPrompt;
    const cacheKey = `${profile.voiceName}:${profile.defaultLanguage}`;
    if (isStock) {
      const cached = this.stockCache.get(cacheKey);
      if (cached) return cached;
    }

    const apiKey = this.config.getGeminiApiKey();
    if (!apiKey) {
      throw new ServiceUnavailableException({ reason: "gemini_not_configured" });
    }

    const allowed = await this.usageLimiter.tryConsume(
      userId,
      VOICE_PREVIEW_METRIC,
      VOICE_PREVIEW_DAILY_LIMIT,
    );
    if (!allowed) {
      throw new HttpException(
        { reason: "rate_limited" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const pcm = await this.runLiveTurn(apiKey, profile);
    const wav = wrapPcmAsWav(pcm);
    if (isStock) {
      this.stockCache.set(cacheKey, wav);
    }
    return wav;
  }

  private runLiveTurn(apiKey: string, profile: UserProfile): Promise<Buffer> {
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${apiKey}`;

    return new Promise<Buffer>((resolve, reject) => {
      const ws = new WebSocket(url);
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close(1000, "Preview complete");
        }
        fn();
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(new ServiceUnavailableException({ reason: "preview_timeout" })),
        );
      }, PREVIEW_TIMEOUT_MS);

      ws.on("open", () => {
        const systemText = [
          PREVIEW_BASE_INSTRUCTION,
          ...buildProfileInstructions(profile),
        ].join("\n\n");

        const setupMsg: GeminiClientMessage = {
          setup: {
            model: PREVIEW_MODEL,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: buildSpeechConfig(profile),
            },
            systemInstruction: { parts: [{ text: systemText }] },
          },
        };
        ws.send(JSON.stringify(setupMsg));
      });

      ws.on("message", (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString()) as GeminiServerMessage;

          if (msg.setupComplete) {
            const turnMsg: GeminiClientMessage = {
              clientContent: {
                turns: [{ role: "user", parts: [{ text: PREVIEW_PROMPT }] }],
                turnComplete: true,
              },
            };
            ws.send(JSON.stringify(turnMsg));
            return;
          }

          const content = msg.serverContent;
          if (!content) return;

          if (content.modelTurn?.parts) {
            for (const part of content.modelTurn.parts) {
              const b64 = part.inlineData?.data;
              if (!b64) continue;
              const buf = Buffer.from(b64, "base64");
              const remaining = MAX_PREVIEW_PCM_BYTES - totalBytes;
              if (remaining <= 0) break;
              const slice =
                buf.length > remaining ? buf.subarray(0, remaining) : buf;
              chunks.push(slice);
              totalBytes += slice.length;
              if (totalBytes >= MAX_PREVIEW_PCM_BYTES) {
                finish(() => resolve(Buffer.concat(chunks)));
                return;
              }
            }
          }

          if (content.turnComplete) {
            if (totalBytes === 0) {
              finish(() =>
                reject(
                  new ServiceUnavailableException({ reason: "preview_failed" }),
                ),
              );
            } else {
              finish(() => resolve(Buffer.concat(chunks)));
            }
          }
        } catch (err) {
          this.logger.error("Error parsing Gemini preview message:", err);
        }
      });

      ws.on("error", (err) => {
        this.logger.error("Gemini voice preview WebSocket error:", err);
        finish(() =>
          reject(new ServiceUnavailableException({ reason: "preview_failed" })),
        );
      });

      ws.on("close", () => {
        if (!settled) {
          if (totalBytes > 0) {
            finish(() => resolve(Buffer.concat(chunks)));
          } else {
            finish(() =>
              reject(
                new ServiceUnavailableException({ reason: "preview_failed" }),
              ),
            );
          }
        }
      });
    });
  }
}
