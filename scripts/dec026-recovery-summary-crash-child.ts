/** Disposable real-store crash barrier. Private inputs stay in the temporary fixture directory. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { openRecoveryWitness,readRecoveryBounded } from './dec026-recovery-witness.js';
const input=JSON.parse(readRecoveryBounded(process.argv[2],65536).toString());
const leased=new LeasedIndexStore();leased.load(input.leasedDirectory);
const identity={did:input.identity.did,publicKey:Buffer.from(input.identity.publicKey,'base64'),secretKey:Buffer.from(input.identity.secretKey,'base64')};
const store=new MailboxGenerationStore({directory:input.mailboxDirectory,relayIdentity:identity,currentIndex:(lease,pub)=>pub?leased.currentByPublication(pub):leased.currentByLease(lease),authorizedIndex:lease=>leased.authorizedByLease(lease),indexForGeneration:g=>leased.byGeneration(g),verifyAdmission:()=>false});
const witness=openRecoveryWitness({path:input.witnessPath,journalPath:input.journalPath,store,mode:'open-existing'});
witness.begin('deposit',input.depositBytes);
const result=store.depositPreauthorized(input.depositBytes,input.admission,input.now);assert(result.status==='stored'&&result.receipt);
// Kill before witness completion AND before any summary seal; original append already fsynced.
process.send?.({status:result.status,receipt:result.receipt},()=>process.kill(process.pid,'SIGKILL'));
