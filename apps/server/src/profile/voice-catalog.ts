import {
  CuratedLanguage,
  CuratedVoice,
  ProfileOptionsResponse,
  UserProfile,
  UserProfileUpdate,
} from "./profile.types";

export const DEFAULT_VOICE_NAME = "Puck";
export const DEFAULT_LANGUAGE = "auto";
export const MAX_PERSONALITY_PROMPT_LENGTH = 500;

export const CURATED_VOICES: readonly CuratedVoice[] = Object.freeze([
  { id: "Puck", label: "Puck", tone: "Upbeat, lively" },
  { id: "Charon", label: "Charon", tone: "Informative, calm" },
  { id: "Kore", label: "Kore", tone: "Firm, clear" },
  { id: "Fenrir", label: "Fenrir", tone: "Excitable, expressive" },
  { id: "Aoede", label: "Aoede", tone: "Breezy, warm" },
  { id: "Leda", label: "Leda", tone: "Youthful, bright" },
  { id: "Orus", label: "Orus", tone: "Firm, steady" },
  { id: "Zephyr", label: "Zephyr", tone: "Bright, clear" },
]);

export const CURATED_LANGUAGES: readonly CuratedLanguage[] = Object.freeze([
  { code: "auto", label: "Auto (match what I speak)" },
  { code: "en", label: "English", instructionName: "English" },
  { code: "he", label: "Hebrew (עברית)", instructionName: "Hebrew" },
  { code: "es", label: "Spanish (Español)", instructionName: "Spanish" },
  { code: "fr", label: "French (Français)", instructionName: "French" },
  { code: "de", label: "German (Deutsch)", instructionName: "German" },
  { code: "ar", label: "Arabic (العربية)", instructionName: "Arabic" },
  { code: "ru", label: "Russian (Русский)", instructionName: "Russian" },
  { code: "ja", label: "Japanese (日本語)", instructionName: "Japanese" },
  { code: "zh", label: "Chinese (中文)", instructionName: "Chinese" },
]);

const VOICE_IDS = new Set(CURATED_VOICES.map((v) => v.id));
const LANGUAGE_BY_CODE = new Map(CURATED_LANGUAGES.map((l) => [l.code, l]));

export const DEFAULT_USER_PROFILE: Readonly<UserProfile> = Object.freeze({
  voiceName: DEFAULT_VOICE_NAME,
  defaultLanguage: DEFAULT_LANGUAGE,
  personalityPrompt: null,
});

export function isCuratedVoice(value: unknown): value is string {
  return typeof value === "string" && VOICE_IDS.has(value);
}

export function isCuratedLanguage(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE_BY_CODE.has(value);
}

export function getCuratedLanguage(code: string): CuratedLanguage | undefined {
  return LANGUAGE_BY_CODE.get(code);
}

export function resolveUserProfile(
  raw?: Partial<{
    voiceName: string | null;
    defaultLanguage: string | null;
    personalityPrompt: string | null;
  }> | null,
): UserProfile {
  return {
    voiceName: isCuratedVoice(raw?.voiceName)
      ? raw.voiceName
      : DEFAULT_VOICE_NAME,
    defaultLanguage: isCuratedLanguage(raw?.defaultLanguage)
      ? raw.defaultLanguage
      : DEFAULT_LANGUAGE,
    personalityPrompt:
      typeof raw?.personalityPrompt === "string" &&
      raw.personalityPrompt.trim().length > 0
        ? raw.personalityPrompt.trim().slice(0, MAX_PERSONALITY_PROMPT_LENGTH)
        : null,
  };
}

export function getProfileOptions(): ProfileOptionsResponse {
  return {
    voices: CURATED_VOICES,
    languages: CURATED_LANGUAGES,
    defaults: { ...DEFAULT_USER_PROFILE },
    maxPersonalityPromptLength: MAX_PERSONALITY_PROMPT_LENGTH,
  };
}

export type ProfileValidationResult =
  | { ok: true; value: UserProfileUpdate }
  | { ok: false; reason: string };

export function validateProfileUpdate(body: unknown): ProfileValidationResult {
  if (!body || typeof body !== "object") {
    return { ok: false, reason: "invalid_body" };
  }
  const input = body as Record<string, unknown>;

  if (!isCuratedVoice(input.voiceName)) {
    return { ok: false, reason: "invalid_voice" };
  }
  if (!isCuratedLanguage(input.defaultLanguage)) {
    return { ok: false, reason: "invalid_language" };
  }

  let personalityPrompt: string | null = null;
  if (
    input.personalityPrompt !== undefined &&
    input.personalityPrompt !== null
  ) {
    if (typeof input.personalityPrompt !== "string") {
      return { ok: false, reason: "invalid_personality_prompt" };
    }
    const trimmed = input.personalityPrompt.trim();
    if (trimmed.length > MAX_PERSONALITY_PROMPT_LENGTH) {
      return { ok: false, reason: "personality_prompt_too_long" };
    }
    personalityPrompt = trimmed.length > 0 ? trimmed : null;
  }

  return {
    ok: true,
    value: {
      voiceName: input.voiceName,
      defaultLanguage: input.defaultLanguage,
      personalityPrompt,
    },
  };
}
