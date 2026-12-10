/** Hints never identify an exact request. Bind private original scheduling to the full signed public row instead. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {Identity} from '../packages/core/src/index.js';
import {openLiveCustody} from './dec026-two-origin-live-custody.js';
import type {selectorCodec,SelectorBytes} from './dec026-selector-format.js';
type Codec=ReturnType<typeof selectorCodec>['codec'];
type Obligation={id:string;front:number;full:Buffer;current:()=>boolean;bound?:{tick:number;hash:string};confirmed:boolean};
const sha=(row:Buffer)=>createHash('sha256').update(row).digest('hex');
export function selectorCustody(directory:string,identities:Identity[],original:Codec,bytes:SelectorBytes){
  const waits=new Map<string,Obligation>();
  const stages=new Map<number,{tick:number,payload:Buffer;ids:string[]}>();
  function track(id:string,front:number,full:Buffer,current:()=>boolean){
    assert(full.length===32&&!waits.has(id)&&waits.size<128);waits.set(id,{id,front,full:Buffer.from(full),current,confirmed:false});
  }
  function stage(front:number,tick:number,cells:Buffer[],due:readonly {id:string;slot:number}[]){
    assert(front>=0&&front<5&&cells.length===4&&cells.every(c=>c.length===32)&&!stages.has(front));
    const ids=due.map(({id,slot})=>{
      const w=waits.get(id);assert(w&&w.front===front&&w.current()&&cells[slot]?.equals(w.full),'exact privately scheduled obligation');
      return id;
    });
    const payload=Buffer.concat(cells.map(c=>c.subarray(0,bytes)));
    stages.set(front,{tick,payload:Buffer.from(payload),ids});return payload;
  }
  const codec={...original,encode(front:number,tick:number,payload:Buffer){
    const planned=stages.get(front);
    assert(planned&&planned.tick===tick&&planned.payload.equals(payload),'original current source plan');
    const row=original.encode(front,tick,payload);
    for(const id of planned.ids){const w=waits.get(id)!;assert(w.current());if(!w.bound)w.bound={tick,hash:sha(row)};}
    stages.delete(front);return row;
  }};
  const custody=openLiveCustody(directory,identities,codec);
  function acknowledge(front:number,tick:number,row:Buffer,sig:Buffer,allowGaps=false){
    custody.acknowledged(front,tick,row,sig,allowGaps);
    const hash=sha(row);
    for(const w of waits.values())if(w.front===front&&w.current()&&w.bound?.tick===tick&&w.bound.hash===hash)w.confirmed=true;
  }
  return {...custody,acknowledged:acknowledge,track,stage,confirmed:(id:string)=>waits.get(id)?.confirmed===true};
}
