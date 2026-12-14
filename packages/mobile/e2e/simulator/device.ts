import { volunteerStore, runVolunteer } from '../../src/volunteer';
import { fingerprint } from '../../src/fingerprint';
import { openVault } from '../../src/vault';
import { makePost, recover, connect } from '../../src/exchange';

async function run() {
  const { role, relay, evidence, push } = await fetch('/scenario.json').then(r => r.json());
  let volunteerId: string | undefined;
  let publicationId: string | undefined;
  const report = async (result: string, matchId?: string) => {
    document.querySelector('output')!.textContent = result;
    await fetch(evidence, { method: 'POST', body: JSON.stringify({ role, result, matchId, volunteerId, publicationId }) });
  };
  try {
    const vault = await openVault();
    const volunteer = role === 'need' ? volunteerStore(vault, relay) : undefined;
    volunteerId = volunteer?.state.identity.did;
    let post = vault.posts.find(p => p.relay === relay);
    if (!post) {
      const text = role === 'need' ? 'I need a bike pump' : 'Bike pump';
      post = makePost(text, role, await fingerprint(text, role), relay);
      vault.save(post);
      if (role === 'need') {
        await report('saved offline');
        return;
      }
    }
    if (volunteer) runVolunteer(relay, volunteer, () => {}, 0);
    publicationId = post.record.publicationId;
    await recover(post, vault.save, push);
    const match = post.matches[0];
    if (match && !match.connected && (role === 'offer' || match.incoming)) {
      await connect(post, match, vault.save);
    }
    await report(match?.connected ? 'connected' : match?.sent ? 'requested' : 'published', match?.notice.matchId);
  } catch (error) {
    await report(String(error));
  }
}
void run();
