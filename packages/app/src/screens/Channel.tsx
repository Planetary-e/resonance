import React, { useState, useRef, useEffect } from 'react';
import type { Channel as ChannelData, ContentRequest } from '../api.client';
import type { ChannelMessage } from '../hooks/useChannels';

function truncateDID(did: string | null | undefined): string {
  if (!did) return 'unknown';
  if (did.length <= 24) return did;
  return did.substring(0, 20) + '...';
}

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = Math.max(0, now - then);

  const seconds = Math.floor(diff / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : new Date(dateStr).toLocaleDateString();
}

// ============================================================================
// Channel List (no active channel)
// ============================================================================

function ChannelList({
  channels,
  onSelect,
}: {
  channels: ChannelData[];
  onSelect: (id: string) => void;
}) {
  if (channels.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.4">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </div>
        <div className="empty-title">No channels open</div>
        <div className="empty-description">
          Channels open when you connect with a match for gradual disclosure.
        </div>
      </div>
    );
  }

  return (
    <>
      {channels.map(ch => {
        const stateClass =
          ch.state === 'open' ? 'connected'
          : ch.state === 'pending' ? 'pending'
          : 'closed';
        return (
          <div
            className="channel-item"
            key={ch.id}
            onClick={() => onSelect(ch.id)}
          >
            <div className="channel-info">
              <span className={`status-dot ${stateClass}`} />
              <span className="channel-peer">
                {truncateDID(ch.partnerDID || ch.matchId || ch.id)}
              </span>
            </div>
            <span className={`badge badge-${ch.state || 'pending'}`}>
              {ch.state || 'unknown'}
            </span>
          </div>
        );
      })}
    </>
  );
}

// ============================================================================
// Active Channel View
// ============================================================================

