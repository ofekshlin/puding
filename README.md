# Project Puding (🍮) - Comprehensive Project Specification & Architecture Design

## 1. Executive Summary

Project **Puding** is an advanced, high-performance, interactive AI Agent designed to emulate the seamless, responsive, and cross-platform experience of an intelligent assistant (akin to Iron Man's Jarvis). Unlike traditional chat interfaces that suffer from statelessness, high latency, and lack of continuity, Puding leverages cutting-edge real-time multimodal streaming and automated function execution to serve as an intuitive intellectual partner and task automation engine.

---

## 2. Project Goal & Core Purpose

The primary objective of Project Puding is to deliver a low-latency, stateful, and voice-first AI companion accessible on both mobile and desktop environments. Puding will be capable of:

- **Natural Conversation:** Real-time, continuous voice interaction with human-like interruption capabilities.
- **Persistent Context:** Short-term session tracking and long-term semantic memory to recall user preferences, past discussions, and project states.
- **Autonomous Tool Execution:** Interacting with external web services, productivity software, and media applications via secure backend function calling.

---

## 3. System Requirements & Specifications

### 3.1 Functional Requirements

- **Bi-directional Voice Streaming:** Continuous full-duplex audio stream between the client application and the AI engine.
- **Barge-in (Interruption Handling):** The AI must immediately cease audio playback the moment the user begins speaking.
- **State & Memory Management:** The agent must summarize key conversational takeaways and store them semantically for future retrieval.
- **Dynamic Sourcing & Tool Integration:** The agent must automatically decide when to search the live web, log documentation, or control external software based on conversational context.

### 3.2 Non-Functional Requirements

- **Ultra-low Latency:** Audio response delay must be under 500ms to mimic natural human speech patterns.
- **Cross-Platform Accessibility:** Single codebase deployable to desktop browsers and installable on iOS/Android devices without App Store dependencies.
- **Security & Credential Isolation:** Sensitive API tokens (Google AI, Spotify, Notion) must reside strictly on the server side and never be exposed to the client.

---

## 4. Technology Selection & Rationale

### 4.1 Core AI Engine: Google Gemini Multimodal Live API

- **Selection:** Gemini 2.0 Flash (via the Live API over WebSockets).
- **Rationale:** \* **Cost Efficiency:** At orders of magnitude cheaper than OpenAI's Realtime API ($0.01 vs $0.06-$0.20 per minute), Gemini allows for extensive experimental usage and long-running ambient sessions.
  - **Massive Context Window:** Gemini’s native large context window facilitates rich, data-heavy prompt injections.
  - **Native Multimodality:** Supports audio and video input stream handling natively, opening the door for future webcam and screen-sharing enhancements.

### 4.2 Application Architecture

- **Frontend:** **React / Next.js** configured as a **Progressive Web App (PWA)**.
  - _Rationale:_ PWAs allow a web application to be saved to a mobile home screen, providing an app-like fullscreen wrapper, native microphone/speaker permissions, and offline capability across iOS, Android, macOS, and Windows.
- **Backend:** **Node.js with TypeScript** (Express or NestJS).
  - _Rationale:_ Node.js handles asynchronous I/O and WebSocket streaming efficiently. TypeScript ensures strict data typing for complex structured JSON payloads used during Function Calling.
- **Long-Term Memory Vault:** **PostgreSQL with `pgvector`** (or Pinecone).
  - _Rationale:_ Enables semantic storage of user context and past interactions via text embeddings, allowing Puding to search historical memory contextually.

---

## 5. Comprehensive, Phased Implementation Roadmap

The development of Project Puding is divided into sequential, numbered phases to ensure structural stability before adding external system integrations.

### Phase 1: Core Voice Infrastructure & WebSocket Bridge

Focuses on establishing the real-time full-duplex communication pipelines.

#### Stage 1.1: Infrastructure & Backend Relay

- [x] **1. Monorepo Scaffolding:** Initialize `apps/server`, `apps/web`, and `packages/tsconfig`. Configure `pnpm-workspace.yaml` and `turbo.json`.
- [x] **2. Backend Setup:** Initialize Node.js TypeScript environment in `apps/server` with `ws` and `@google/generative-ai`.
- [x] **3. WebSocket Proxy:** Implement a server that accepts client connections and establishes a secure `live.connect` session with Gemini.
- [x] **4. Connectivity Test:** Verify that the server can send/receive a handshake with the Gemini Live API.

#### Stage 1.2: Frontend Audio Capture

- [x] **5. Next.js PWA Boilerplate:** Setup `apps/web` with TypeScript and basic PWA configuration.
- [x] **6. Micro-Recorder Module:** Implement client-side audio capture using `Navigator.mediaDevices`.
- [x] **7. Downsampling Pipeline:** Build the `AudioWorklet` or `Processor` to convert audio to 16kHz 16-bit LE PCM.
- [x] **8. Streaming Bridge:** Connect the frontend to the backend WebSocket and stream Base64-encoded PCM chunks.

#### Stage 1.3: Audio Playback & Interruption

- [x] **9. Audio Output Streamer:** Implement a playback queue for incoming 24kHz PCM chunks from Gemini.
- [x] **10. Gapless Playback Engine:** Ensure smooth audio delivery using the Web Audio API.
- [x] **11. Interruption (Barge-In) Logic:** Listen for Gemini's interruption signals; flush the frontend audio buffer immediately when user input is detected.
- [x] **12. Latency Audit:** Measure and optimize the round-trip time to ensure it remains < 500ms.

### Phase 2: Central Interface & State Management

Focuses on building the interactive user interface and immediate context tracking.

- [x] **8. PWA Manifest Configuration:** Configure `manifest.json`, service workers, and iOS/Android asset parameters to make the app installable.
- [x] **9. The "Orb" UI Component:** Create an interactive, animated graphical element representing Puding’s current state (Gray = Sleeping/Thinking, Blue = Listening, Purple/Green Gradient Wave = Speaking).
- [x] **10. Session State Tracker:** Create an ephemeral database or in-memory session object on the backend to manage current session IDs, token lengths, and active websocket statuses.

### Phase 2.5: Bidirectional Text & Audio Interaction (Chat UI)

Focuses on enabling multi-modal text and audio chat sessions with extensible visualization layouts.

- [x] **11. WebSocket Integration Upgrade:** Configure NestJS server proxy to parse and relay audio transcripts (`inputTranscription`, `outputTranscription`) and turn boundaries (`turnComplete`) from Gemini Live API.
- [x] **12. Multi-Modal Client Hook:** Implement `useLiveSession` hook upgrade to track conversation message history, coordinate raw text turns, and manage thinking states.
- [x] **13. Extensible Chat UI:** Build scrollable `ChatWindow` and `ChatInput` components with support for dynamic integration visualization widgets.

### Phase 3: Notion Connection & Knowledge Management

Allows Puding to read pages, write to pages, and create pages within a Notion Workspace.

- [x] **14. Notion Integration Provisioning:** Generate an Internal Integration Token within the Notion Developer settings and share designated pages/databases with the integration.
- [x] **15. Notion SDK Client Integration:** Implement a dedicated Notion API service in the backend using `@notionhq/client` that supports reading page content/blocks, creating new pages, and writing (appending) blocks to pages.
- [x] **16. Notion Tool Schema Declarations:** Declare function schemas for Notion tools (`read_notion_page(page_id: string)`, `create_notion_page(parent_id: string, title: string, content: string)`, and `write_notion_page(page_id: string, content: string)`) in the Gemini Live API initializer.
- [x] **17. Notion Tool Execution Loop:** Implement backend tool handlers to intercept Notion tool calls from Gemini, execute corresponding API calls via the Notion service, and return the `toolResponse`.

### Phase 4: Web Search Integration

Empowers Puding to autonomously fetch real-time facts from the live internet.

- [x] **18. Web Search Function Declaration:** Register a structured tool configuration schema for `search_web(query: string)` inside the Gemini Live API initializer.
- [x] **19. Web Search API Client:** Integrate a search API (e.g., Serper or Tavily) client on the backend.
- [x] **20. Web Search Tool Execution Loop:** Implement the backend interceptor to handle `search_web` tool calls, execute the query, and return the search results back to Gemini.

### Phase 5: Spotify Media Control

Gives Puding voice control over Spotify playback: playing a song, queueing a song, and adding a song to a playlist. Detailed design: `docs/design/phase_5_design.md`.

- [x] **21. Spotify OAuth2 Provisioning & Token Service:** Register a Spotify app (redirect URI `http://localhost:6601/spotify/callback`, scopes `user-read-playback-state`, `user-modify-playback-state`, `playlist-read-private`, `playlist-modify-private`, `playlist-modify-public`), expose optional `SPOTIFY_*` variables via `ConfigService`, and implement `SpotifyAuthService` (authorize URL, one-time code exchange, cached refresh-token grant) plus the `/spotify/login` and `/spotify/callback` setup routes.
- [x] **22. Spotify Web API Client:** Define the abstract `MusicService` injection token and implement `SpotifyService` against the Spotify Web API — track search, active-device resolution, start playback, enqueue, playlist lookup by name, and add to playlist (`POST /playlists/{id}/items`) — with 401 refresh-and-retry and human-readable error translation.
- [x] **23. Spotify Tool Schema Declarations:** Declare and register `play_song(query, device_name?)`, `queue_song(query)`, and `add_song_to_playlist(query, playlist_name)` as `GeminiTool` subclasses under the `"GEMINI_TOOLS"` token.
- [x] **24. Playback Visualization:** Extend the existing `SpotifyCard` with an action badge (Playing / Queued / Added to playlist), the target playlist name, and album art.

> Requires a Spotify **Premium** account with an active device; Web API player endpoints control existing players and reject free accounts.

### Phase 6: Per-PR Preview Environments

Gives every pull request an isolated backend and frontend preview, wired to each other, so a feature can be reviewed end-to-end before it merges. Detailed design: `docs/design/phase_6_design.md`.

- [x] **25. Backend Health Endpoint & `render.yaml` Blueprint:** Add `GET /health` (status, commit, `isPreview`, service name) and commit a `render.yaml` defining `puding-backend` with `previews.generation: automatic`, `plan: free`, `healthCheckPath`, a server-scoped `buildFilter`, and a `puding-preview-secrets` environment group reference.
- [x] **26. Runtime Backend URL Resolution:** Replace the build-time `NEXT_PUBLIC_SERVER_WS_URL` read with a `?ws=` → `/api/config` → `NEXT_PUBLIC_SERVER_WS_URL` → localhost resolver, add the `/api/config` route handler deriving the per-PR backend from `VERCEL_ENV` and `VERCEL_GIT_PULL_REQUEST_ID`, and surface a "waking backend" state while a cold free-tier preview boots.
- [x] **27. Preview Pairing Workflow:** Add `.github/workflows/preview-env.yml` to resolve the real Render preview URL via the Render API, poll `/health`, push `PREVIEW_WS_URL_OVERRIDE` to the Vercel preview deployment, comment both URLs on the PR, and fail if the hostname convention no longer holds.
- [x] **28. Deployment Documentation & Verification:** Document the per-PR flow, the required Render/Vercel secrets and the environment group in `DEPLOYMENT.md`, with a reviewer checklist (open PR → both previews live → voice round-trip against the PR backend → teardown on close).

> Render free instances spin down after ~15 minutes idle, so the first connection to a cold preview takes ~30–50s, and every preview draws on the account's 750 free instance-hours per month.

### Phase 7: Devin Agent Control by Voice

Lets the user plan, develop, and manage Devin sessions by voice from Puding — start plan or build sessions, check status, read Devin's plans and questions aloud, answer dilemmas, steer or approve, stop sessions, and hear proactive updates when a session needs input or finishes. Detailed design: `docs/design/phase_7_design.md`.

- [x] **29. WebSocket Access Guard:** Add `PUDING_ACCESS_TOKEN`, verify it (constant-time) on WebSocket connection and close unauthenticated sockets with `4401`, add a one-time `AccessTokenPrompt` storing the token in `localStorage`, and append it to the resolved WS URL. Must land before any Devin tool is reachable.
- [x] **30. Devin API Client:** Expose optional `DEVIN_API_KEY`, `DEVIN_ORG_ID`, `DEVIN_DEFAULT_REPO`, `DEVIN_REPO_ALIASES`, `DEVIN_MAX_ACU_PER_SESSION`, `DEVIN_MAX_ACTIVE_SESSIONS` via `ConfigService`; define the abstract `CodingAgentService` token and implement `DevinService` over the Devin REST API v3 (create, list, get, messages, send message, terminate) with plan/build prompt templates, `puding` tagging, ACU and concurrency caps, and spoken-friendly error translation.
- [x] **31. Devin Voice Tools & Session Resolution:** Implement `SessionResolver` (id → "it" → "latest" → ordinal → fuzzy title, with ambiguity reporting) and the `start_devin_session`, `list_devin_sessions`, `get_devin_session`, `message_devin_session`, `stop_devin_session` `GeminiTool`s with code-enforced confirmation for start/stop; register them under `"GEMINI_TOOLS"` when configured, and append a server-side system-instruction addendum.
- [x] **32. Spoken Reader & Dilemmas:** Implement `SpokenReader` (split Devin's Markdown into speakable sections, normalise code/links/tables for speech, per-conversation reading cursor for "next" / "repeat" / "skip to stage N") and `DilemmaParser` (question, full options, Devin's recommendation), plus the `read_devin_message` and `answer_devin_question` tools, so Puding reads plans and dilemmas word for word instead of summarising them.
- [x] **33. Devin Session Cards:** Add the `devin` integration type with `DevinSessionCard` (status badge, latest message, PR links, "Open in Devin"), `DevinSessionListCard` (numbered rows matching spoken ordinals), a reading card highlighting the current section, a question card with numbered options, and a confirmation card.
- [x] **34. Proactive Devin Updates:** Add `DevinWatcher` polling `puding`-tagged sessions while a client is connected, detect transitions into waiting/finished/stopped states (flagging when Devin is asking a question), and inject an idle-aware `[Devin update]` note into the Gemini session plus an update card.

> Requires a Devin Personal Access Token and organization ID. Devin sessions consume ACUs; every Puding-created session is capped by `DEVIN_MAX_ACU_PER_SESSION`, and Devin tools are disabled in PR previews by default.

### Phase 8: Accounts, Sign-Up & Per-User Connections

Turns Puding into a small multi-user app: Google sign-in with an allowlist / request-access / open sign-up mode and an admin approval page, and per-user Spotify (OAuth), Notion (OAuth public connection, with a paste-a-token fallback) and Devin (Personal Access Token) connections, stored encrypted in Postgres. Tavily and Gemini stay shared server keys. Detailed design: `docs/design/phase_8_design.md`.

- [x] **35. Database & Encrypted Credential Store:** Add Neon Postgres (`DATABASE_URL`) with Drizzle schema and migrations for `users`, `connections`, `oauth_states` and `usage_counters`; implement `CredentialCipher` (AES-256-GCM with per-row AAD and versioned `CREDENTIALS_ENCRYPTION_KEYS`) and the abstract `CredentialStore` / `UserDirectory` tokens with Postgres, env-backed and layered (`ENV_CREDENTIALS_FOR` = `none` / `admins` / `all`) implementations, so the owner and PR previews keep env credentials until migration.
- [x] **36. Google Sign-In & Backend Identity:** Add Auth.js v5 with Google on the web app, a `/api/puding-token` route minting 5-minute HS256 tokens signed with `PUDING_AUTH_SECRET`, and backend `AuthService` + `UserGuard` verifying them on the WebSocket upgrade and REST calls; expose `GET /me` and pass the authenticated user into each live session.
- [x] **37. Sign-Up Modes, Access Requests & Admin:** Add `SIGNUP_MODE` (`allowlist` / `request` / `open`), `ADMIN_EMAILS` and `ALLOWED_EMAILS`, a "Request access" flow with an optional note, and an `/admin` page to approve, reject and revoke users (closing revoked users' live sockets), with a pending badge and a Spotify Users Management reminder.
- [x] **38. Per-User Tool Context:** Add `userId` to `ToolContext` and `requires` to `GeminiTool`; register only the tools for providers the user connected (plus a "not connected" instruction line) via `SessionToolResolver`; make Notion, Spotify and Devin services resolve credentials per user, run `DevinWatcher` per user, and add the Tavily daily cap and per-user socket limit.
- [x] **39. Settings Page & Devin Key:** Add `/settings` with a connection card per provider, a Devin form (PAT, org ID, default repo, aliases) validated live against the Devin API, disconnect and delete-account endpoints, and reconnect-on-focus so new connections reach the voice session.
- [x] **40. Spotify Connect per User:** Replace the operator-only `/spotify/login` flow with per-user `POST /connections/spotify/authorize` and a public callback using a signed, single-use `state`, store and rotate refresh tokens per user, surface reconnect and "X of 5 Spotify users" states.
- [x] **41. Notion Connect (Public Connection OAuth):** Add the Notion public-connection authorize/callback flow with access + refresh tokens, workspace labels, a paste-a-token fallback, and the `/privacy` and `/terms` pages Notion requires.
- [ ] **42. Owner Migration, Rollout & Docs:** Add a `migrate:owner` script moving today's env credentials onto the first admin account, remove `PUDING_ACCESS_TOKEN` and `AccessTokenPrompt`, enforce production env validation, update `render.yaml` / preview secrets, and document Google, Neon, Spotify and Notion setup plus a multi-user verification checklist in `DEPLOYMENT.md`.

> Spotify apps in development mode are limited to 5 users, each added by hand in the Spotify dashboard. PR previews keep using shared env credentials for Spotify and Notion because OAuth redirect URIs cannot follow per-PR hostnames.

### Phase 9: Grok Build Cloud Agents (Replacing Devin)

Replaces the Devin coding-agent integration with Grok Build Cloud Agents (REST API v1) while keeping Gemini Live API for voice, reusing `CodingAgentService`, `SpokenReader`, `DilemmaParser`, and per-user Settings connections. Detailed design: `docs/design/phase_9_design.md`.

- [x] **43. Grok Build Cloud Agents API Client & Credential Provider:** Replace `"devin"` with `"grok"` in `PROVIDERS`, Drizzle `schema.ts`, `ConfigService` (`GROK_*` env vars), and `EnvCredentialStore`; move `apps/server/src/devin/` to `apps/server/src/coding-agent/` and implement `GrokAgentService` over the Cloud Agents API v1 (create in `plan`/`agent` modes, list + run hydration, run-history messages, follow-up/steer, cancel + archive, repo URL normalization, concurrency cap).
- [x] **44. Grok Voice Tools, Instructions & Proactive Watcher:** Rename the seven `GeminiTool`s to `*_grok_*` (`requires = "grok"`), update `GROK_TOOL_INSTRUCTIONS`, `GeminiModule`, `GeminiSession` (`[Grok update]` notes), `ServerMessage` (`type: "grok"`), and `AgentWatcher` (mapping finished runs with dilemmas to `waiting_for_user`).
- [x] **45. Settings Page (Grok API Key), Chat Cards & Cleanup:** Replace `PUT /connections/devin` and `DevinKeyForm` with `PUT /connections/grok` (live validation via `GET /v1/agents?limit=1`) and `GrokKeyForm` (API key, default repo, aliases, optional default model), update `ChatWindow` cards (`Open in Grok Build`), CSS, `/privacy`, `/terms`, `.env.example`, and `DEPLOYMENT.md`.

> Requires a Grok Build API key (Grok Dashboard → API Keys) with target repositories connected to Grok Build. Grok tools are disabled in PR previews by default (`GROK_ENABLE_IN_PREVIEW`).

### Phase 10: Per-User Profile & Voice Selection with Preview

Gives every user a persistent Puding profile on `/settings`: a fixed voice picked from a curated allowlist with audio preview before saving (SHL-5), a default reply language, and an optional lightweight personality pre-prompt (SHL-6), enforced server-side on every Gemini Live session. Detailed design: `docs/design/phase_10_design.md`.

- [x] **46. User Profile Schema, Curated Voice Catalog & Profile API:** Add `voice_name`, `default_language`, and `personality_prompt` columns to `users` (`0002_user_profile.sql`), define `CURATED_VOICES` and `CURATED_LANGUAGES` with validation in `apps/server/src/profile/`, expose `profile` on `GET /me`, and add `GET /me/profile/options` and `PUT /me/profile` (invalidating `AuthService` cache and emitting `ProfileEvents`).
- [x] **47. Server-Enforced Voice, Language & Personality in Live Sessions:** Pass `user.profile` into `GeminiSession`, enforce `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` server-side, assemble `systemInstruction` in precedence order (base → tool rules → language directive → delimited personality pre-prompt), and wire `profile_changed` through `ProxyGateway` and `useLiveSession` for reconnect-on-focus.
- [ ] **48. Voice Preview Endpoint & Settings Profile UI:** Add `VoicePreviewService` and `POST /me/profile/preview` (1-turn Gemini Live synthesis returning 24kHz WAV, cached for stock `(voiceName, defaultLanguage)` samples, rate-limited via `UsageLimiter`), and add `ProfileForm` to `/settings` with curated voice cards + per-voice preview buttons, language selector, 500-char personality textarea, full-settings preview, and save action.

---

## Future Features

These features are excluded from the active roadmap stages and will be planned in detail in the future:

- **Semantic Long-Term Memory (RAG Integration):**
  - PostgreSQL with `pgvector` for storing and retrieving semantic context across separate sessions.
  - Asynchronous background session summarizer.
  - Context injection pipeline to insert memory directly into the initial system prompt.
- **Extended Spotify Transport Controls:**
  - `pause_music`, `resume_music`, `skip_track`, and `set_volume` tools.
  - `get_current_track` for anaphoric requests ("add this song to my playlist").

---

## 6. Verification & Testing Strategy

- **Latency Check:** Measure time-to-first-audio chunk using server logs to ensure performance stays under the 500ms threshold.
- **Audio Artifact Audits:** Verify that downsampling and upsampling rates prevent popping, clicking, or robotic distortion in the conversation loop.
- **Interruption Integrity:** Confirm that audio streaming immediately cuts off upon vocal input without dropping subsequent packets.
