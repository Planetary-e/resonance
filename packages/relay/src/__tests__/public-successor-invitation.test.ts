import { expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { BridgeGateway } from '../bridge-gateway.js';
import { bridgeOrigin, bridgePin, bridgeTicket, generateIdentity, generateRelayTransportKeyV1, createMessage, publicRelayTicket, ticketSponsor } from '@resonance/core';

it('binds a public volunteer invitation to its signing storage peer, destination bridge and lifetime', () => {
  const sponsor = generateIdentity();
  const bridge = generateIdentity().did;
  const raw = publicRelayTicket(bridge,sponsor);
  const url = 'wss://pilot.example/#bridges=' + bridge + '&join=' + encodeURIComponent(raw);
  expect(bridgeOrigin(url)).toBe('wss://pilot.example/');
  expect(bridgePin(url)).toBe(bridge);
  expect(ticketSponsor(bridgeTicket(url),bridge)).toBe(sponsor.did);
  expect(ticketSponsor(raw,generateIdentity().did)).toBeUndefined();
  expect(ticketSponsor(raw,bridge,Date.now()+8*86400000)).toBeUndefined();
  expect(ticketSponsor(raw.replace('public_replica_invitation','other_invitation'),bridge)).toBeUndefined();
  expect(bridgeTicket('wss://pilot.example/#bridges='+bridge)).toBeUndefined();
});

it('requires a valid enrolled sponsor and a positive storage receipt before advertising a volunteered identity', async () => {
  const sponsor=generateIdentity(), other=generateIdentity(), bridge=generateIdentity(), volunteer=generateIdentity();
  const key=(await generateRelayTransportKeyV1(volunteer)).attestation;
  const gateway=new BridgeGateway(new Set([sponsor.did]));
  class LocalSocket extends EventEmitter {
    sent: string[]=[];
    refused=false;
    send(raw: string) { this.sent.push(raw); }
    close() { this.refused=true; this.emit('close'); }
  }
  for(const issuer of [undefined,other,sponsor]) {
    const socket=new LocalSocket();
    gateway.accept(socket as unknown as WebSocket,bridge.did);
    const {nonce}=JSON.parse(socket.sent[0]);
    const ticket=issuer ? {ticket:publicRelayTicket(bridge.did,issuer)} : {};
    socket.emit('message',Buffer.from(JSON.stringify(createMessage('bridge_offer_v1',
      {key,nonce,bridge:bridge.did,...ticket},volunteer))),false);
    expect(socket.refused).toBe(issuer!==sponsor);
    expect(gateway.keys()).toHaveLength(0);
    if(issuer===sponsor) {
      expect(gateway.canHost(volunteer.did,sponsor.did)).toBe(true);
      expect(gateway.canHost(volunteer.did,other.did)).toBe(false);
      gateway.confirmPublicCopy(volunteer.did);
      expect(gateway.keys().map(k=>k.relayId)).toEqual([volunteer.did]);
      socket.close();
    }
  }
});
