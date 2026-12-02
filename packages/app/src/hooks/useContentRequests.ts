import { useCallback, useState } from 'react';
import {
  denyContent,
  getContentRequests,
  grantContent,
  requestContent,
  type ContentRequest,
} from '../api.client';

export function useContentRequests() {
  const [contentRequests, setContentRequests] = useState<ContentRequest[]>([]);

  const refresh = useCallback(async () => {
    setContentRequests(await getContentRequests());
  }, []);

  const request = useCallback(async (channelId: string) => {
    const result = await requestContent(channelId);
    if (!result.error) await refresh();
    return result;
  }, [refresh]);

  const grant = useCallback(async (requestId: string) => {
    const result = await grantContent(requestId);
    if (!result.error) await refresh();
    return result;
  }, [refresh]);

  const deny = useCallback(async (requestId: string) => {
    const result = await denyContent(requestId);
    if (!result.error) await refresh();
    return result;
  }, [refresh]);

  return { contentRequests, refresh, request, grant, deny };
}
