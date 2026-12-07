/** Local-only client matcher. The foreign owner's ticket and key are never inputs. */
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {generateIdentity} from '../packages/core/src/index.js';
import {buildSummaryLookup,decodeSummaryPage,matchSummaryRange,type SummaryScope,type SummaryHit} from './dec026-recovery-summary.js';
export type PublicOrigin={front:number; signer:string; epoch:string; page:Buffer};
export function twoOriginPopulation(origins:PublicOrigin[],originMs:number,now:number,local:{key?:Buffer;token:Buffer}){
  assert.deepEqual(origins.map(o=>o.front),[3,4]);
  const placeholders=Array.from({length:3},()=>generateIdentity().did),signers=[...placeholders,...origins.map(o=>o.signer)];
  const checkpoints=signers.map((_,f)=>({sequence:0,digest:Buffer.alloc(32),epoch:f<3?Buffer.alloc(16):Buffer.from(origins[f-3].epoch,'hex')}));
  const known=origins[0],foreign=origins[1],required=[0,0],recovered=[0,0];
  const owners=[];let derivations=0,peakLocalEntries=0;
  for(let owner=0;owner<8;owner++){
    const scopes:SummaryScope<string>[]=[],fallback=Array.from({length:5},()=>[] as {id:string;scope:string;direction:'inbox'}[]);
    const idOf=(front:number,n:number)=>'owner-'+owner+'-front-'+front+'-scope-'+n;
    for(const o of origins)for(let n=0;n<18;n++){
      const id=idOf(o.front,n),isActual=owner===0&&o.front===3&&n===0;
      fallback[o.front].push({id,scope:id,direction:'inbox'});
      if(isActual&&!local.key)continue;
      scopes.push({id,scope:id,front:o.front,frontSigner:o.signer,direction:'inbox',active:()=>true,key:isActual?local.key!:randomBytes(32)});
    }
    const derived=buildSummaryLookup(scopes);
    const lookup=(front:number,token:Buffer,sequence:number):SummaryHit<string>|undefined=>{
      const hit=derived(front,token,sequence);
      if(!local.key&&owner===0&&front===3&&sequence===1&&token.equals(local.token)){
        assert(!hit);return {id:idOf(3,0),scope:idOf(3,0),direction:'inbox',ordinal:1,eligible:true,current:()=>true};
      }
      return hit;
    };
    function run(includeForeign:boolean){
      return matchSummaryRange({pages:[null,null,null,[known.page],includeForeign?[foreign.page]:null],
        expected:{signers,checkpoints,afterSequence:0,throughSequence:1,originMs,nowMs:now},lookup,fallbackScopes:fallback}).origins;
    }
    const offline=run(false),online=run(true);
    assert(offline[3].kind==='summary'&&offline[4].kind==='scoped-recovery'&&online[3].kind==='summary'&&online[4].kind==='summary');
    assert.equal(offline[3].required.length,owner===0?1:0);assert.equal(offline[4].required.length,18);
    assert.equal(online[4].required.length,0);
    if(owner===0)assert.equal(offline[3].required[0].id,idOf(3,0));
    for(const f of [3,4]){required[f-3]+=offline[f].required.length;recovered[f-3]+=online[f].required.length;}
    const stats=derived.stats();derivations+=stats.derivations;peakLocalEntries=Math.max(peakLocalEntries,stats.peakEntries);
    owners.push({owner,localScopesPerOrigin:18,coveredOwnedMatches:offline[3].required.length,unknownFrontScopes:offline[4].required.length,
      ownedMatchesAtRecoveredForeignOrigin:online[4].required.length});
  }
  assert.deepEqual(required,[1,144]);assert.deepEqual(recovered,[1,0]);
  return {owners,offeredLocalScopesPerOrigin:144,realPrepaidKeysPresented:local.key?1:0,realPrederivedOwnedTokensPresented:1,
    syntheticUnissuedDistractorKeys:287,foreignOwnerKeyOrTokenPresented:false,perOriginRequiredWhileDown:required,perOriginMatchesAfterOriginalSourceRecovery:recovered,
    localHmacDerivations:derivations,largestSingleClientDerivedTableEntries:peakLocalEntries,protectedCallsFromMatching:0,
    throughCutoff:decodeSummaryPage(known.page,known.signer).to,
    limits:['Eight isolated local views of 18 scopes per origin. 287 unrelated scope keys are synthetic unissued distractors. No 144 simultaneous paid registrations, 144 new owners or issuer spends were exercised.',
      'The original fixture uses two independent lease signing keys and per-origin wallets but one owner process. The returning matcher receives only the covered publication credential; the other real deposit and its owner proof persist independently.']};
}
