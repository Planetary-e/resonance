#!/bin/bash
set -euo pipefail

if [[ $# -eq 2 ]]; then
  destination=$1
  local_address=$2
elif [[ $# -eq 0 && -n ${RESONANCE_DESTINATION:-} && -n ${RESONANCE_LOCAL_ADDRESS:-} ]]; then
  destination=$RESONANCE_DESTINATION
  local_address=$RESONANCE_LOCAL_ADDRESS
else
  echo "Usage: $0 DESTINATION_IP LOCAL_ADDRESS" >&2
  echo "Or set RESONANCE_DESTINATION and RESONANCE_LOCAL_ADDRESS." >&2
  exit 64
fi

package_dir=$(cd "$(dirname "$0")" && pwd)
if [[ -x /opt/homebrew/bin/git ]]; then
  git=/opt/homebrew/bin/git
else
  git=/usr/bin/git
fi
repository=$($git -C "$package_dir" rev-parse --show-toplevel)
results="$repository/delivery/results"
mkdir -p "$results"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
run_evidence="$results/native-packet-runtime-$stamp.json"
cleanup_evidence="$results/native-packet-cleanup-$stamp.json"

xcodebuild \
  -project "$package_dir/ResonancePacketImpairment.xcodeproj" \
  -scheme ResonancePacketImpairment \
  -destination 'platform=macOS' \
  -configuration Debug \
  build

build_settings=$(xcodebuild \
  -project "$package_dir/ResonancePacketImpairment.xcodeproj" \
  -scheme ResonancePacketImpairment \
  -destination 'platform=macOS' \
  -configuration Debug \
  -showBuildSettings)
target_build_dir=$(awk -F ' = ' '$1 == " TARGET_BUILD_DIR" { print $2; exit }' <<< "$build_settings")
driver="$target_build_dir/ControllerApp.app/Contents/MacOS/ControllerApp"
if [[ ! -x "$driver" ]]; then
  echo "Signed controller driver not found: $driver" >&2
  exit 1
fi

cleanup() {
  status=$?
  trap - EXIT
  "$driver" cleanup \
    --destination "$destination" \
    --local-address "$local_address" \
    --profile disabled \
    --repository "$repository" > "$cleanup_evidence" || true
  echo "Cleanup evidence: $cleanup_evidence"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf '%s\n' \
  'The next step explicitly activates the packet-impairment system extension.' \
  'When macOS asks, approve it in System Settings > General > Login Items & Extensions > Network Extensions.' \
  'Only the single configured destination host route will be used. No default route is installed.'
read -r -p 'Press Return to submit activation, or Ctrl-C to stop: ' _

set +e
"$driver" run \
  --destination "$destination" \
  --local-address "$local_address" \
  --profile enabled \
  --repository "$repository" > "$run_evidence"
status=$?
set -e
printf 'Run evidence: %s\n' "$run_evidence"
exit "$status"
