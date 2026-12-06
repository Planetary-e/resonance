import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createRelayServer } from '@resonance/relay';
import { createRelayClient } from '@resonance/node';
import { IntegratedEdgeProxy } from '../client-held-integrated-network.js';

it.skipIf(!process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER)('exports complete native disposition on both actual private WSS proxy edges', async () => {
  const root=mkdtempSync(join(tmpdir(),'native-wss-'));
  const proxies: IntegratedEdgeProxy[]=[];
  const relays: ReturnType<typeof createRelayServer>[]=[];
  let client: ReturnType<typeof createRelayClient> | undefined;
  try {
    for (const [index,host] of ['127.0.0.1','::1'].entries()) {
      const reservation=createServer(); reservation.listen(0,host); await once(reservation,'listening');
      const address=reservation.address(); if(!address || typeof address==='string') throw new Error('Missing fixture address');
      await new Promise<void>(resolve=>reservation.close(()=>resolve()));
      const proxy=await IntegratedEdgeProxy.start(index,address.port,host);proxies.push(proxy);
      const relay=createRelayServer({port:address.port,host,persistDir:join(root,String(index)),identityPassphrase:'synthetic native WSS identity',
        privateEntryMix:false,privateReplyMix:false,
        tls:{cert:readFileSync(join(__dirname,'../../../relay/src/__tests__/fixtures/tls/localhost.crt')),key:readFileSync(join(__dirname,'../../../relay/src/__tests__/fixtures/tls/localhost.key'))},
        relayDiscovery:{endpoints:[proxy.endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}},
      });relays.push(relay);await relay.start();
    }
    expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
    client=createRelayClient({relayUrl:proxies[1].endpoint,privateEntryUrls:[proxies[0].endpoint],fallbackUrls:[],privateTraffic:{batchWindowMs:10,jitterMs:0}});
    await client.searchV2({groupId:'public',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64),itemType:'need',k:5,threshold:.9});
    client.disconnect();
    for(const relay of relays)await relay.stop({graceful:false});
    for(const proxy of proxies)await proxy.stop();
    const edges=proxies.map(proxy=>proxy.snapshot().connections);
    expect(edges.flat().length).toBeGreaterThan(0);
    for(const row of edges.flat())expect(row).toMatchObject({complete:true,nativeDisposition:{front:{valid:true},back:{valid:true}}});
    const output=process.env.RESONANCE_EVAL_NATIVE_CONTROL_EXPORT;
    if(output)writeFileSync(output,JSON.stringify({schemaVersion:1,edges,locals:[]}));
  } finally {
    client?.disconnect();
    await Promise.allSettled(relays.map(relay=>relay.stop({graceful:false})));
    await Promise.allSettled(proxies.map(proxy=>proxy.stop()));rmSync(root,{recursive:true,force:true});
  }
},15000);
