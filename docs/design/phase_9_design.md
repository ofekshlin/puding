# Phase 9 Design: Grok Build Cloud Agents (Replacing Devin)

## 1. Overview

This phase replaces Puding's Devin coding-agent integration (Phase 7 + Phase 8's Devin connection) with **[Grok Build Cloud Agents](https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints)** while keeping Google Gemini Live API as Puding's voice engine.

From the PWA the user keeps the exact same voice workflows:

1. **Plan** — "Puding, ask Grok to plan dark mode for the web app" → creates a Cloud Agent in `mode: "plan"` that investigates the repo and replies with a plan without writing code.
2. **Develop** — "Go ahead with the plan" / "Have Grok implement stage 43" → starts or follows up in `mode: "agent"` with `autoCreatePR: true`.
3. **Manage** — "What are my Grok agents doing?", "What did Grok say on the login bug?", "Tell it to use pnpm", "Stop the Spotify agent".
4. **Listen & answer** — `SpokenReader` and `DilemmaParser` continue to read plans and dilemmas aloud section by section and send the user's chosen option back.
5. **Proactive updates** — while Puding is open, `AgentWatcher` notifies the voice session when a run finishes, asks a question, or stops with an error.

### 1.1 Why Grok Build Cloud Agents (and not Grok Bot)

| Option | Verdict |
| --- | --- |
| **Grok Build Cloud Agents API v1** (public beta REST + SSE) | **Chosen.** Supports creating repo-backed agents (`plan` / `agent` modes), listing/inspecting agents and runs, follow-up/steer prompts, cancellation/archiving, and per-user API keys. Maps cleanly onto Puding's existing `CodingAgentService` abstraction. |
| **Grok Bot** (`docs.grok.com/grok-bot`) | **Not viable directly.** Grok Bot has no public chat/session API (only an org/team Admin API for settings and billing). Reaching it would require an indirect Slack/Teams/email bridge with no structured run status or PR links. |

### 1.2 External prerequisites (non-code)

- A **Grok Build API key** (user API key from **Grok Dashboard → API Keys**, or a service account API key). Unlike Devin, no separate organization ID is required.
- Target repositories (e.g. `https://github.com/ofekshlin/puding`) connected to Grok Build under the user's source control provider.
- **Note on base URL:** The Cloud Agents API v1 docs currently serve examples against `https://api.cursor.com/v1/...`. Puding exposes `GROK_AGENTS_API_BASE` (default `https://api.cursor.com`) so it can switch without code changes if SpaceXSI moves or aliases the host.

---

## 2. API Surface Used

All requests use `Authorization: Bearer <apiKey>` against `${GROK_AGENTS_API_BASE}` (default `https://api.cursor.com`).

| Purpose | Endpoint | Key fields used |
| --- | --- | --- |
| Validate key | `GET /v1/agents?limit=1` | `200` confirms key + Cloud Agents scope; `401`/`403` → `rejected` |
| Start an agent | `POST /v1/agents` | `prompt.text`, `name`, `mode` (`"plan"` \| `"agent"`), `repos: [{ url }]`, `autoCreatePR`, optional `model: { id }` |
| List agents | `GET /v1/agents` | `limit`, `includeArchived=false`; returns durable agent identity fields (`id`, `name`, `status`, `latestRunId`, `updatedAt`, web URL) |
| Agent detail | `GET /v1/agents/{id}` | full record (`status`: `ACTIVE` \| `IDLE` \| `ARCHIVED`, `latestRunId`, `repos`, `url`) |
| Run detail | `GET /v1/agents/{id}/runs/{runId}` | `status` (`CREATING`, `RUNNING`, `WAITING_FOR_BACKGROUND_WORK`, `FINISHED`, `ERROR`, `CANCELLED`, `EXPIRED`), `result`, `git.branches[].prUrl`, `updatedAt` |
| Conversation | `GET /v1/agents/{id}/runs` | list of runs (reversed to chronological order): each run's `prompt.text` → `from: "user"`, terminal `result` → `from: "agent"` |
| Follow-up / steer | `POST /v1/agents/{id}/runs` | `prompt.text`, optional `mode`; passes `delivery: "steer"` when the agent is `ACTIVE` so follow-ups do not fail with `409 agent_busy` |
| Stop an agent | `POST /v1/agents/{id}/runs/{runId}/cancel` + `POST /v1/agents/{id}/archive` | Cancels any active run (ignoring `409 run_not_cancellable`), then archives the agent (idempotent soft-stop; avoids irreversible `DELETE /v1/agents/{id}`) |

