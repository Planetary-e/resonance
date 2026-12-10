/** Fixture-only bounded cache of complete authenticated public feed batches. */
import assert from 'node:assert/strict';
export interface OriginDecoder {recordSize:number;decode(front:number,sequence:number,record:Buffer):Buffer}
export class FixturePublicReplayLog {
 private rows:{sequence:number,bytes:Buffer}[]=[];
 constructor(private readonly codec:OriginDecoder,readonly capacity=120){assert(Number.isSafeInteger(capacity)&&capacity>0);}
 append(sequence:number,bytes:Buffer){
  assert(Number.isSafeInteger(sequence)&&sequence>0);
  assert(!this.rows.length||sequence===this.rows.at(-1)!.sequence+1,'noncontiguous public batch');
  assert.equal(bytes.length,5*this.codec.recordSize,'five complete signed origin records required');
  for(let f=0;f<5;f++)this.codec.decode(f,sequence,bytes.subarray(f*this.codec.recordSize,(f+1)*this.codec.recordSize));
  this.rows.push({sequence,bytes:Buffer.from(bytes)});if(this.rows.length>this.capacity)this.rows.shift();
 }
 bounds(){assert(this.rows.length);return{first:this.rows[0].sequence,last:this.rows.at(-1)!.sequence,count:this.rows.length};}
 read(after:number,through:number){const b=this.bounds();
  assert(Number.isSafeInteger(after)&&Number.isSafeInteger(through)&&after>=b.first-1&&after<=through&&through<=b.last,'cursor outside retained interval');
  return this.rows.filter(r=>r.sequence>after&&r.sequence<=through).map(r=>Buffer.from(r.bytes));
 }
 snapshot(){return Buffer.concat(this.rows.map(r=>r.bytes));}
 static reopen(codec:OriginDecoder,bytes:Buffer,capacity=120){
  const size=5*codec.recordSize;assert(bytes.length>0&&bytes.length%size===0&&bytes.length/size<=capacity);
  const log=new FixturePublicReplayLog(codec,capacity);
  for(let offset=0;offset<bytes.length;offset+=size){const row=bytes.subarray(offset,offset+size);log.append(row.readUInt32BE(8),row);}
  return log;
 }
}
