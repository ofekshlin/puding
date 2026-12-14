import React, { useEffect, useRef, useState } from "react";
import { ChatMessage } from "../hooks/useLiveSession";

interface ChatWindowProps {
  messages: ChatMessage[];
  isThinking: boolean;
}

interface IntegrationCardProps {
  data: any;
}

const SpotifyCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card spotify-card">
    <div className="card-header">
      <span className="card-icon">🎵</span>
      <span className="card-title">Spotify Playback</span>
      {data.action && <span className="badge spotify-badge">{data.action}</span>}
    </div>
    <div className="card-body spotify-body">
      {data.albumArt && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="album-art"
          src={data.albumArt}
          alt={`${data.track || "Album"} cover art`}
        />
      )}
      <div className="track-details">
        <strong className="track-name">{data.track || "Unknown Track"}</strong>
        <span className="artist-name">{data.artist || "Unknown Artist"}</span>
        {data.playlist && (
          <span className="playlist-name">Playlist: {data.playlist}</span>
        )}
      </div>
    </div>
    {data.isPlaying && (
      <div className="playback-indicator">
        <span className="bar"></span>
        <span className="bar"></span>
        <span className="bar"></span>
      </div>
    )}
  </div>
);

const NotionCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card notion-card">
    <div className="card-header">
      <span className="card-icon">📝</span>
      <span className="card-title">Notion Workspace</span>
    </div>
    <div className="card-body">
      <strong className="doc-title">{data.title || "Untitled Page"}</strong>
      <p className="doc-summary">{data.summary || "Summary..."}</p>
    </div>
    <div className="card-footer">
      <span className="badge">{data.action || "Database Logged"}</span>
    </div>
  </div>
);

const DefaultIntegrationCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card default-card">
    <pre>{JSON.stringify(data, null, 2)}</pre>
  </div>
);

const SearchCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card search-card">
    <div className="card-header">
      <span className="card-icon">🔍</span>
      <span className="card-title">Web Search</span>
    </div>
    <div className="card-body">
      <strong className="search-query">Query: &quot;{data.query}&quot;</strong>
      <div className="search-results-list">
        {data.results && data.results.length > 0 ? (
          data.results.map((res: any, idx: number) => (
            <div key={idx} className="search-result-item">
              <a
                href={res.url}
                target="_blank"
                rel="noopener noreferrer"
                className="search-result-link"
              >
                {res.title}
              </a>
              <p className="search-result-snippet">{res.snippet}</p>
            </div>
          ))
        ) : (
          <p className="search-no-results">No results found.</p>
        )}
      </div>
    </div>
  </div>
);

const GROK_STATE_LABELS: Record<string, string> = {
  working: "Working",
  waiting_for_user: "Needs you",
  waiting_for_approval: "Needs approval",
  finished: "Finished",
  sleeping: "Asleep",
  stopped: "Stopped",
};

const safeHref = (url?: string) =>
  url && /^https:\/\//.test(url) ? url : undefined;

const GrokStateBadge: React.FC<{ state: string }> = ({ state }) => (
  <span className={`badge grok-badge grok-state-${state}`}>
    {GROK_STATE_LABELS[state] ?? state}
  </span>
);

const GrokHeader: React.FC<{
  title: string;
  children?: React.ReactNode;
}> = ({ title, children }) => (
  <div className="card-header">
    <span className="card-icon">🤖</span>
    <span className="card-title">{title}</span>
    {children}
  </div>
);

const GrokOpenLink: React.FC<{ url?: string }> = ({ url }) => {
  const href = safeHref(url);
  return href ? (
    <a
      className="grok-open-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      Open in Grok Build
    </a>
  ) : null;
};

