/** Independent per-leg stream counters and actual both-endpoint close join. Fixture only. */
import assert from 'node:assert/strict';
import { createServer,connect,type Socket,type AddressInfo } from 'node:net';
import { assertClosedStream,type ClosedStream } from './dec026-closed-stream-proxy.js';
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return{promise,resolve};};
export async function openJoinedCloseProxy(){
 let target=0,delayFinMs=0;const rows:Array<{front:Socket;back:Socket;state:ClosedStream;closed:ReturnType<typeof deferred>;openedAt:number;closedAt:number|null;delayMs:number}>=[];
 const server=createServer({allowHalfOpen:true},front=>{assert(target);const back=connect({host:'127.0.0.1',port:target,allowHalfOpen:true});
 const side=()=>({dataBytes:0,endObserved:false,closed:false,closeHadError:false,apiRead:0,apiWritten:0,readableResidue:-1,writableResidue:-1});
 const row={front,back,state:{connections:1,forcedCleanup:false,errors:0,frontend:side(),backend:side()} as ClosedStream,closed:deferred(),openedAt:performance.now(),closedAt:null as number|null,delayMs:delayFinMs};rows.push(row);
 for(const [socket,other,stats,delay]of[[front,back,row.state.frontend,0],[back,front,row.state.backend,row.delayMs]] as const){socket.setNoDelay(true);socket.on('data',b=>{stats.dataBytes+=b.length;});socket.on('end',()=>{stats.endObserved=true;if(delay)setTimeout(()=>other.end(),delay);else other.end();});socket.on('error',()=>{row.state.errors++;other.destroy();});socket.on('close',hadError=>{Object.assign(stats,{closed:true,closeHadError:hadError,apiRead:socket.bytesRead,apiWritten:socket.bytesWritten,readableResidue:socket.readableLength,writableResidue:socket.writableLength});if(row.state.frontend.closed&&row.state.backend.closed){row.closedAt=performance.now();row.closed.resolve();}});socket.pipe(other,{end:false});}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 function unique(matches:typeof rows){assert.equal(matches.length,1,'unique actual tuple-bound proxy lifetime');return matches[0].closed.promise;}
 return {endpoint:`wss://127.0.0.1:${(server.address() as AddressInfo).port}/`,forward:(port:number)=>{target=port;},delayNextFin:(ms:number)=>{assert(Number.isInteger(ms)&&ms>=0&&ms<=1500);delayFinMs=ms;},
 joinServer:(socket:Socket)=>unique(rows.filter(r=>r.back.localPort===socket.remotePort&&r.back.remotePort===socket.localPort&&!r.state.backend.closed)),
 joinClient:(socket:Socket)=>unique(rows.filter(r=>r.front.remotePort===socket.localPort&&r.front.localPort===socket.remotePort&&!r.state.frontend.closed)),
 snapshot:()=>({connections:rows.length,openEndpoints:rows.reduce((n,r)=>n+Number(!r.state.frontend.closed)+Number(!r.state.backend.closed),0)}),
 async audit(){await Promise.all(rows.map(r=>r.closed.promise));return rows.map(r=>{let naturalClosePass=true;try{assertClosedStream(r.state);}catch{naturalClosePass=false;}return{bytes:r.state.frontend.dataBytes+r.state.backend.dataBytes,state:structuredClone(r.state),naturalClosePass,durationMs:r.closedAt!-r.openedAt,delayedFinMs:r.delayMs};});},
 async close(){for(const r of rows)for(const s of[r.front,r.back])if(!s.destroyed){r.state.forcedCleanup=true;s.destroy();}await new Promise<void>(r=>server.close(()=>r()));},};
}