### 2.1 Status mapping to `AgentSessionState`

| Grok Agent / Latest Run Status | `AgentSessionState` | Spoken as | Notify? |
| --- | --- | --- | --- |
| Run `CREATING` / `RUNNING` / `WAITING_FOR_BACKGROUND_WORK` | `"working"` | "working" | no |
| Agent `IDLE` + run `FINISHED` (with dilemma detected by `DilemmaParser`) | `"waiting_for_user"` | "waiting for you" | **yes** |
| Agent `IDLE` + run `FINISHED` (no dilemma) | `"finished"` | "finished" | **yes** |
| Run `ERROR` / `CANCELLED` / `EXPIRED` | `"stopped"` | "stopped: \<reason\>" | **yes** |
| Agent `ARCHIVED` | `"stopped"` | "stopped" | no |

### 2.2 Notable differences from Devin v3

- **No session `tags`:** Grok Cloud Agents v1 has no `tags` field. `listSessions` lists the user's non-archived agents (`includeArchived=false`, newest first), which also lets voice commands inspect and steer agents started from the Grok Build UI.
- **No ACU cap:** `DEVIN_MAX_ACU_PER_SESSION` and `acusConsumed` are removed; `GROK_MAX_ACTIVE_AGENTS` (default `3`) keeps the concurrency cap on Puding-created runs.
- **Repo format:** Users still configure repos as `owner/repo` (or a full `https://...` URL for GitLab/Bitbucket/Enterprise); `GrokAgentService` normalizes `owner/repo` → `https://github.com/owner/repo`.
- **Model instead of `devin_mode`:** `StartSessionInput.mode` (`normal|fast|lite|ultra|fusion`) is replaced by an optional `model?: string` (any ID from `GET /v1/models`, falling back to `GROK_DEFAULT_MODEL` or the user's Grok Build default when omitted).

---

## 3. Architecture & Monorepo Changes

```
puding/
├── apps/
│   ├── server/
│   │   ├── src/
│   │   │   ├── coding-agent/                      # renamed from devin/
│   │   │   │   ├── coding-agent.interface.ts      # provider-neutral CodingAgentService
│   │   │   │   ├── grok-agent.service.ts          # replaces devin.service.ts
│   │   │   │   ├── grok-agent.service.spec.ts
│   │   │   │   ├── agent-card.ts                  # replaces devin-card.ts (type: "grok")
│   │   │   │   ├── agent-instructions.ts          # GROK_TOOL_INSTRUCTIONS
│   │   │   │   ├── agent-watcher.service.ts       # replaces devin-watcher.service.ts
│   │   │   │   ├── session-resolver.service.ts    # kept, provider-neutral
│   │   │   │   ├── spoken-reader.service.ts       # kept, provider-neutral
│   │   │   │   ├── dilemma-parser.service.ts      # kept, provider-neutral
│   │   │   │   ├── coding-agent.module.ts         # replaces devin.module.ts
│   │   │   │   └── tools/
│   │   │   │       ├── start-grok-session.tool.ts
│   │   │   │       ├── list-grok-sessions.tool.ts
│   │   │   │       ├── get-grok-session.tool.ts
│   │   │   │       ├── message-grok-session.tool.ts
│   │   │   │       ├── read-grok-message.tool.ts
│   │   │   │       ├── answer-grok-question.tool.ts
│   │   │   │       └── stop-grok-session.tool.ts
│   │   │   ├── config/config.service.ts           # GROK_* getters replace DEVIN_*
│   │   │   ├── credentials/
│   │   │   │   ├── credential.types.ts            # PROVIDERS: ["spotify", "notion", "grok"]
│   │   │   │   └── env-credential-store.ts        # builds "grok" from GROK_* env vars
│   │   │   ├── database/schema.ts                 # provider enum: ["spotify", "notion", "grok"]
│   │   │   ├── connections/
│   │   │   │   ├── connections.controller.ts      # PUT /connections/grok
│   │   │   │   └── grok-connection.service.ts     # replaces devin-connection.service.ts
│   │   │   ├── gemini/                            # registers *_grok_* tools & [Grok update] notes
│   │   │   └── types/server-message.ts            # integration.type: "grok"
│   │   └── .env.example                           # GROK_* vars replace DEVIN_*
│   └── web/
│       └── src/
│           ├── components/
│           │   ├── GrokKeyForm.tsx                # replaces DevinKeyForm.tsx
│           │   ├── SettingsPanel.tsx              # Grok Build connection card
│           │   └── ChatWindow.tsx                 # GrokSessionCard / GrokSessionListCard
│           ├── lib/backendApi.ts                  # Provider union uses "grok"
│           └── app/
│               ├── globals.css                    # .grok-* card styles
│               ├── privacy/page.tsx               # copy updated from Devin to Grok Build
│               └── terms/page.tsx                 # copy updated from Devin to Grok Build
└── docs/design/phase_9_design.md
```

### 3.1 Database compatibility

`connections.provider` and `oauth_states.provider` are PostgreSQL `text` columns (with TypeScript-only enum narrowing in Drizzle), so switching `"devin"` → `"grok"` in `schema.ts` requires **no SQL DDL migration**. Any pre-existing `"devin"` rows in Postgres are ignored by `PROVIDERS` and can be cleaned up optionally without downtime.

---

## 4. Implementation Stages

Each stage ships as a focused PR stacked on this plan PR:

1. **Stage 43 — Grok Build Cloud Agents API Client & Credential Provider:**
   - Replace `"devin"` with `"grok"` in `PROVIDERS`, `ProviderSecrets` (`GrokSecret { apiKey }`), Drizzle `schema.ts`, `ConfigService` (`GROK_*` vars), and `EnvCredentialStore`.
   - Move `apps/server/src/devin/` → `apps/server/src/coding-agent/`, clean `CodingAgentService` of Devin-only fields (`acusConsumed`, `AgentMode`), and implement `GrokAgentService` over the Cloud Agents API v1 with unit tests covering create (`plan`/`agent`), list + run hydration, conversation assembly from runs, follow-up vs `steer`, cancel + archive, repo URL normalization, concurrency cap, and spoken-friendly error mapping.

2. **Stage 44 — Grok Voice Tools, Instructions & Proactive Watcher:**
   - Rename the seven voice tools to `*_grok_*` (`start_grok_session`, `list_grok_sessions`, `get_grok_session`, `message_grok_session`, `read_grok_message`, `answer_grok_question`, `stop_grok_session`) with `requires = "grok"`.
   - Update `GROK_TOOL_INSTRUCTIONS`, `GeminiModule`, `GeminiSession` (`[Grok update]` notes), `SessionToolResolver`, `ServerMessage` (`integration.type = "grok"`), and `AgentWatcher` (including `DilemmaParser` check on `FINISHED` runs so questions surface as `waiting_for_user`), plus full unit tests.

3. **Stage 45 — Settings Page (Grok API Key), Chat Cards & Cleanup:**
   - Replace `DevinConnectionService` / `PUT /connections/devin` with `GrokConnectionService` / `PUT /connections/grok` (live key check via `GET /v1/agents?limit=1`; stores API key, default repo, repo aliases, and optional default model).
   - Replace `DevinKeyForm` with `GrokKeyForm` in `/settings` (no org ID field; direct link to Grok Dashboard → API Keys), update `ChatWindow` cards (`Grok Session`, `Open in Grok Build`), `globals.css`, `/privacy`, `/terms`, `apps/server/.env.example`, and `DEPLOYMENT.md`.
   - Verify `pnpm lint`, `pnpm test`, and `pnpm run build` pass with zero remaining Devin runtime references.

---

## 5. Verification Checklist

- [ ] `pnpm lint`, `pnpm test`, and `pnpm run build` pass after every stage.
- [ ] Pasting a valid Grok Build API key in `/settings` validates live against `GET /v1/agents?limit=1`, saves encrypted in Postgres, and immediately enables Grok tools on reconnect; invalid keys show a clear inline error.
- [ ] Voice round-trip: start a `plan` agent (with confirmation read-back) → receive proactive `[Grok update]` when the run finishes → read the plan section by section via `read_grok_message` → follow up / steer → stop (cancel + archive) with confirmation.
- [ ] Mobile viewport check (320–412px) on `/settings` and chat cards (`GrokSessionCard`, `GrokSessionListCard`).
