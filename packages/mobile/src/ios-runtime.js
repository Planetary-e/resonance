// JavaScriptCore has ECMAScript built-ins. These host operations supply the
// small browser surface used by the shared, signed volunteer protocol.
globalThis.performance = {now: () => nativeUptime()};
globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.crypto = {getRandomValues(array) { const bytes = nativeRandom(array.length);
  if (bytes.length !== array.length) throw new Error('Secure randomness unavailable');
  array.set(bytes);
  return array; }};
globalThis.btoa = text => nativeBase64(Array.from(text, c => c.charCodeAt(0)));
globalThis.atob = text => {
  const values = nativeBytes(text);
  if (!values) throw new Error('Invalid base64');
  return values.map(n => String.fromCharCode(n)).join('');
};
globalThis.TextEncoder = class {
  encode(text) { return Uint8Array.from(unescape(encodeURIComponent(text)), c => c.charCodeAt(0)); }
};
globalThis.URL = class {
  constructor(input) {
    const parts = nativeURL(input);
    if (!parts) throw new TypeError('Invalid URL');
    Object.assign(this, parts);
  }
  toString() { return this.href; }
};
globalThis.localStorage = {
  getItem(key) { return nativeRead(key) ?? null; },
  setItem(key, value) { if (!nativeWrite(key, value)) throw new Error('Persistence failed'); },
};
globalThis.setTimeout = (fn, delay) => nativeTimer(fn, delay);
globalThis.clearTimeout = id => nativeCancelTimer(id);
globalThis.WebSocket = class {
  static OPEN = 1;
  readyState = 0;
  constructor(endpoint) {
    nativeConnect(endpoint, (type, data, code) => {
      if (type === 'open') { this.readyState = 1; this.onopen?.(); }
      if (type === 'message') this.onmessage?.({data});
      if (type === 'close') { this.readyState = 3; this.onclose?.({code, reason:data}); }
    });
  }
  send(text) { nativeSend(text); }
  close(code = 1000, reason = '') { this.readyState = 2; nativeClose(code, reason); }
};
