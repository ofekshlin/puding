"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  backendBlobRequest,
  BackendError,
  backendRequest,
  ProfileOptionsResponse,
  UserProfile,
} from "../lib/backendApi";

const FALLBACK_PROFILE: UserProfile = {
  voiceName: "Puck",
  defaultLanguage: "auto",
  personalityPrompt: null,
};

const PREVIEW_ERRORS: Record<string, string> = {
  rate_limited: "You reached today's voice preview limit. Try again tomorrow.",
  preview_timeout: "Voice preview timed out. Try again in a moment.",
  preview_failed: "Couldn't generate the voice preview. Try again.",
  gemini_not_configured: "Voice preview isn't available on this server.",
};

interface ProfileFormProps {
  profile?: UserProfile;
  onSaved: (profile: UserProfile) => void;
}

/** Per-user voice picker (with audio preview), default language, and personality prompt. */
export function ProfileForm({ profile, onSaved }: ProfileFormProps) {
  const initial = profile ?? FALLBACK_PROFILE;
  const [options, setOptions] = useState<ProfileOptionsResponse | null>(null);
  const [voiceName, setVoiceName] = useState(initial.voiceName);
  const [defaultLanguage, setDefaultLanguage] = useState(
    initial.defaultLanguage,
  );
  const [personalityPrompt, setPersonalityPrompt] = useState(
    initial.personalityPrompt ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [loadingPreviewKey, setLoadingPreviewKey] = useState<string | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);

  const stopAudio = () => {
    if (sourceRef.current) {
      sourceRef.current.onended = null;
      try {
        sourceRef.current.stop();
      } catch {
        // already stopped
      }
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
    setPreviewKey(null);
  };

  useEffect(() => {
    backendRequest<ProfileOptionsResponse>("/me/profile/options")
      .then(setOptions)
      .catch(() => setError("Couldn't load voice options."));
    return () => {
      stopAudio();
      void audioCtxRef.current?.close();
      audioCtxRef.current = null;
    };
  }, []);

  const maxLen = options?.maxPersonalityPromptLength ?? 500;
  const trimmedPrompt = personalityPrompt.trim();
  const normalizedPrompt = trimmedPrompt.length > 0 ? trimmedPrompt : null;

  const isDirty =
    voiceName !== initial.voiceName ||
    defaultLanguage !== initial.defaultLanguage ||
    normalizedPrompt !== (initial.personalityPrompt ?? null);

  const playPreview = async (
    key: string,
    payload: {
      voiceName: string;
      defaultLanguage: string;
      personalityPrompt: string | null;
    },
  ) => {
    if (previewKey === key) {
      stopAudio();
      return;
    }
    stopAudio();
    setError(null);
    setLoadingPreviewKey(key);

    try {
      // Unlock AudioContext synchronously during the user gesture so Safari allows playback after fetch.
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }

      const blob = await backendBlobRequest("/me/profile/preview", {
        method: "POST",
        body: payload,
      });
      const arrayBuffer = await blob.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      sourceRef.current = source;
      setPreviewKey(key);
      source.onended = () => {
        if (sourceRef.current === source) {
          sourceRef.current = null;
          setPreviewKey(null);
        }
      };
      source.start(0);
    } catch (err) {
      stopAudio();
      setError(
        (err instanceof BackendError &&
          err.reason &&
          PREVIEW_ERRORS[err.reason]) ||
          "Couldn't generate the voice preview.",
      );
    } finally {
      setLoadingPreviewKey(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await backendRequest<UserProfile>("/me/profile", {
        method: "PUT",
        body: {
          voiceName,
          defaultLanguage,
          personalityPrompt: normalizedPrompt,
        },
      });
      onSaved(saved);
      setVoiceName(saved.voiceName);
      setDefaultLanguage(saved.defaultLanguage);
      setPersonalityPrompt(saved.personalityPrompt ?? "");
      setNotice("Profile saved. Active sessions will reconnect with your new settings.");
    } catch (err) {
      setError(
        err instanceof BackendError && err.reason === "no_database"
          ? "This server has no database, so profile settings can't be saved here."
          : "Couldn't save your profile. Check your inputs and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="connection-card">
      <div className="connection-card-header">
        <h2 className="connection-card-title">Voice &amp; Personality</h2>
        <span className="connection-status connection-status-on">
          {voiceName}
        </span>
      </div>
      <p className="connection-card-text">
        Pick Puding&apos;s fixed voice, default reply language, and an optional
        style note. Preview any voice before saving.
      </p>

      {error && (
        <p className="signin-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="admin-reminder" role="status">
          {notice}
        </p>
      )}

      <form className="settings-form" onSubmit={handleSave}>
        <div className="settings-field">
          <span>Voice</span>
          <div className="voice-grid" role="radiogroup" aria-label="Puding voice">
            {(options?.voices ?? []).map((voice) => {
              const selected = voiceName === voice.id;
              const key = `voice:${voice.id}`;
              const isPlaying = previewKey === key;
              const isLoading = loadingPreviewKey === key;
              return (
                <div
                  key={voice.id}
                  className={`voice-option${selected ? " voice-option-selected" : ""}`}
                >
                  <label className="voice-option-select">
                    <input
                      type="radio"
                      name="voiceName"
                      value={voice.id}
                      checked={selected}
                      onChange={() => {
                        setVoiceName(voice.id);
                        setNotice(null);
                      }}
                    />
                    <span className="voice-option-text">
                      <strong>{voice.label}</strong>
                      <span className="voice-option-tone">{voice.tone}</span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm voice-preview-btn"
                    disabled={loadingPreviewKey !== null && !isLoading}
                    aria-label={
                      isPlaying
                        ? `Stop ${voice.label} preview`
                        : `Preview ${voice.label} voice`
                    }
                    onClick={() =>
                      playPreview(key, {
                        voiceName: voice.id,
                        defaultLanguage,
                        personalityPrompt: null,
                      })
                    }
                  >
                    {isLoading ? "…" : isPlaying ? "Stop" : "Preview"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <label className="settings-field">
          <span>Default language</span>
          <select
            value={defaultLanguage}
            onChange={(e) => {
              setDefaultLanguage(e.target.value);
              setNotice(null);
            }}
          >
            {(options?.languages ?? [{ code: "auto", label: "Auto (match what I speak)" }]).map(
              (lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ),
            )}
          </select>
        </label>

        <label className="settings-field">
          <span className="profile-label-row">
            <span>Personality prompt (optional)</span>
            <span className="char-counter">
              {personalityPrompt.length} / {maxLen}
            </span>
          </span>
          <textarea
            rows={3}
            maxLength={maxLen}
            placeholder="e.g. Warm, direct, and concise. Skip filler phrases."
            value={personalityPrompt}
            onChange={(e) => {
              setPersonalityPrompt(e.target.value);
              setNotice(null);
            }}
          />
          <span className="connection-card-meta">
            Shapes tone and style only. Puding&apos;s core behavior and tool
            confirmations always take precedence.
          </span>
        </label>

        <div className="profile-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loadingPreviewKey !== null}
            onClick={() =>
              playPreview("custom", {
                voiceName,
                defaultLanguage,
                personalityPrompt: normalizedPrompt,
              })
            }
          >
            {loadingPreviewKey === "custom"
              ? "Generating preview…"
              : previewKey === "custom"
                ? "Stop preview"
                : "Preview with my settings"}
          </button>

          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={saving || !isDirty}
          >
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
    </section>
  );
}
