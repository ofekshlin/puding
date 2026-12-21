export interface CuratedVoice {
  id: string;
  label: string;
  tone: string;
}

export interface CuratedLanguage {
  code: string;
  label: string;
  /** Human-readable language name injected into the system prompt; omitted for "auto". */
  instructionName?: string;
}

export interface UserProfile {
  voiceName: string;
  defaultLanguage: string;
  personalityPrompt: string | null;
}

export interface UserProfileUpdate {
  voiceName: string;
  defaultLanguage: string;
  personalityPrompt: string | null;
}

export interface ProfileOptionsResponse {
  voices: readonly CuratedVoice[];
  languages: readonly CuratedLanguage[];
  defaults: UserProfile;
  maxPersonalityPromptLength: number;
}
