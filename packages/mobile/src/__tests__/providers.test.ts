import { generateKeyPairSync, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { providers, applePayload, googlePayload } from '../../gateway/providers';

const connect = vi.hoisted(() => vi.fn());
vi.mock('node:http2', () => ({ connect }));
afterEach(() => vi.unstubAllGlobals());

it('authorizes APNs with an ES256 token and the pilot bundle topic', async () => {
  const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
  const request = Object.assign(new EventEmitter(), {end:vi.fn()});
  request.end.mockImplementation(() => request.emit('response', {':status':200}));
  const session = Object.assign(new EventEmitter(), {request:vi.fn((_headers: {authorization:string}) => request), destroy:vi.fn()});
  connect.mockReturnValue(session);
  const send = providers({apns:{teamId:'TEAM', keyId:'KEY', sandbox:true,
    privateKey: privateKey.export({format:'pem', type:'pkcs8'}).toString()}});
  const token = 'ab'.repeat(32);
  await send({provider:'apns', token});
  expect(connect).toHaveBeenCalledWith('https://api.sandbox.push.apple.com');
  expect(session.request).toHaveBeenCalledWith(expect.objectContaining({
    ':path':'/3/device/' + token, 'apns-push-type':'alert', 'apns-topic':'earth.planetary.resonance.pilot',
  }));
  const [headers] = session.request.mock.calls[0];
  const [head, body, signature] = headers.authorization.slice(7).split('.');
  expect(verify('sha256', Buffer.from(head + '.' + body),
    {key:publicKey, dsaEncoding:'ieee-p1363'}, Buffer.from(signature, 'base64url'))).toBe(true);
  expect(request.end).toHaveBeenCalledWith(applePayload);
});

it('authorizes FCM HTTP v1 and reuses the short-lived access token', async () => {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength:2048});
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({access_token:'access', expires_in:3600}))
    .mockResolvedValue(new Response(null, {status:200}));
  vi.stubGlobal('fetch', fetch);
  const send = providers({fcm:{project_id:'test', client_email:'test@example.test',
    private_key: privateKey.export({format:'pem', type:'pkcs8'}).toString()}});
  const token = 'test:token';
  await send({provider:'fcm', token});
  await send({provider:'fcm', token});
  expect(fetch).toHaveBeenCalledTimes(3);
  const [head, body, signature] = fetch.mock.calls[0][1].body.get('assertion').split('.');
  expect(verify('sha256', Buffer.from(head + '.' + body), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
  expect(fetch).toHaveBeenLastCalledWith('https://fcm.googleapis.com/v1/projects/test/messages:send',
    expect.objectContaining({body:googlePayload(token), headers:expect.objectContaining({authorization:'Bearer access'})}));
});
