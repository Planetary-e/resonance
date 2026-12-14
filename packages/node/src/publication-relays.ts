import { normalizeAdmissionRelay } from '@resonance/core/admission-policy';

// Keep the CLI selection bounded like the desktop. Addresses are endpoints,
// not evidence of distinct operators or a storage quorum.
export const MAX_PUBLICATION_RELAYS = 5;
export const DEFAULT_PUBLICATION_RELAY = 'ws://localhost:9090';

export type RelayOutcome = 'acknowledged' | 'rejected' | 'unconfirmed';
export interface PublicationRelay {
  url: string;
  publish?: RelayOutcome;
  withdraw?: RelayOutcome;
}

export function publicationUrls(input: string | string[] = DEFAULT_PUBLICATION_RELAY): string[] {
  const urls = [...new Set((Array.isArray(input) ? input : [input]).map(normalizeAdmissionRelay))];
  if (!urls.length || urls.length > MAX_PUBLICATION_RELAYS) {
    throw new Error(`Select between one and ${MAX_PUBLICATION_RELAYS} publication relays`);
  }
  return urls;
}

export function validatePublicationRelays(relays: PublicationRelay[]): void {
  const valid = (value: unknown) => value === undefined || value === 'acknowledged'
    || value === 'rejected' || value === 'unconfirmed';
  if (!Array.isArray(relays) || !relays.length || relays.length > MAX_PUBLICATION_RELAYS
    || relays.some(r => !r || normalizeAdmissionRelay(r.url) !== r.url
      || (!r.publish && !r.withdraw) || !valid(r.publish) || !valid(r.withdraw))
    || new Set(relays.map(r => r.url)).size !== relays.length) {
    throw new Error('Invalid publication relay history');
  }
}
