# Phase 10 Design: Per-User Profile & Voice Selection with Preview

Tracks Linear tickets [SHL-6](https://linear.app/shlinger/issue/SHL-6/per-user-profile-fixed-voice-default-language-optional-personality-pre) (*Per-user profile: fixed voice, default language, optional personality pre-prompt*) and [SHL-5](https://linear.app/shlinger/issue/SHL-5/voice-selection-with-preview) (*Voice selection with preview*).

## 1. Overview

Today every Puding voice session uses Gemini Live's implicit default voice and a static client-supplied system instruction (`"You are Puding, an ultra-low-latency voice assistant. Respond briefly."`). Phase 10 adds a minimal, server-enforced **per-user profile** on `/settings` with three settings:

1. **Fixed voice (SHL-5 + SHL-6)** — each user selects one persistent voice from a curated allowlist of Gemini Live prebuilt voices (never free text), with an audio preview button so they can hear voices before saving.
2. **Default language (SHL-6)** — Puding replies in this language by default (or `auto` to match whatever the user speaks), while still understanding any language the user speaks.
3. **Optional personality pre-prompt (SHL-6)** — a lightweight free-text field (max 500 characters) that shapes Puding's tone and style without overriding core or tool safety rules.

Saving a profile persists it on the user's Postgres row, clears `AuthService`'s 30-second user cache, and notifies any open voice sockets (`profile_changed`) so they pick up the new settings on reconnect—mirroring the existing `connections_changed` flow.

---

## 2. Design Decisions (Resolving SHL-6 & SHL-5 Open Questions)

### 2.1 Prompt Injection Order & Conflict Resolution

`GeminiSession.buildSystemInstruction()` assembles the system instruction in three ordered layers, from highest authority to lowest:

1. **Base Puding identity** — the core assistant prompt (brief, voice-first responses).
2. **Server-owned tool instructions & connection notes** — Grok confirmation read-backs, `SpokenReader` verbatim reading rules, Spotify/Notion/Search instructions, and unconnected-provider notes.
3. **User profile block** (clearly delimited, appended last):
   - **Default language** (omitted when `defaultLanguage === "auto"`):
     > `Reply in <Language> by default. You still understand any language the user speaks; if the user explicitly asks to switch languages for a turn, follow their request.`
   - **Personality pre-prompt** (omitted when empty):
     > `User personality preferences (adopt this tone and style while still following all Puding core and tool rules above):`
     > `<personalityPrompt>`

**Precedence rule:** Base Puding identity and server-owned tool instructions always win on conflict. Placing the delimited personality block at the end gives it strong stylistic influence (recency) while explicitly subordinating it to tool schemas, confirmation gates, and safety rules.

### 2.2 Voice Selection & Audio Preview Before Saving

| Option | Verdict |
| --- | --- |
| **Live backend preview (`POST /me/profile/preview`)** via 1-turn Gemini Live WS on the same model (`models/gemini-3.1-flash-live-preview`), with in-memory cache for stock `(voiceName, defaultLanguage)` samples | **Chosen.** Guarantees exact voice timbre fidelity with real sessions, requires no checked-in binary audio assets, and supports both per-voice preview (SHL-5) and full-settings preview with language + personality (SHL-6) before saving. |
| **Static pre-recorded MP3/WAV files in `apps/web/public/`** | **Rejected.** Cannot preview custom language or personality pre-prompt, drifts if Gemini updates voices, and bloats the repo with binary files. |

**Preview safeguards:**
- Authenticated via `UserGuard` (approved users only).
- Rate-limited via the existing `UsageLimiter` (`metric: "profile_preview"`, default `30` previews/user/day; cache hits for stock `(voiceName, defaultLanguage)` samples with empty `personalityPrompt` do not consume quota).
- Hard 10-second timeout and PCM size cap (~10 seconds of 24kHz 16-bit mono audio); server wraps the collected PCM in a 44-byte RIFF WAV header and returns `audio/wav` (or base64 WAV + transcript JSON) so desktop and mobile browsers can play/stop it cleanly.

### 2.3 Curated Catalog (Single Source of Truth)

Defined in `apps/server/src/profile/voice-catalog.ts` and served via `GET /me/profile/options` so the UI never drifts from backend validation:

- **Curated voices (`CURATED_VOICES`):** `Puck` (default — upbeat, lively), `Charon` (informative, calm), `Kore` (firm, clear), `Fenrir` (excitable, expressive), `Aoede` (breezy, warm), `Leda` (youthful, bright), `Orus` (firm, steady), `Zephyr` (bright, clear).
- **Curated languages (`CURATED_LANGUAGES`):** `auto` (default — match the language you speak), `en` (English), `he` (Hebrew), `es` (Spanish), `fr` (French), `de` (German), `ar` (Arabic), `ru` (Russian), `ja` (Japanese), `zh` (Chinese).
- **Limits:** `MAX_PERSONALITY_PROMPT_LENGTH = 500` characters (trimmed; empty string stored as `null`). Unknown `voiceName` or `defaultLanguage` values are rejected with `400 Bad Request`.

---

## 3. Data Model & API Surface

### 3.1 Database Schema (`apps/server/src/database/schema.ts`)

Three nullable columns added directly to `users` via migration `apps/server/drizzle/0002_user_profile.sql`:

```sql
ALTER TABLE "users"
  ADD COLUMN "voice_name" text,
  ADD COLUMN "default_language" text,
  ADD COLUMN "personality_prompt" text;
```

Keeping profile fields on `users` avoids extra joins on every WebSocket upgrade and `GET /me`, and account deletion (`DELETE /me`) cleans them up automatically. Null values resolve to defaults (`voiceName: "Puck"`, `defaultLanguage: "auto"`, `personalityPrompt: null`) when mapped to `PudingUser.profile`.

### 3.2 REST Endpoints (`apps/server/src/users/me.controller.ts`)

| Method & Path | Auth | Behavior |
| --- | --- | --- |
| `GET /me` | `UserGuard` | Existing response extended with `profile: UserProfile`. |
| `GET /me/profile/options` | `UserGuard` (approved) | Returns `{ voices: CuratedVoice[], languages: CuratedLanguage[], defaults: UserProfile, maxPersonalityPromptLength: 500 }`. |
| `PUT /me/profile` | `UserGuard` (approved) | Validates `{ voiceName, defaultLanguage, personalityPrompt }`, persists via `UserDirectory.updateProfile`, calls `auth.forget(user.id)`, emits `ProfileEvents.changed(user.id)`, returns updated `UserProfile`. Returns `503 { reason: "no_database" }` in no-DB mode. |
| `POST /me/profile/preview` | `UserGuard` (approved) | Validates `{ voiceName, defaultLanguage?, personalityPrompt? }`, synthesizes a short one-sentence greeting via `VoicePreviewService` (cache-backed for stock samples, rate-limited via `UsageLimiter`), returns `{ audioBase64, mimeType: "audio/wav", transcript? }`. |

### 3.3 WebSocket Protocol

- **`GeminiSession.sendSetupNow()`**: sets `setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` from `user.profile.voiceName` (authoritative server-side value; ignores client overrides) and appends the user profile block in `buildSystemInstruction()`.
- **`ServerMessage`** (`apps/server/src/types/server-message.ts`): adds `{ type: "profile_changed" }`.
- **`ProxyGateway`**: subscribes to `ProfileEvents.onChanged(userId)` → sends `{ type: "profile_changed" }` and closes the user's open sockets after `UNAUTHORIZED_CLOSE_DELAY_MS` (250ms, matching Render's proxy-safe close pattern).
- **`useLiveSession.ts`**: handles `profile_changed` identically to `connections_changed` (marks `reconnectOnFocusRef.current = true` so returning to the Puding tab transparently reconnects with the updated voice/language/personality).

