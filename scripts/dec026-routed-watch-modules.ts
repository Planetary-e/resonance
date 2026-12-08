/** Evaluation-only extension to two pinned stock modules. Both scratch copies are removed after import. */
import assert from 'node:assert/strict';
import { createHash, createPublicKey, KeyObject } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Identity, Message } from '../packages/core/src/index.js';
import type { RelayConfig, RelayServer } from '../packages/relay/src/server.js';
import type { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import type { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import type { RelayClientConfig } from '../packages/node/src/relay-client.js';

export type RouteChallenge = {
  privateRequestId:string; responseKey:string; transportExpiresAt:number; relayId:string;
};
export type DestinationRoute = {
  accepts(bytes:Buffer):boolean;
  handle(bytes:Buffer, context:RouteChallenge & {signal:AbortSignal;commitPublication?:(raw:string)=>Promise<string>}):Promise<string>;
  afterAck?(raw:string):void;
  afterStockDeposit?(raw:string):void;
};
type EndpointOptions = {identity:Identity; openMailbox:()=>MailboxGenerationStore; refreshCommittedReadView:(mailboxId:string,raw:string,now:number)=>void; leased:LeasedIndexStore};
type CreateServer = (cfg:Partial<RelayConfig> & {fixtureRoute?:(options:EndpointOptions)=>DestinationRoute})=>RelayServer;

function edit(raw:string, original:string, replacement:string) {
  assert.equal(raw.split(original).length,2,'one exact fixture seam: '+original.slice(0,75));
  return raw.replace(original,()=>replacement);
}
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
async function variant(path:string, expected:string, adapt:(raw:string)=>string) {
  const full=resolve(path), original=readFileSync(full,'utf8');
  assert.equal(sha(original),expected,'exact original module');
  const source=adapt(original).replace(/(from\s+|import\s*\()(['"])([^'"]+)\2/g,(all,prefix,quote,spec:string)=>{
    if(spec.startsWith('node:')||spec.startsWith('file:'))return all;
    if(!spec.startsWith('.'))return prefix+quote+import.meta.resolve(spec)+quote;
    let absolute=resolve(dirname(full),spec);
    if(!existsSync(absolute)&&absolute.endsWith('.js'))absolute=absolute.slice(0,-3)+'.ts';
    assert(existsSync(absolute),absolute);return prefix+quote+pathToFileURL(absolute).href+quote;
  });
  const dir=mkdtempSync(join(tmpdir(),'resonance-routed-watch-'));
  try{
    writeFileSync(join(dir,'package.json'),'{"type":"module"}');
    const file=join(dir,'fixture.ts');writeFileSync(file,source);
    return {module:await import(pathToFileURL(file).href),originalHash:expected,adaptedHash:sha(source)};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
// Use only the client's own HPKE key to derive the public context bound into the signed response.
function publicResponseKey(key:CryptoKey) {
  const jwk=createPublicKey(KeyObject.from(key)).export({format:'jwk'});
  assert(jwk.crv==='P-256'&&jwk.x&&jwk.y&&!jwk.d);
  return Buffer.concat([Buffer.of(4),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]).toString('base64');
}
export async function loadRoutedWatchModules(publicationWriteWatch=false) {
  const server=await variant('packages/relay/src/server.ts','0ae8423002f1e4d5c40df7ca20ba24b72ceb580f806833d38a1a0825167f40f6',raw=>{
    let s=edit(raw,'  const generationMailbox = new MailboxGenerationStore({','  const reopenFixtureMailbox = () => new MailboxGenerationStore({');
    s=edit(s,'  const handoffAdmissions = new Set<Promise<boolean>>();',`  let generationMailbox = reopenFixtureMailbox();
  const refreshCommittedReadView=(mailboxId:string,raw:string,now:number)=>{
    const view=reopenFixtureMailbox();
    if(!view.fetch(mailboxId,now).includes(raw))throw new Error('original paid deposit unavailable in reopened read view');
    generationMailbox=view;
  };
  const fixtureRoute = cfg.fixtureRoute?.({identity:relayIdentity,openMailbox:reopenFixtureMailbox,refreshCommittedReadView,leased:leasedIndexes});
  const handoffAdmissions = new Set<Promise<boolean>>();`);
    s=edit(s,'            let operation: unknown;',`            if (fixtureRoute?.accepts(payload)) {
              if (cfg.acceptNewWork?.(payload.byteLength) === false) throw new Error('fixture owner limited');
              privateReply = {responseKey:opened.responseKey,requestId:frame.destination.requestId};
              const controller = new AbortController();
              const lost = () => controller.abort();
              ws.once('close',lost);
              try {
                const reply=await fixtureRoute.handle(payload,{
                  privateRequestId:frame.destination.requestId,responseKey:opened.responseKey,
                  transportExpiresAt:frame.destination.expiresAt,relayId:relayIdentity.did,signal:controller.signal});
                if (stopping || controller.signal.aborted || ws.readyState !== WebSocket.OPEN) throw new Error('closed fixture destination');
                sendClientResponse(reply,'client_held_complete');
              } finally {
                generationMailbox = reopenFixtureMailbox();
                ws.removeListener('close',lost);
              }
              return;
            }
            let operation: unknown;`);
    s=edit(s,"          result = generationMailbox.depositPreauthorized(frame.depositBytes, frame.admission!, now);",
      "          result = generationMailbox.depositPreauthorized(frame.depositBytes, frame.admission!, now);\n          if (result.status==='stored') fixtureRoute?.afterStockDeposit?.(frame.depositBytes);");
    s=edit(s,'        const result = generationMailbox.acknowledge(frame.ackBytes, now);',`        const result = generationMailbox.acknowledge(frame.ackBytes, now);
        if(result.status==='acknowledged'||result.status==='duplicate') fixtureRoute?.afterAck?.(frame.ackBytes);`);
    if(!publicationWriteWatch)return s;
    s=edit(s,'    function sendClientResponse(raw: string, closeReason: string): void {',`    let capturePublication:((raw:string)=>void)|undefined;
    function sendClientResponse(raw: string, closeReason: string): void {
      if(capturePublication){capturePublication(raw);return;}`);
    s=edit(s,'              try {\n                const reply=await fixtureRoute.handle(payload,{',`              let writeAttempted=false;
              const commitPublication=async(raw:string)=>{
                if(writeAttempted||capturePublication||controller.signal.aborted||stopping||Date.now()>=frame.destination.expiresAt)throw Error('expired or repeated publication write');
                const parsed=parseClientHeldFrameV1(raw);
                if(parsed.type!==LEASED_INDEX_OPERATION_FRAME_TYPE||!parsed.admission||parseLeasedIndexOperationV1(parsed.operationBytes).kind!=='leased-discovery-index')throw Error('expected funded publication write');
                writeAttempted=true;
                let original:string|undefined;
                capturePublication=raw=>{if(original!==undefined)throw Error('two write replies');original=raw;};
                try{await handleRawMessage(Buffer.from(raw,'utf8'),false,true);}finally{capturePublication=undefined;}
                if(original===undefined||controller.signal.aborted||stopping||Date.now()>=frame.destination.expiresAt)throw Error('no current write reply');
                return original;
              };
              try {
                const reply=await fixtureRoute.handle(payload,{commitPublication,`);
    return edit(s,"                sendClientResponse(reply,'client_held_complete');","                sendClientResponse(reply,writeAttempted?'operation_complete':'client_held_complete');");
  });
  const client=await variant('packages/node/src/private-relay-client.ts','5114bd999f27a866d340586ec485fa9a240473f6af1a2e3b607bbd0b9f2da759',raw=>{
    let s=edit(raw,"    const plaintext = decodeUTF8(typeof prepared === 'string' ? prepared : prepared.raw);",
      "    const plaintext = config.fixtureWire ? config.fixtureWire.bytes : decodeUTF8(typeof prepared === 'string' ? prepared : prepared.raw);");
    s=edit(s,"raw: encodeUTF8(plaintext), direction: 'client_to_relay'","raw: config.fixtureWire ? plaintext : encodeUTF8(plaintext), direction: 'client_to_relay'");
    s=edit(s,'diagnosticOperationKind(encodeUTF8(plaintext))',"diagnosticOperationKind(config.fixtureWire ? '{}' : encodeUTF8(plaintext))");
    s=edit(s,"          const message = parseMessage(encodeUTF8(plaintext));",`          const message = parseMessage(encodeUTF8(plaintext));
          if(config.fixtureWire){
            config.fixtureWire.context={privateRequestId:exchange.request.requestId,responseKey:config.fixtureWire.publicResponseKey(exchange.responsePrivateKey),
              transportExpiresAt:exchange.request.expiresAt,relayId:destination.candidate.descriptor.relayId};
          }`);
    return edit(s,'  return {\n    async discoverPrivateDestinationId(endpoint, signal) {',`  return {
    fixtureRpc(signal,valid) {
      return runOperation(async operation => {
        const reply=await firstReply(operation,()=>'{}',valid);
        operation.check();valid();return validated(reply,()=>{config.fixtureWire.verify(reply,config.fixtureWire.context);return reply;});
      },{signal});
    },
    async discoverPrivateDestinationId(endpoint, signal) {`);
  });
  return {createRelayServer:server.module.createRelayServer as CreateServer,
    async send(config:RelayClientConfig, bytes:Buffer, verify:(reply:Message,context:RouteChallenge)=>void, valid:()=>void, signal:AbortSignal) {
      const fixtureWire={bytes,verify,publicResponseKey};
      const peer=client.module.createPrivateRelayClient({...config,fixtureWire});
      try{return await peer.fixtureRpc(signal,valid) as Message;}finally{peer.disconnect();}
    },
    provenance:{serverOriginal:server.originalHash,serverAdapted:server.adaptedHash,clientOriginal:client.originalHash,clientAdapted:client.adaptedHash}};
}
