"use client";

import React, { useState } from "react";
import {
  backendRequest,
  BackendError,
  ConnectionSummary,
} from "../lib/backendApi";

const GROK_API_DOCS_URL =
  "https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints";

const ERRORS: Record<string, string> = {
  missing_key: "Enter your Grok Build API key.",
  invalid_repo: "Repositories look like owner/repo or https://github.com/owner/repo.",
  rejected: "Grok Build didn't accept this API key.",
  unreachable:
    "Couldn't reach Grok Build to check the key. Try again in a moment.",
  disabled: "Grok Build is turned off on this Puding server.",
  read_only: "This server has no database, so keys can't be saved here.",
};

function aliasesText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  return Object.entries(value as Record<string, unknown>)
    .map(([alias, repo]) => `${alias}=${String(repo)}`)
    .join(", ");
}

export interface GrokKeyFormProps {
  connection?: ConnectionSummary;
  onSaved: (connection: ConnectionSummary) => void;
}

/** Pastes a Grok Build API key; the backend validates it against Cloud Agents v1 before saving. */
export function GrokKeyForm({ connection, onSaved }: GrokKeyFormProps) {
  const settings = connection?.source === "db" ? connection.settings : {};
  const [apiKey, setApiKey] = useState("");
  const [defaultRepo, setDefaultRepo] = useState(
    typeof settings.defaultRepo === "string" ? settings.defaultRepo : "",
  );
  const [repoAliases, setRepoAliases] = useState(
    aliasesText(settings.repoAliases),
  );
  const [defaultModel, setDefaultModel] = useState(
    typeof settings.defaultModel === "string" ? settings.defaultModel : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyHint =
    typeof settings.keyHint === "string" ? settings.keyHint : undefined;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await backendRequest<ConnectionSummary>(
        "/connections/grok",
        {
          method: "PUT",
          body: { apiKey, defaultRepo, repoAliases, defaultModel },
        },
      );
      setApiKey("");
      onSaved(saved);
    } catch (err) {
      setError(
        (err instanceof BackendError && err.reason && ERRORS[err.reason]) ||
          "Couldn't save the Grok Build key.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="settings-form" onSubmit={submit}>
      <label className="settings-field">
        <span>Grok Build API Key</span>
        <input
          type="password"
          autoComplete="off"
          placeholder={keyHint ?? "Paste your Cloud Agents API key"}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          required
        />
      </label>
      <label className="settings-field">
        <span>Default repository (optional)</span>
        <input
          type="text"
          autoComplete="off"
          placeholder="owner/repo"
          value={defaultRepo}
          onChange={(e) => setDefaultRepo(e.target.value)}
        />
      </label>
      <label className="settings-field">
        <span>Repository nicknames (optional)</span>
        <input
          type="text"
          autoComplete="off"
          placeholder="web=owner/site, api=owner/api"
          value={repoAliases}
          onChange={(e) => setRepoAliases(e.target.value)}
        />
      </label>
      <label className="settings-field">
        <span>Default model (optional)</span>
        <input
          type="text"
          autoComplete="off"
          placeholder="Leave blank for Grok Build's default"
          value={defaultModel}
          onChange={(e) => setDefaultModel(e.target.value)}
        />
      </label>
      <p className="connection-card-meta">
        Where do I get a key? Create a Cloud Agents API key in your Grok Build
        dashboard. See the{" "}
        <a href={GROK_API_DOCS_URL} target="_blank" rel="noreferrer">
          Grok Build Cloud Agents API docs
        </a>
        .
      </p>
      {error && (
        <p className="signin-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="btn btn-primary btn-sm"
        disabled={saving}
      >
        {saving
          ? "Checking with Grok Build…"
          : connection?.source === "db"
            ? "Replace key"
            : "Connect Grok Build"}
      </button>
    </form>
  );
}
