/** Fixture-only deterministic extended class. Never selected by compression ratio. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { packStaticMetadata, unpackStaticMetadata, type Phase, SLOTS } from './dec026-static-metadata-codec.js';
export const CUTOFFS:Record<Phase,number>={'peer-request':512,'entry-response':8192,
 'indirect-request':768,'destination-response':2048,'indirect-response':2560};
const MAX=65536, HEADER=41, MAGIC=Buffer.from('RSE1');
const phases=Object.keys(SLOTS) as Phase[];
export const extendedMeasurements:Array<{phase:Phase;originalBytes:number;wireBytes:number;extended:boolean}>=[];
export function wireLength(originalBytes:number,phase:Phase):number {
 assert(Number.isSafeInteger(originalBytes)&&originalBytes>=0&&originalBytes<=MAX);
 return originalBytes<=CUTOFFS[phase]?SLOTS[phase]:256*Math.ceil((HEADER+originalBytes)/256);
}
export function packExtendedMetadata(raw:string,phase:Phase):Buffer {
 const bytes=Buffer.from(raw),size=wireLength(bytes.length,phase);
 extendedMeasurements.push({phase,originalBytes:bytes.length,wireBytes:size,extended:bytes.length>CUTOFFS[phase]});
 if(bytes.length<=CUTOFFS[phase])return packStaticMetadata(raw,phase);
 const out=Buffer.alloc(size);MAGIC.copy(out);out[4]=phases.indexOf(phase);out.writeUInt32BE(bytes.length,5);
 createHash('sha256').update(bytes).digest().copy(out,9);bytes.copy(out,HEADER);return out;
}
export function unpackExtendedMetadata(input:Buffer,phase:Phase):string {
 if(input.subarray(0,4).toString()==='RSM1'){
  const raw=unpackStaticMetadata(input,phase);assert(Buffer.byteLength(raw)<=CUTOFFS[phase],'small class cannot carry large original');return raw;
 }
 assert(input.length>=HEADER&&input.subarray(0,4).equals(MAGIC));assert.equal(input[4],phases.indexOf(phase));
 const size=input.readUInt32BE(5);assert(size>CUTOFFS[phase]);assert.equal(input.length,wireLength(size,phase));
 const bytes=input.subarray(HEADER,HEADER+size);assert(input.subarray(HEADER+size).every(x=>x===0));
 assert(createHash('sha256').update(bytes).digest().equals(input.subarray(9,41)));
 const raw=bytes.toString();assert(Buffer.from(raw).equals(bytes));return raw;
}
export function extendedCodecNegatives(raw:string,phase:Phase):void {
 const wire=packExtendedMetadata(raw,phase);assert.equal(unpackExtendedMetadata(wire,phase),raw);
 assert(wire.subarray(0,4).equals(MAGIC));
 const modified=Buffer.from(wire);modified[9]^=1;assert.throws(()=>unpackExtendedMetadata(modified,phase));
 assert.throws(()=>unpackExtendedMetadata(wire.subarray(1),phase));
 assert.throws(()=>unpackExtendedMetadata(wire,'peer-request'));
 assert.throws(()=>wireLength(MAX+1,phase));
 const wrongSize=Buffer.from(wire);wrongSize.writeUInt32BE(CUTOFFS[phase],5);assert.throws(()=>unpackExtendedMetadata(wrongSize,phase));
 if(wire.length>HEADER+Buffer.byteLength(raw)){const padding=Buffer.from(wire);padding[padding.length-1]=1;assert.throws(()=>unpackExtendedMetadata(padding,phase));}
}
