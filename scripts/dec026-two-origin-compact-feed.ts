/** A stream can omit the deterministic header after its first authenticated record. */
import assert from 'node:assert/strict';
type Decode = (front:number, sequence:number, full:Buffer)=>Buffer;

export function compactFeedReader(front:number, priorSequence:number, recordBytes:number, decode:Decode) {
  let next=priorSequence+1;
  let anchor:Buffer|undefined;
  return (wire:Buffer) => {
    let full:Buffer;
    if(!anchor) {
      assert.equal(wire.length,recordBytes,'fresh connection requires full anchor');
      full=wire;
    } else {
      assert.equal(wire.length,recordBytes-16,'unexpected live frame length');
      const header=Buffer.from(anchor);
      header.writeUInt32BE(next,8);
      full=Buffer.concat([header,wire]);
    }
    decode(front,next,full);
    // Set state only after the pinned origin, epoch, sequence and signature passed.
    if(!anchor)anchor=Buffer.from(full.subarray(0,16));
    next++;
    return full;
  };
}

export function compactFeedControls(codec:{encode:(f:number,s:number,p:Buffer)=>Buffer;decode:Decode;recordSize:number}) {
  const full=(f:number,s:number)=>codec.encode(f,s,Buffer.alloc(128,0x6a));
  const read=compactFeedReader(0,30,codec.recordSize,codec.decode);
  const a=full(0,31),b=full(0,32);
  assert.throws(()=>read(a.subarray(16)));
  const alteredEpoch=Buffer.from(a);alteredEpoch[0]^=1;assert.throws(()=>read(alteredEpoch));
  assert(read(a).equals(a));
  for(const wrong of [a,full(0,33),full(1,32)])assert.throws(()=>read(wrong.subarray(16)));
  const altered=Buffer.from(b);altered[55]^=1;assert.throws(()=>read(altered.subarray(16)));
  assert(read(b.subarray(16)).equals(b));
  const reconnect=compactFeedReader(0,32,codec.recordSize,codec.decode);
  assert.throws(()=>reconnect(b));
  assert.throws(()=>reconnect(full(0,33).subarray(16)));
  assert(reconnect(full(0,33)).equals(full(0,33)));
  return {freshFullAnchorRequired:true,wrongEpochRefused:true,duplicateSkippedWrongFrontAndTamperRefused:true,
    validNextFrameByteExact:true,reconnectRequiresOriginalNextAnchor:true};
}
