import { describe, expect, it, vi, beforeEach } from 'vitest';
import { refreshClientHeldViews, requestOfflineContact } from './search-actions.js';
import { requestOfflineDiscovery } from '../api.client.js';

vi.mock('../api.client', () => ({ requestOfflineDiscovery: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

describe('client-held UI actions', () => {
  it('requests contact from the selected local publication and refreshes dependent views', async () => {
    vi.mocked(requestOfflineDiscovery).mockResolvedValue({ requestId: 'oreq_test', matchId: 'match_test' });
    const views = {
      matches: { refresh: vi.fn(async () => {}) },
      channels: { refresh: vi.fn(async () => {}) },
      content: { refresh: vi.fn(async () => {}) },
      session: { refresh: vi.fn(async () => ({})) },
    };
    const result = await requestOfflineContact('pub_source', 'pub_target', () => refreshClientHeldViews(views));
    expect(result).toMatchObject({ requestId: 'oreq_test', matchId: 'match_test' });
    expect(requestOfflineDiscovery).toHaveBeenCalledWith('pub_source', 'pub_target');
    for (const view of Object.values(views)) expect(view.refresh).toHaveBeenCalledOnce();
  });

  it('does not call the network without a local source publication', async () => {
    const result = await requestOfflineContact(undefined, 'pub_target', vi.fn());
    expect(result.error).toContain('Publish an item');
    expect(requestOfflineDiscovery).not.toHaveBeenCalled();
  });
});
