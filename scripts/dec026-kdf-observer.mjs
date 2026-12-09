/** Diagnostic-only native KDF intervals; no password, salt or derived bytes exported. */
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
const original = crypto.argon2;
let sequence = 0;
if (typeof original === 'function') {
  crypto.argon2 = function (algorithm, parameters, callback) {
    if (typeof callback !== 'function') return Reflect.apply(original, this, arguments);
    const id = ++sequence;
    const send = kind => {
      try { if (process.connected) process.send?.({ event: 'kdf-interval', id, kind, atMicros: Number(process.hrtime.bigint() / 1000n) }, () => {}); } catch {}
    };
    send('start');
    let ended = false;
    const end = () => { if (!ended) { ended = true; send('end'); } };
    try {
      return Reflect.apply(original, this, [algorithm, parameters, function (...args) {
        end(); return Reflect.apply(callback, this, args);
      }]);
    } catch (error) { end(); throw error; }
  };
  syncBuiltinESMExports();
}
