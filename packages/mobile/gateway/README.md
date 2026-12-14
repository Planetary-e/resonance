# Optional mobile alerts for a closed pilot

Use a gateway operator independent of the pilot relay. The gateway receives a device token and an expiry encrypted to its pinned public key. The relay sees a fresh fixed-length HPKE ticket for each registration. The gateway gets no mailbox, post, identity or match fields. The relay still observes enrollment and event timing. Collusion with the gateway can link posts to devices. This pilot does not establish observer privacy or authorize production routing.

## Configure the three participants

Run the following from the repository root with Node 24 and locked dependencies installed.

1. On the gateway host, generate a new private configuration in a protected directory outside the checkout. The command refuses to overwrite a file and prints only the public build setting.

   ```sh
   node --import tsx packages/mobile/gateway/main.ts /private/path/gateway.json --init
   ```

2. Keep the generated fields. Add one or both provider objects to that file. For `apns`, supply `teamId`, `keyId`, the PEM string from the Apple signing key as `privateKey`, and `sandbox` matching the signed build. For `fcm`, supply the service account's `project_id`, `client_email` and PEM `private_key` for the pilot Firebase project. Restrict its permissions to sending messages. See [Apple token authentication](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns) and [FCM authorization](https://firebase.google.com/docs/cloud-messaging/auth-server).

3. Run the gateway and expose only `POST /wake` through a trusted HTTPS reverse proxy to `127.0.0.1:9450`. Preserve the Authorization header. Disable request body and credential logging, limit ingress to the pilot relays and cap requests at 1,500 bytes.

   ```sh
   node --import tsx packages/mobile/gateway/main.ts /private/path/gateway.json
   ```

4. On the storage relay, set `RELAY_MOBILE_WAKE_FILE` to an operator-only JSON file containing just `endpoint` (the full HTTPS URL ending in `/wake`) and `bearer` (the generated shared credential). Keep the gateway's private key and provider credentials off the relay and phones. Without this file the relay operates as before.

5. Export the generated `VITE_MOBILE_WAKE_PUBLIC_KEY` in the mobile build environment and run `npm run sync -w @resonance/mobile`. The app takes its gateway key only from the build. Without it Settings omits enrollment. For iOS, enable Push Notifications for the pilot app ID and sign with the corresponding provisioning profile. For Android, put the matching client `google-services.json` in `packages/mobile/android/app/` before Gradle builds the app. Both use `earth.planetary.resonance.pilot`. See [Capacitor push setup](https://capacitorjs.com/docs/apis/push-notifications).

## Delivery and limits

The storage origin advertises support in its signed fetch response for active, initial public pilot publications. The first registration uses one additional signed fetch. Later reads can replace the ticket in the same fetch. Unsupported origins use ordinary reads. A declined extension leaves time for an ordinary read within the existing deadline. Fallback replicas receive ordinary reads only. All reads count against existing limits.

Each ticket authorizes at most one best-effort alert in the running relay. Only a newly committed envelope can trigger it. A withdrawal, revision, newer ordinary fetch, restart or expiry ends the watch. The relay keeps up to 1,024 volatile entries, allows four concurrent sends and limits attempts to 30 per minute. Its existing traffic meter observes the HTTPS socket. The gateway limits attempts to 60 per minute, processes up to eight concurrently and retains at most 4,096 ticket digests for replay suppression until expiry or restart. Excess alerts can be lost. There is no retry queue. A gateway HTTP 202 acknowledges receipt only. Neither provider receives the original message or the ticket.

## Verify

Run `npx vitest run packages/mobile/src/__tests__` for fixture credentials, signed fetches, optional enrollment, expiry, failure, provider request formats and offline recovery. Use the [simulator check](../README.md#verify-the-exchange) with `--wake` for the on-device encryption path.

For the live pilot, grant permission on one signed phone, publish a need, then put the app in the background. Publish a matching offer on the other phone. Check that the alert contains only generic text, tap it and verify that consent is still required. Repeat with alerts disabled and with the gateway unavailable. Reopening must recover the match in both cases. Repeat with iOS and Android as recipients. Avoid recording real tokens or post text in test evidence.
