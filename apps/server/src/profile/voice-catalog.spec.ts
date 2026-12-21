import {
  CURATED_LANGUAGES,
  CURATED_VOICES,
  DEFAULT_LANGUAGE,
  DEFAULT_VOICE_NAME,
  MAX_PERSONALITY_PROMPT_LENGTH,
  getProfileOptions,
  resolveUserProfile,
  validateProfileUpdate,
} from "./voice-catalog";

describe("voice-catalog", () => {
  it("resolves null or invalid stored values to safe defaults", () => {
    expect(resolveUserProfile(null)).toEqual({
      voiceName: DEFAULT_VOICE_NAME,
      defaultLanguage: DEFAULT_LANGUAGE,
      personalityPrompt: null,
    });
    expect(
      resolveUserProfile({
        voiceName: "NotARealVoice",
        defaultLanguage: "xx",
        personalityPrompt: "   ",
      }),
    ).toEqual({
      voiceName: DEFAULT_VOICE_NAME,
      defaultLanguage: DEFAULT_LANGUAGE,
      personalityPrompt: null,
    });
  });

  it("preserves valid profile values and trims personality prompt", () => {
    expect(
      resolveUserProfile({
        voiceName: "Aoede",
        defaultLanguage: "he",
        personalityPrompt: "  Warm and concise.  ",
      }),
    ).toEqual({
      voiceName: "Aoede",
      defaultLanguage: "he",
      personalityPrompt: "Warm and concise.",
    });
  });

  it("validates profile update payloads strictly", () => {
    expect(
      validateProfileUpdate({
        voiceName: "Kore",
        defaultLanguage: "en",
        personalityPrompt: "  Keep answers witty.  ",
      }),
    ).toEqual({
      ok: true,
      value: {
        voiceName: "Kore",
        defaultLanguage: "en",
        personalityPrompt: "Keep answers witty.",
      },
    });

    expect(
      validateProfileUpdate({
        voiceName: "Kore",
        defaultLanguage: "auto",
        personalityPrompt: "   ",
      }),
    ).toEqual({
      ok: true,
      value: {
        voiceName: "Kore",
        defaultLanguage: "auto",
        personalityPrompt: null,
      },
    });

    expect(
      validateProfileUpdate({ voiceName: "CustomVoice", defaultLanguage: "en" }),
    ).toEqual({ ok: false, reason: "invalid_voice" });

    expect(
      validateProfileUpdate({ voiceName: "Puck", defaultLanguage: "klingon" }),
    ).toEqual({ ok: false, reason: "invalid_language" });

    expect(
      validateProfileUpdate({
        voiceName: "Puck",
        defaultLanguage: "en",
        personalityPrompt: "x".repeat(MAX_PERSONALITY_PROMPT_LENGTH + 1),
      }),
    ).toEqual({ ok: false, reason: "personality_prompt_too_long" });

    expect(
      validateProfileUpdate({
        voiceName: "Puck",
        defaultLanguage: "en",
        personalityPrompt: 123,
      }),
    ).toEqual({ ok: false, reason: "invalid_personality_prompt" });

    expect(validateProfileUpdate(null)).toEqual({
      ok: false,
      reason: "invalid_body",
    });
  });

  it("exposes curated voices, languages, defaults, and limit", () => {
    const options = getProfileOptions();
    expect(options.voices).toBe(CURATED_VOICES);
    expect(options.languages).toBe(CURATED_LANGUAGES);
    expect(options.defaults.voiceName).toBe(DEFAULT_VOICE_NAME);
    expect(options.defaults.defaultLanguage).toBe(DEFAULT_LANGUAGE);
    expect(options.maxPersonalityPromptLength).toBe(
      MAX_PERSONALITY_PROMPT_LENGTH,
    );
  });
});