const GrokSessionCard: React.FC<IntegrationCardProps> = ({ data }) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="integration-card grok-card">
      <GrokHeader title="Grok Agent">
        <GrokStateBadge state={data.state} />
      </GrokHeader>
      <div className="card-body">
        <strong className="grok-title">{data.title}</strong>
        {data.stateReason && (
          <span className="grok-muted">{data.stateReason}</span>
        )}
        {data.latestMessage && (
          <>
            <div
              className={`grok-message ${expanded ? "expanded" : "collapsed"}`}
            >
              {data.latestMessage}
            </div>
            <button
              type="button"
              className="grok-toggle"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          </>
        )}
        {data.pullRequests?.length > 0 && (
          <div className="grok-prs">
            {data.pullRequests.map((pr: any, idx: number) => (
              <a
                key={idx}
                href={safeHref(pr.url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Pull request {idx + 1}
                {pr.state ? ` (${pr.state})` : ""}
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="card-footer">
        <GrokOpenLink url={data.url} />
      </div>
    </div>
  );
};

const GrokSessionListCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card grok-card">
    <GrokHeader title="Grok Agents" />
    <div className="card-body">
      {data.sessions?.length ? (
        <ol className="grok-list">
          {data.sessions.map((s: any) => (
            <li key={s.index} className="grok-list-row">
              <span className="grok-index">{s.index}</span>
              <a
                href={safeHref(s.url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {s.title}
              </a>
              <GrokStateBadge state={s.state} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="grok-muted">No agents.</p>
      )}
    </div>
  </div>
);

const GrokReadingCard: React.FC<IntegrationCardProps> = ({ data }) => {
  const total = data.sections?.length ?? 0;
  const progress =
    data.current < 0
      ? "Outline"
      : data.current >= total
        ? "Done"
        : `${data.current + 1} of ${total}`;
  return (
    <div className="integration-card grok-card">
      <GrokHeader title="Reading">
        <span className="badge grok-badge">{progress}</span>
      </GrokHeader>
      <div className="card-body">
        <strong className="grok-title">{data.title}</strong>
        {data.sections?.map((section: any, idx: number) => (
          <div
            key={idx}
            className={`grok-section ${idx === data.current ? "current" : ""}`}
          >
            <span className="grok-section-heading">{section.heading}</span>
            <p>{section.text}</p>
          </div>
        ))}
      </div>
      <div className="card-footer">
        <GrokOpenLink url={data.url} />
      </div>
    </div>
  );
};

const GrokQuestionCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card grok-card">
    <GrokHeader title="Grok asks" />
    <div className="card-body">
      <strong className="grok-title">{data.question}</strong>
      <ol className="grok-list">
        {data.options?.map((option: any) => (
          <li key={option.label} className="grok-option">
            <span className="grok-index">{option.label}</span>
            <span>{option.text}</span>
            {data.recommendation?.label === option.label && (
              <span className="badge grok-badge grok-recommended">
                Recommended
              </span>
            )}
          </li>
        ))}
      </ol>
      {data.recommendation?.reason && (
        <span className="grok-muted">{data.recommendation.reason}</span>
      )}
    </div>
    <div className="card-footer">
      <GrokOpenLink url={data.url} />
    </div>
  </div>
);

const GrokConfirmCard: React.FC<IntegrationCardProps> = ({ data }) => (
  <div className="integration-card grok-card grok-confirm">
    <GrokHeader
      title={data.action === "stop" ? "Stop agent?" : "Start agent?"}
    >
      <span className="badge grok-badge">Waiting for your yes</span>
    </GrokHeader>
    <div className="card-body">
      <span>{data.readBack}</span>
    </div>
  </div>
);

const GROK_RENDERERS: Record<string, React.FC<IntegrationCardProps>> = {
  session: GrokSessionCard,
  list: GrokSessionListCard,
  reading: GrokReadingCard,
  question: GrokQuestionCard,
  confirm: GrokConfirmCard,
};

const GrokCard: React.FC<IntegrationCardProps> = ({ data }) => {
  const Renderer = GROK_RENDERERS[data?.kind] || DefaultIntegrationCard;
  return <Renderer data={data} />;
};

const INTEGRATION_RENDERERS: Record<string, React.FC<IntegrationCardProps>> = {
  spotify: SpotifyCard,
  notion: NotionCard,
  search: SearchCard,
  grok: GrokCard,
};

export const ChatWindow: React.FC<ChatWindowProps> = ({
  messages,
  isThinking,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [messages, isThinking]);

  const renderIntegrationCard = (type: string, data: any) => {
    const Renderer = INTEGRATION_RENDERERS[type] || DefaultIntegrationCard;
    return <Renderer data={data} />;
  };

  return (
    <div className="chat-window-container" ref={containerRef}>
      {messages.length === 0 ? (
        <div className="chat-empty-state">
          <p>No messages yet. Send a message or start speaking to begin.</p>
        </div>
      ) : (
        <div className="chat-messages-list">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`chat-message-item ${msg.sender === "user" ? "user" : "puding"} ${
                msg.isStreaming ? "streaming" : ""
              }`}
            >
              <div className="chat-message-bubble">
                <div className="chat-message-sender">
                  {msg.sender === "user" ? "You" : "Puding"}
                </div>
                <div className="chat-message-text">
                  {msg.text}
                  {msg.isStreaming && (
                    <span className="streaming-cursor">|</span>
                  )}
                </div>
                {msg.integration && (
                  <div className="chat-message-integration">
                    {renderIntegrationCard(
                      msg.integration.type,
                      msg.integration.data,
                    )}
                  </div>
                )}
                <div className="chat-message-time">{msg.timestamp}</div>
              </div>
            </div>
          ))}

          {isThinking && (
            <div className="chat-message-item puding thinking">
              <div className="chat-message-bubble">
                <div className="chat-message-sender">Puding</div>
                <div className="chat-message-text thinking-dots">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