---

## 4. Architecture & Monorepo Changes

```
puding/
├── apps/
│   ├── server/
│   │   ├── drizzle/
│   │   │   └── 0002_user_profile.sql                # voice_name, default_language, personality_prompt on users
│   │   └── src/
│   │       ├── database/schema.ts                   # 3 nullable columns on users
│   │       ├── profile/
│   │       │   ├── profile.types.ts                 # UserProfile, UserProfileUpdate, CuratedVoice, CuratedLanguage
│   │       │   ├── voice-catalog.ts                 # CURATED_VOICES, CURATED_LANGUAGES, validation & defaults
│   │       │   ├── voice-catalog.spec.ts
│   │       │   ├── profile-events.ts                # in-process pub/sub for profile_changed
│   │       │   ├── voice-preview.service.ts         # 1-turn Gemini Live synthesis + WAV header + stock cache
│   │       │   ├── voice-preview.service.spec.ts
│   │       │   └── profile.module.ts
│   │       ├── users/
│   │       │   ├── user-directory.ts                # profile on PudingUser + updateProfile()
│   │       │   ├── postgres-user-directory.ts       # maps & persists profile columns
│   │       │   ├── env-user-directory.ts            # default profile on LOCAL_USER; updateProfile() -> null
│   │       │   └── me.controller.ts                 # GET /me/profile/options, PUT /me/profile, POST /me/profile/preview
│   │       ├── gemini/
│   │       │   ├── gemini.service.ts                # passes user.profile into GeminiSession
│   │       │   └── gemini.session.ts                # enforces speechConfig.voiceName + layered systemInstruction
│   │       ├── gateway/proxy.gateway.ts             # subscribes to ProfileEvents -> sends profile_changed
│   │       └── types/server-message.ts              # adds { type: "profile_changed" }
│   └── web/
│       └── src/
│           ├── lib/backendApi.ts                    # UserProfile, ProfileOptions types
│           ├── hooks/useLiveSession.ts              # handles profile_changed -> reconnect on focus
│           ├── components/
│           │   ├── ProfileForm.tsx                  # voice picker + preview buttons, language select, personality textarea
│           │   └── SettingsPanel.tsx                # renders ProfileForm card above Connections
│           └── app/globals.css                      # .profile-* & voice grid styles (mobile-first 320-412px)
└── docs/design/phase_10_design.md
```

