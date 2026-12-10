import { requestOfflineDiscovery } from '../api.client';

export async function requestOfflineContact(
  sourcePublicationId: string | undefined,
  targetPublicationId: string,
  refresh: () => Promise<void> | void,
) {
  if (!sourcePublicationId) return { error: 'Publish an item before requesting contact' };
  const result = await requestOfflineDiscovery(sourcePublicationId, targetPublicationId);
  if (!result.error) await refresh();
  return result;
}

export async function refreshClientHeldViews(views: {
  matches: { refresh(): Promise<void> };
  channels: { refresh(): Promise<void> };
  content: { refresh(): Promise<void> };
  session: { refresh(): Promise<unknown> };
}): Promise<void> {
  await Promise.all([
    views.matches.refresh(),
    views.channels.refresh(),
    views.content.refresh(),
    views.session.refresh(),
  ]);
}