function ChannelView({
  channel,
  messages,
  contentRequests,
  onRequestContent,
  onContentGrant,
  onContentDeny,
  onDisclose,
  onAccept,
  onReject,
  onClose,
  onBack,
  onToast,
}: {
  channel: ChannelData;
  messages: ChannelMessage[];
  contentRequests: ContentRequest[];
  onRequestContent: (channelId: string) => Promise<{ error?: string }>;
  onContentGrant: (requestId: string) => Promise<{ error?: string }>;
  onContentDeny: (requestId: string) => Promise<{ error?: string }>;
  onDisclose: (text: string, level: string) => Promise<{ error?: string }>;
  onAccept: (msg?: string) => Promise<{ error?: string }>;
  onReject: (reason?: string) => Promise<{ error?: string }>;
  onClose: () => Promise<{ error?: string }>;
  onBack: () => void;
  onToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}) {
  const [text, setText] = useState('');
  const [level, setLevel] = useState('general');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const isOpen = channel.state === 'open';

  async function handleDisclose(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    const result = await onDisclose(trimmed, level);
    if (result.error) {
      onToast(result.error, 'error');
    } else {
      setText('');
    }
  }

  async function handleAccept() {
    const result = await onAccept();
    if (result.error) {
      onToast(result.error, 'error');
    } else {
      onToast('Connection accepted.', 'success');
    }
  }

  async function handleReject() {
    const result = await onReject();
    if (result.error) {
      onToast(result.error, 'error');
    } else {
      onToast('Connection rejected.', 'info');
    }
  }

  async function handleClose() {
    const result = await onClose();
    if (result.error) {
      onToast(result.error, 'error');
    } else {
      onToast('Channel closed.', 'info');
    }
  }

  async function handleContent(requestId: string, grant: boolean) {
    const result = grant ? await onContentGrant(requestId) : await onContentDeny(requestId);
    if (result.error) onToast(result.error, 'error');
  }

  async function handleRequestContent() {
    const result = await onRequestContent(channel.id);
    if (result.error) onToast(result.error, 'error');
  }

  const stateClass =
    channel.state === 'open' ? 'connected'
    : channel.state === 'pending' ? 'pending'
    : 'closed';

  return (
    <div className="channel-view">
      {/* Header */}
      <div className="channel-header">
        <div className="channel-title">
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            Back
          </button>
          <span className={`status-dot ${stateClass}`} />
          <span className="text-mono text-sm">
            {truncateDID(channel.partnerDID)}
          </span>
          <span className={`badge badge-${channel.state}`}>
            {channel.state}
          </span>
          {channel.similarity != null && (
            <span className="text-sm text-muted">
              {Math.round(channel.similarity * 100)}% similar
            </span>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="channel-messages">
        {messages.length === 0 ? (
          <div className="message-system">
            {channel.protocolVersion === 2
              ? channel.state === 'open'
                ? 'Secure pairwise channel established. Disclosures are end-to-end encrypted.'
                : 'Consent sent. The channel will open after the partner processes their mailbox.'
              : 'No messages yet. Start by sharing a disclosure.'}
          </div>
        ) : (
          messages.map((m, i) => {
            if (m.type === 'system') {
              return (
                <div className="message-system" key={i}>
                  {m.text}
                </div>
              );
            }
            return (
              <div
                className={`message ${m.from === 'me' ? 'sent' : 'received'}`}
                key={i}
              >
                <div className="message-avatar">
                  {m.from === 'me' ? 'You' : 'P'}
                </div>
                <div>
                  <div className="message-bubble">
                    {m.level && (
                      <div className="message-level">{m.level}</div>
                    )}
                    {m.text}
                  </div>
                  <div className="message-time">{timeAgo(m.time)}</div>
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Actions */}
      {channel.clientHeld && isOpen && (
        <section className="channel-actions" aria-label="Original content requests">
          <button className="btn btn-secondary btn-sm" onClick={handleRequestContent}>Request original</button>
          {contentRequests.filter(request => request.channelId === channel.id).map(request => (
            <div key={request.requestId}>
              <span>{request.direction} content request: {request.state}</span>
              {request.receivedText !== undefined && <p>{request.receivedText}</p>}
              {request.direction === 'inbound' && !['denied', 'completed', 'superseded', 'expired'].includes(request.state)
                && request.grantState !== 'used' && (
                  <div className="channel-btns">
                    <button className="btn btn-primary btn-sm" onClick={() => handleContent(request.requestId, true)}>Grant original</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => handleContent(request.requestId, false)}>Deny</button>
                  </div>
                )}
            </div>
          ))}
        </section>
      )}
      <div className="channel-actions">
        {isOpen && (
          <form className="disclose-form" onSubmit={handleDisclose}>
            <select value={level} onChange={e => setLevel(e.target.value)}>
              <option value="general">General</option>
              <option value="specific">Specific</option>
              <option value="identifying">Identifying</option>
            </select>
            <input
              type="text"
              placeholder="Share a disclosure..."
              value={text}
              onChange={e => setText(e.target.value)}
            />
            <button
              className="btn btn-primary btn-sm"
              type="submit"
              disabled={!text.trim()}
            >
              Send
            </button>
          </form>
        )}

        {isOpen && channel.protocolVersion !== 2 && (
          <div className="channel-btns">
            <button className="btn btn-success btn-sm" onClick={handleAccept}>
              Accept
            </button>
            <button className="btn btn-danger btn-sm" onClick={handleReject}>
              Reject
            </button>
            <button className="btn btn-secondary btn-sm" onClick={handleClose}>
              Close
            </button>
          </div>
        )}
        {isOpen && channel.protocolVersion === 2 && (
          <div className="channel-btns">
            <button className="btn btn-secondary btn-sm" onClick={handleClose}>
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Main Channel Screen
// ============================================================================

interface ChannelScreenProps {
  channels: ChannelData[];
  activeChannel: ChannelData | null;
  messages: ChannelMessage[];
  contentRequests: ContentRequest[];
  onRequestContent: (channelId: string) => Promise<{ error?: string }>;
  onContentGrant: (requestId: string) => Promise<{ error?: string }>;
  onContentDeny: (requestId: string) => Promise<{ error?: string }>;
  onSelect: (channelId: string | null) => Promise<void>;
  onDisclose: (text: string, level: string) => Promise<{ error?: string }>;
  onAccept: (msg?: string) => Promise<{ error?: string }>;
  onReject: (reason?: string) => Promise<{ error?: string }>;
  onClose: () => Promise<{ error?: string }>;
  onToast: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export default function ChannelScreen({
  channels,
  activeChannel,
  messages,
  contentRequests,
  onRequestContent,
  onContentGrant,
  onContentDeny,
  onSelect,
  onDisclose,
  onAccept,
  onReject,
  onClose,
  onToast,
}: ChannelScreenProps) {
  return (
    <div className="screen-container">
      <h2>Channels</h2>

      {activeChannel ? (
        <ChannelView
          channel={activeChannel}
          messages={messages}
          contentRequests={contentRequests}
          onRequestContent={onRequestContent}
          onContentGrant={onContentGrant}
          onContentDeny={onContentDeny}
          onDisclose={onDisclose}
          onAccept={onAccept}
          onReject={onReject}
          onClose={onClose}
          onBack={() => onSelect(null)}
          onToast={onToast}
        />
      ) : (
        <ChannelList channels={channels} onSelect={id => onSelect(id)} />
      )}
    </div>
  );
}
