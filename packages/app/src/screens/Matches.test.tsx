import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.stubGlobal('window', { location: { origin: 'http://localhost', port: '' } });
const { default: Matches } = await import('./Matches.js');

it('shows pending original requests separately from relationship matches', () => {
  const html = renderToStaticMarkup(
    <Matches
      privateDeliveryAvailable={true}
      savedRequestsAvailable={false}
      onMailboxChange={async () => {}}
      matches={[]}
      items={[]}
      contentRequests={[{
        requestId: `creq_${'C'.repeat(43)}`,
        channelId: `chn_${'A'.repeat(43)}`,
        direction: 'inbound',
        state: 'held',
        publicationId: 'pub-test',
        createdAt: 1,
        expiresAt: 2,
        responseReceived: false,
        grantId: null,
        grantState: null,
      }]}
      onContentGrant={async () => ({})}
      onContentDeny={async () => ({})}
      onConnect={async () => ({})}
      onToast={() => {}}
      onSwitchToChannels={() => {}}
    />,
  );
  expect(html).toContain('Relationship consent does not share original content');
  expect(html).toContain('Grant original');
  expect(html).toContain('Deny');
});
