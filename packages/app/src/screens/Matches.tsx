import React from 'react';
import SavedRequests from '../components/SavedRequests';
import MatchCard from '../components/MatchCard';
import type { Match, Item, ContentRequest } from '../api.client';

interface MatchesProps {
  privateDeliveryAvailable: boolean;
  savedRequestsAvailable: boolean;
  onMailboxChange: () => Promise<void>;
  matches: Match[];
  items: Item[];
  contentRequests: ContentRequest[];
  onContentGrant: (requestId: string) => Promise<{ error?: string }>;
  onContentDeny: (requestId: string) => Promise<{ error?: string }>;
  onConnect: (matchId: string) => Promise<{ channelId?: string; error?: string }>;
  onToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  onSwitchToChannels: () => void;
}

export default function Matches({ matches, items, contentRequests, onContentGrant, onContentDeny, onConnect, onToast, onSwitchToChannels, privateDeliveryAvailable, savedRequestsAvailable, onMailboxChange }: MatchesProps) {
  const itemMap = new Map(items.map(i => [i.id, i]));
  const pendingContent = contentRequests.filter(request => request.direction === 'inbound'
    && !['denied', 'completed', 'superseded', 'expired'].includes(request.state)
    && request.grantState !== 'used');
  async function authorize(requestId: string, grant: boolean) {
    const result = grant ? await onContentGrant(requestId) : await onContentDeny(requestId);
    if (result.error) onToast(result.error, 'error');
    else onToast(grant ? 'Original content authorized for this request.' : 'Content request denied.', grant ? 'success' : 'info');
  }
  async function handleConnect(matchId: string) {
    const result = await onConnect(matchId);
    if (result.error) {
      onToast(result.error, 'error');
      return;
    }
    onToast('Channel initiated! Waiting for partner...', 'info');
    onSwitchToChannels();
  }

  return (
    <div className="screen-container">
      <h2>Matches</h2>
      {savedRequestsAvailable && <SavedRequests kind="mailbox" canSaveMailbox={privateDeliveryAvailable} onChange={onMailboxChange} onToast={onToast} />}

      {pendingContent.length > 0 && (
        <section aria-label="Pending content requests">
          <h3>Content requests</h3>
          <p>Relationship consent does not share original content. Authorize each request explicitly.</p>
          {pendingContent.map(request => (
            <div key={request.requestId} className="match-actions">
              <span>Request {request.requestId.slice(0, 16)}…</span>
              <button className="btn btn-primary btn-sm" onClick={() => authorize(request.requestId, true)}>Grant original</button>
              <button className="btn btn-secondary btn-sm" onClick={() => authorize(request.requestId, false)}>Deny</button>
            </div>
          ))}
        </section>
      )}

      {matches.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.4">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
          </div>
          <div className="empty-title">No matches yet</div>
          <div className="empty-description">
            When someone matches with your published items, they will appear here.
          </div>
        </div>
      ) : (
        matches.map(m => (
          <MatchCard key={m.id} match={m} item={itemMap.get(m.itemId)} onConnect={handleConnect} />
        ))
      )}
    </div>
  );
}
