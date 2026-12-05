import { expect,it,vi } from 'vitest';
import { refreshClientHeldDestinations } from '../session.js';
type S=Parameters<typeof refreshClientHeldDestinations>[0];
function fixture(resolve:(url:string,signal:AbortSignal)=>Promise<string>){
 const urls=Array.from({length:5},(_,i)=>`wss://127.0.0.1:${4100+i}/`);
 let saved=urls.slice(0,4).map((relayUrl,i)=>({relayUrl,relayId:'old-'+i}));
 const persist=vi.fn((next:typeof saved)=>{saved=next;});
 const discover=vi.fn(resolve),controller=new AbortController();
 const s={privatePublicationRoute:{relayUrl:urls[0],fallbackUrls:urls.slice(1)},relayClient:{discoverPrivateDestinationId:discover},clientHeldState:{destinations:()=>saved,setDestinations:persist},
  clientHeldMaintenance:{controller},clientHeldDiscovery:{refreshRequired:false,failures:0,nextAttemptAt:0}} as unknown as S;
 return {s,urls,persist,discover,controller};
}

it('lets a live follower retry only the missing route after initiating caller cancellation',async()=>{
 let first=true,release!:()=>void;const held=new Promise<void>(r=>{release=r;});
 const f=fixture(async()=>{if(first){first=false;await held;}return 'fresh';});
 const controller=new AbortController();
 const leading=refreshClientHeldDestinations(f.s,[],controller.signal);
 const rejection=expect(leading).rejects.toThrow();
 const follower=refreshClientHeldDestinations(f.s,[]);
 controller.abort();release();await rejection;
 expect(await follower).toHaveLength(5);expect(f.discover.mock.calls.map(x=>x[0])).toEqual([f.urls[4],f.urls[4]]);expect(f.persist).toHaveBeenCalledTimes(1);
});

it('full force retains only independently refreshed identities, backs off, then repairs missing routes',async()=>{
 let recovered=false;
 const f=fixture(async url=>{if(!recovered&&Number(new URL(url).port)>=4103)throw new Error('offline');return 'fresh-'+url;});
 expect(await refreshClientHeldDestinations(f.s,[],undefined,true)).toHaveLength(3);
 expect(f.s.clientHeldState.destinations().every(x=>x.relayId.startsWith('fresh-'))).toBe(true);
 expect(f.s.clientHeldDiscovery.failures).toBe(1);expect(f.s.clientHeldDiscovery.nextAttemptAt).toBeGreaterThan(Date.now());
 expect(await refreshClientHeldDestinations(f.s,[],undefined,true)).toHaveLength(3);expect(f.discover).toHaveBeenCalledTimes(5);
 recovered=true;f.s.clientHeldDiscovery.nextAttemptAt=0;
 expect(await refreshClientHeldDestinations(f.s,[])).toHaveLength(5);expect(f.discover.mock.calls.slice(5).map(x=>x[0])).toEqual(f.urls.slice(3));
});

it('preserves fresh identity evidence raised while an incremental flight is pending',async()=>{
 let release!:()=>void;const held=new Promise<void>(r=>{release=r;});
 const f=fixture(async()=>{await held;return 'fresh';});
 const flight=refreshClientHeldDestinations(f.s,[]);
 f.s.clientHeldDiscovery={...f.s.clientHeldDiscovery,refreshRequired:true};release();
 expect(await flight).toHaveLength(5);expect(f.s.clientHeldDiscovery.refreshRequired).toBe(true);
 await refreshClientHeldDestinations(f.s,[]);expect(f.discover).toHaveBeenCalledTimes(6);
});

it('session cancellation prevents partial persistence and leaves discovery counters unchanged',async()=>{
 let release!:()=>void;const held=new Promise<void>(r=>{release=r;});
 const f=fixture(async()=>{await held;return 'fresh';});
 const flight=refreshClientHeldDestinations(f.s,[],undefined,true);const rejected=expect(flight).rejects.toThrow();
 f.controller.abort();release();await rejected;
 expect(f.persist).not.toHaveBeenCalled();expect(f.s.clientHeldState.destinations()).toHaveLength(4);expect(f.s.clientHeldDiscovery.failures).toBe(0);
});
