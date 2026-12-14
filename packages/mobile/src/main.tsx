import { bridgeOrigin, recentBridgeInvitation } from './bridge-client';
import React, { useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { createRoot } from 'react-dom/client';
import { openVault } from './vault';
import { mobileNotifications } from './push';
import { makePost, recover, connect, stopMatching, type MobilePush, type Post } from './exchange';
import { VolunteerSettings } from './VolunteerSettings';
import './style.css';

function pilotRelay(value: string) {
  const url = new URL(value.trim());
  if (url.protocol !== 'wss:' || url.username || url.password) throw new Error('A secure pilot relay is required.');
  if (url.hash && !bridgeOrigin(url.href)) throw new Error('Invalid invitation');
  return url.href;
}

function App() {
  const vault = useRef<Awaited<ReturnType<typeof openVault>> | null>(null);
  const queue = useRef(Promise.resolve());
  const notifications = useRef<ReturnType<typeof mobileNotifications> | null>(null);
  const push = useRef<MobilePush | undefined>(undefined);
  const [alerts, setAlerts] = useState(false);
  const [alertStatus, setAlertStatus] = useState('');
  async function configureAlerts(on: boolean, prompt = false) {
    const service = notifications.current;
    if (!service) return;
    setAlertStatus('');
    await service.configure(on, prompt);
    setAlerts(service.enabled());
  }
  const [posts, setPosts] = useState<Post[]>([]);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<'need' | 'offer'>('need');
  const [relay, setRelay] = useState<string>(localStorage.getItem('pilot-relay') || import.meta.env.VITE_PILOT_RELAY || '');
  const [relayDraft, setRelayDraft] = useState(relay);
  const [editing, setEditing] = useState(!relay);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  function run(action: () => Promise<void>) {
    queue.current = queue.current.then(async () => {
      setBusy(true);
      try { await action(); }
      catch (error) { setStatus(error instanceof Error ? error.message : 'Please try again.'); }
      finally { setBusy(false); }
    });
  }
  async function refresh() {
    const device = vault.current;
    if (!device) return;
    let firstError: unknown;
    for (const post of device.posts) {
      try { await recover(post, device.save, push.current); }
      catch (error) { firstError ??= error; }
    }
    setPosts([...device.posts]);
    if (firstError) throw firstError;
    setStatus('');
  }
  useEffect(() => {
    run(async () => {
      vault.current = await openVault();
      setPosts([...vault.current.posts]);
      const key = import.meta.env.VITE_MOBILE_WAKE_PUBLIC_KEY;
      if (key) {
        notifications.current = mobileNotifications(key, setAlertStatus, value => {
          push.current = value;
          run(refresh);
        }, () => {
          // An untrusted notification must not cause observable reads across
          // every mailbox. Normal app activation and Refresh handle delivery.
          setStatus('New activity. Refresh to check your posts.');
        });
        if (notifications.current.enabled()) void configureAlerts(true);
      }
      setReady(true);
      await refresh();
    });
    function resume() { if (document.visibilityState === 'visible') run(refresh); }
    const listener = NativeApp.addListener('appStateChange', state => { if (state.isActive) run(refresh); });
    window.addEventListener('online', resume);
    return () => {
      notifications.current?.dispose();
      void listener.then(handle => handle.remove());
      window.removeEventListener('online', resume);
    };
  }, []);
  return <>
    <header>Resonance {relay && <button onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Settings'}</button>}</header>
    {editing && <form onSubmit={e => {
      e.preventDefault();
      try {
        const url = pilotRelay(relayDraft);
        localStorage.setItem('pilot-relay', url); setRelay(url); setEditing(false); setStatus('');
      } catch { setStatus('Enter the secure relay address from your pilot invitation (wss://…).'); }
    }}>
      <h2>{relay ? 'Pilot settings' : 'Join your pilot'}</h2>
      <label>Invitation address<input type="url" required autoCapitalize="none" value={relayDraft} onChange={e => setRelayDraft(e.target.value)} placeholder="Paste the address from your invitation" /></label><button className="primary">{relay ? 'Save' : 'Join'}</button>
    </form>}
    {ready && vault.current && relay && <VolunteerSettings key={relay} endpoint={bridgeOrigin(relay) ?? relay} vault={vault.current} visible={editing} />}
    {editing && notifications.current && <section>
      <h2>Notifications</h2>
      <p>Receive a generic alert when a relay has an update. The push gateway and Apple or Google can see device and timing information. Post text stays on this phone.</p>
      <button disabled={busy} aria-pressed={alerts} onClick={() => run(() => configureAlerts(!alerts, true))}>
        {alerts ? 'Turn off alerts' : 'Allow alerts'}
      </button>
      <p role="status">{alertStatus}</p>
    </section>}
    {editing && recentBridgeInvitation(relay, true) && <button type="button" onClick={async () => {
      const invitation = recentBridgeInvitation(relay, true);
      if (!invitation) { setStatus('Refresh to find a reachable invitation.'); return; }
      try {
        if (navigator.share) await navigator.share({ title: 'Resonance', text: invitation });
        else { await navigator.clipboard.writeText(invitation); setStatus('Invitation copied.'); }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setStatus('Couldn’t share the invitation.');
      }
    }}>Invite someone</button>}
    {editing && <p role="status">{status}</p>}
    {relay && !editing && <>
    <h1>What’s on your mind?</h1>
    <form onSubmit={e => {
      e.preventDefault();
      if (!text.trim() || !ready || !relay || editing || busy) return;
      run(async () => {
        setStatus('Preparing matching on this device…');
        const endpoint = pilotRelay(relay);
        const { fingerprint } = await import('./fingerprint');
        const post = makePost(text.trim(), kind, await fingerprint(text.trim(), kind), endpoint);
        const device = vault.current!;
        device.save(post); device.posts.unshift(post); setText(''); setPosts([...device.posts]);
        await refresh();
      });
    }}>
      <fieldset disabled={busy}><legend>What would you like to do?</legend>
        {(['need', 'offer'] as const).map(type => <button key={type} type="button" aria-pressed={kind === type} onClick={() => setKind(type)}>{type === 'need' ? 'Ask for help' : 'Offer help'}</button>)}
      </fieldset>
      <textarea required maxLength={2000} aria-label="Your post" disabled={busy} placeholder={kind === 'need' ? 'Could someone lend me a bike pump?' : 'What can you help with?'} value={text} onChange={e => setText(e.target.value)} />
      <p>Your words stay on this phone.</p>
      <button className="primary" disabled={!ready || editing || !relay || busy || !text.trim()}>Find matches</button>
    </form>
    <p role="status">{status}</p>
    <section><div className="section-title"><h2>Your posts</h2><button disabled={busy || !ready} onClick={() => run(refresh)}>Refresh</button></div>
    {!posts.length && <p>Your requests and offers will appear here.</p>}
    {posts.map(post => <article key={post.record.publicationId}><h3>{post.text}</h3>
      <p>{post.withdrawn || post.record.expiresAt <= Date.now() ? 'Matching ended' : post.withdrawal ? 'Waiting to stop matching' : !post.published ? 'Saved on this phone' : !post.matches.length ? 'Looking for matches' : 'Possible connections'}</p>
      {!post.withdrawal && post.record.expiresAt > Date.now() &&
        <button disabled={busy} onClick={() => run(async () => {
          await stopMatching(post, vault.current!.save); setPosts([...vault.current!.posts]);
        })}>Stop matching</button>}
      {post.matches.map(m => <div key={m.notice.matchId}>{m.connected ? 'Connected' :
        m.sent && !m.incoming ? 'Connection requested' :
        <button disabled={busy || !!post.withdrawal || post.record.expiresAt <= Date.now()} onClick={() => run(async () => {
          await connect(post, m, vault.current!.save); setPosts([...vault.current!.posts]); setStatus('');
        })}>{m.incoming ? 'Accept connection' : 'Ask to connect'}</button>}</div>)}
    </article>)}</section>
    </>}
  </>;
}
createRoot(document.getElementById('root')!).render(<App />);
