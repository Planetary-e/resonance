import { sign } from 'node:crypto';
import { connect } from 'node:http2';
import type { PushAddress } from '@resonance/core';

interface Apple { teamId: string; keyId: string; privateKey: string; sandbox: boolean }
interface Google { project_id: string; client_email: string; private_key: string }
export interface Providers { apns?: Apple; fcm?: Google }

const notification = { title: 'Resonance', body: 'Open the app to check for updates.' };
export const applePayload = JSON.stringify({aps: {alert: notification}});
export function googlePayload(token: string) {
  return JSON.stringify({message: {token, notification, android: {ttl: '0s', notification: {tag: 'updates'}}}});
}

function jwt(header: object, claims: object, key: string) {
  const input = [header, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  return input + '.' + sign('sha256', Buffer.from(input), {key, dsaEncoding: 'ieee-p1363'}).toString('base64url');
}

function apple(config: Apple) {
  let issued = 0;
  let authorization = '';
  return (token: string) => new Promise<void>((resolve, reject) => {
    const now = Math.floor(Date.now() / 1000);
    if (!authorization || now - issued >= 3000) {
      authorization = 'bearer ' + jwt({alg:'ES256', kid:config.keyId}, {iss:config.teamId, iat:now}, config.privateKey);
      issued = now;
    }
    const session = connect(config.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
    const timer = setTimeout(fail, 5000);
    function fail() { clearTimeout(timer); session.destroy(); reject(new Error('APNs unavailable')); }
    session.on('error', fail);
    const request = session.request({
      ':method': 'POST', ':path': '/3/device/' + token, authorization,
      'apns-topic': 'earth.planetary.resonance.pilot', 'apns-push-type': 'alert',
      'apns-expiration': '0', 'apns-collapse-id': 'updates',
    });
    request.on('error', fail);
    request.on('response', headers => {
      if (headers[':status'] !== 200) return fail();
      clearTimeout(timer);
      session.destroy();
      resolve();
    });
    request.end(applePayload);
  });
}

function google(config: Google) {
  const aud = 'https://oauth2.googleapis.com/token';
  let expires = 0;
  let bearer = '';
  return async (token: string) => {
    const signal = AbortSignal.timeout(5000);
    const iat = Math.floor(Date.now() / 1000);
    if (!bearer || iat >= expires) {
      const assertion = jwt({alg:'RS256', typ:'JWT'}, {
        iss:config.client_email, scope:'https://www.googleapis.com/auth/firebase.messaging', aud, iat, exp:iat + 3600,
      }, config.private_key);
      const response = await fetch(aud, {method:'POST', redirect:'error', signal,
        body: new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion})});
      if (!response.ok) throw new Error('FCM authorization failed');
      const result = await response.json() as {access_token: string; expires_in: number};
      bearer = result.access_token;
      expires = iat + result.expires_in - 60;
    }
    const url = 'https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(config.project_id) + '/messages:send';
    const response = await fetch(url, {method:'POST', redirect:'error', signal, body:googlePayload(token),
      headers: {authorization:'Bearer ' + bearer, 'content-type':'application/json'}});
    await response.body?.cancel();
    if (!response.ok) throw new Error('FCM unavailable');
  };
}

export function providers(config: Providers) {
  const send = {apns: config.apns && apple(config.apns), fcm: config.fcm && google(config.fcm)};
  return async ({provider, token}: PushAddress) => {
    const dispatch = send[provider];
    if (!dispatch) throw new Error('Push provider disabled');
    await dispatch(token);
  };
}
