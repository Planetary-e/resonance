import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ChannelScreen from './Channel.js';

describe('protocol v2 channel controls', () => {
  it('lets an open pairwise channel send disclosures without offering obsolete consent actions', () => {
    const html = renderToStaticMarkup(
      <ChannelScreen
        channels={[]}
        activeChannel={{
          id: 'channel-test', matchId: 'match-test', partnerDID: 'rel-test',
          state: 'open', protocolVersion: 2,
        }}
        messages={[]}
        contentRequests={[]}
        onRequestContent={async () => ({})}
        onContentGrant={async () => ({})}
        onContentDeny={async () => ({})}
        onSelect={async () => {}}
        onDisclose={async () => ({})}
        onAccept={async () => ({})}
        onReject={async () => ({})}
        onClose={async () => ({})}
        onToast={() => {}}
      />,
    );

    expect(html).toContain('Share a disclosure...');
    expect(html).toContain('Send');
    expect(html).toContain('Close');
    expect(html).not.toContain('>Accept<');
    expect(html).not.toContain('>Reject<');
  });

  it('keeps explicit original authorization separate from channel consent', () => {
    const html = renderToStaticMarkup(
      <ChannelScreen
        channels={[]}
        activeChannel={{
          id: `chn_${'A'.repeat(43)}`, matchId: `match_${'M'.repeat(43)}`,
          partnerDID: 'pub-test', state: 'open', protocolVersion: 2, clientHeld: true,
        }}
        messages={[]}
        contentRequests={[{
          requestId: `creq_${'C'.repeat(43)}`, channelId: `chn_${'A'.repeat(43)}`,
          direction: 'inbound', state: 'held', publicationId: 'pub-test',
          createdAt: 1, expiresAt: 2, responseReceived: false, grantId: null, grantState: null,
        }]}
        onRequestContent={async () => ({})}
        onContentGrant={async () => ({})}
        onContentDeny={async () => ({})}
        onSelect={async () => {}}
        onDisclose={async () => ({})}
        onAccept={async () => ({})}
        onReject={async () => ({})}
        onClose={async () => ({})}
        onToast={() => {}}
      />,
    );
    expect(html).toContain('Grant original');
    expect(html).toContain('Deny');
    expect(html).toContain('Request original');
    expect(html).not.toContain('>Accept<');
    expect(html).not.toContain('>Reject<');
  });
});