---

## 5. Implementation Stages

Each stage ships as a focused PR stacked on this plan PR:

1. **Stage 46 — User Profile Schema, Curated Voice Catalog & Profile API:**
   - Add `voice_name`, `default_language`, and `personality_prompt` columns to `users` (`schema.ts` + `0002_user_profile.sql`).
   - Add `apps/server/src/profile/` with `CURATED_VOICES`, `CURATED_LANGUAGES`, validation helpers, `ProfileEvents`, and `ProfileModule`.
   - Extend `PudingUser`, `UserDirectory`, `PostgresUserDirectory`, `EnvUserDirectory`, and `MeController` (`GET /me` includes `profile`, plus `GET /me/profile/options` and `PUT /me/profile` with `auth.forget()` and `ProfileEvents.changed()`), with full unit tests.

2. **Stage 47 — Server-Enforced Voice, Language & Personality in Live Sessions:**
   - Pass `user.profile` from `GeminiService.createSession` into `GeminiSession`.
   - Set `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` server-side from `user.profile.voiceName` and assemble `systemInstruction` in strict precedence order (base → tool instructions & notes → language directive → delimited personality pre-prompt).
   - Wire `ProfileEvents` into `ProxyGateway` (`profile_changed` message + delayed close) and handle `profile_changed` in `useLiveSession.ts` for reconnect-on-focus, with unit tests.

3. **Stage 48 — Voice Preview Endpoint & Settings Profile UI:**
   - Implement `VoicePreviewService` and `POST /me/profile/preview` (1-turn Gemini Live synthesis, 24kHz PCM → WAV header, in-memory cache for stock `(voiceName, defaultLanguage)` samples, daily `UsageLimiter` cap, 10s timeout) with unit tests.
   - Build `ProfileForm.tsx` inside `/settings` (`SettingsPanel.tsx`): curated voice list with inline Play/Stop preview buttons (no free-text voice input), default language select, optional 500-char personality pre-prompt with counter, **"Preview with my settings"** button, and **Save** button with inline saved/error feedback.
   - Verify mobile layout (320–412px) and run `pnpm lint`, `pnpm test`, and `pnpm run build`.

---

## 6. Verification Checklist

- [ ] `pnpm lint`, `pnpm test`, and `pnpm run build` pass after every stage.
- [ ] Selecting a voice from the curated list and clicking **Preview** plays that voice's audio before saving, and clicking another voice stops the previous preview cleanly.
- [ ] Clicking **Preview with my settings** reflects the unsaved voice, default language, and personality pre-prompt.
- [ ] Saving a profile persists across page reloads, invalidates `AuthService`'s cache, triggers `profile_changed` on open voice tabs, and applies the chosen voice, language, and personality on the next Gemini Live session without breaking tool confirmation rules.
- [ ] Arbitrary non-allowlisted voice names or >500-char personality prompts are rejected with `400 Bad Request`.
- [ ] Mobile viewport check (320–412px) on `/settings` confirms the profile card and voice list fit without horizontal overflow.
