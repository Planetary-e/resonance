# Deferred signed runtime validation

This document is an instruction set for a later, explicitly authorized run. It does not report an activation or measurement.

## Prerequisites

- Add the Apple Developer account to Xcode and create the Mac App Development profiles for the controller and system-extension bundle identifiers. The profiles must cover the declared Network Extension, System Extension, and App Group capabilities. The controller profile must also include the narrowly scoped outgoing-client entitlement `com.apple.security.network.client` for its ICMP probe; the tunnel extension does not receive that entitlement for packetFlow. Do not run the script to resolve account setup.
- Use a dedicated IPv4 or IPv6 test destination that you are authorized to probe, plus a local tunnel address of the same family. No subnet or default route is accepted.
- Review `ControllerApp/ControllerApp.entitlements` and `PacketTunnel/PacketTunnel.entitlements` before building.

## Single command

Run from this directory, replacing only the two authorized test addresses:

```sh
RESONANCE_DESTINATION=192.0.2.10 RESONANCE_LOCAL_ADDRESS=192.0.2.1 ./validate-signed-runtime.sh
```

The equivalent positional form is `./validate-signed-runtime.sh 192.0.2.10 192.0.2.1`.

The script performs a normal signed `xcodebuild build` without provisioning overrides, then prints the activation warning. Pressing Return is required before the driver can submit activation. When macOS asks, approve the extension in **System Settings → General → Login Items & Extensions → Network Extensions**. The driver then saves the exact enabled one-host profile, starts the tunnel, sends five bounded ICMP probes, reads actual shaper counters, and attempts stop and deactivation. An EXIT trap makes a second explicit cleanup attempt and writes separate cleanup evidence.

## Evidence and limitations

The script writes `native-packet-runtime-<UTC>.json` and `native-packet-cleanup-<UTC>.json` beneath `delivery/results` only after real driver invocation. These records contain lifecycle events and measured probe values, not a success claim. Before lifecycle, the driver independently runs `codesign --verify --strict` on the app and nested system extension and requires exact bundle identifiers and team `RT86W9R3J5`. Signed-build evidence is attached only when those checks and lifecycle succeed. Optional source hashes are captured before lifecycle and explicitly marked as not proving binary contents; failed lifecycle leaves both identity objects absent. Sandbox restrictions may leave source identity absent. Signed outgoing-probe behavior remains subject to verification in this future runtime.

A non-zero probe loss value or a JSON success value does not establish K1–K8 acceptance. Review actual RTT/loss, lifecycle errors, counter evidence, signature identity, and source hashes before drawing conclusions. No default route is configured. If activation is left awaiting user approval, complete or deny that approval in System Settings so the cleanup path can finish.
