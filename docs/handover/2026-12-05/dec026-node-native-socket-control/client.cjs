// Actual net.Socket/libuv write; only socket observation uses its experimental fd.
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const mode = process.argv[2];
const commands = createInterface({ input: process.stdin });
let commandResolve;
const receivedCommands=[];
commands.on('line', line => {
  if (commandResolve) {const resolve=commandResolve;commandResolve=undefined;resolve(line);}
  else receivedCommands.push(line);
});
function command() {return receivedCommands.length ? Promise.resolve(receivedCommands.shift()) : new Promise(resolve => commandResolve=resolve);}
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const timeout = setTimeout(()=>{console.error('bounded Node fixture timeout');process.exit(1);},5000);
(async()=>{
  const socket = net.createConnection({host:'127.0.0.1',port:49189});
  const errors=[]; socket.on('error', error=>errors.push(error.code));
  let callbackState='pending'; let closed=false;
  const closedPromise = new Promise(resolve=>socket.once('close',()=>{closed=true;resolve();}));
  await once(socket,'connect'); socket.setNoDelay(true);
  function native(configure=false) {
    assert(!closed && Number.isInteger(socket._handle?.fd));
    const child=spawnSync('/tmp/socket-observer',configure?['configure']:[],{stdio:['ignore','pipe','pipe',socket._handle.fd],encoding:'utf8',timeout:1000});
    assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout);
  }
  function record(phase,extra={}) {console.log(JSON.stringify({mode,phase,port:socket.localPort,bytesWritten:socket.bytesWritten,writableLength:socket.writableLength,callbackState,...extra}));}
  const initial=native(true);record('initial',{native:initial,node:process.version});
  const size=1048576;
  const writeReturned=socket.write(Buffer.alloc(size,120),error=>{callbackState=error?'error':'completed';});
  await delay(80);
  record('pending',{requested:size,writeReturned,native:native()});
  const next=await command();
  assert.equal(next,mode);
  if(mode==='drain') {
    await delay(60);record('drained',{native:native()});socket.end();
  }
  await closedPromise;
  record('closed',{errors});
  commands.close();clearTimeout(timeout);
})().catch(error=>{console.error(error);process.exit(1);});
