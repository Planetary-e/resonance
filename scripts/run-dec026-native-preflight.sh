#!/bin/bash
# Default checks prerequisites only. --execute starts exactly one development smoke.
set -euo pipefail
mode=${1:---check}
if [[ "$mode" != --check && "$mode" != --execute ]]; then exit 2; fi
if (( $# > 0 )); then shift; fi
design_flags=()
bundled_native=0
for flag in "$@"; do
  case "$flag" in
    --bundled-native) bundled_native=1; design_flags+=("$flag");;
    --guarded-budget-six|--revised-budget-six|--single-grant-recovery-six|--publication-vector-six|--publication-contacts|--content-handoff|--scoped-content-status|--jitless-workers|--identity-kdf-lane|--pair-startup-only) design_flags+=("$flag");;
    *) echo "Unsupported native preflight flag: $flag" >&2; exit 2;;
  esac
done
root=$(git rev-parse --show-toplevel)
cd "$root"
if [[ -n $(git status --porcelain --untracked-files=no) ]]; then
  echo 'Native preflight requires a committed candidate checkout' >&2
  exit 1
fi
candidate=$(git rev-parse HEAD)
base_image=${DEC026_NATIVE_BASE_IMAGE:-dec026-local-capture:patched-ws-8.23.1}
docker image inspect "$base_image" >/dev/null
build_dir=$(mktemp -d /tmp/dec026-native-candidate.XXXXXX)
control_dir=$(mktemp -d /tmp/dec026-native-control.XXXXXX)
build_log=$(mktemp /tmp/dec026-native-build-log.XXXXXX)
git archive "$candidate" | tar -xf - -C "$build_dir"
mkdir "$build_dir/.dec026-native-candidate"
git cat-file commit "$candidate" > "$build_dir/.dec026-native-candidate/commit"
git ls-tree -r -z --name-only "$candidate" > "$build_dir/.dec026-native-candidate/paths"
image="dec026-local-capture:native-${candidate:0:12}"
if [[ "$bundled_native" == 1 ]]; then image="$image-bundled"; fi
echo "Native candidate: $candidate"
echo "Native preflight output: $control_dir"
echo "Native image build log: $build_log"
docker build --network none --pull=false --build-arg "BASE_IMAGE=$base_image" --build-arg "BUNDLED_NATIVE=$bundled_native" -f packages/eval/native/Dockerfile -t "$image" "$build_dir" > "$build_log" 2>&1
container="dec026-native-${candidate:0:12}-$$"
container_id=''
trap 'if [[ -n "$container_id" ]]; then docker rm -f "$container_id" >/dev/null 2>&1 || true; fi' EXIT
args=(--pull=never --name "$container" --network none --cap-drop ALL --read-only --tmpfs /tmp:rw,exec,size=1g)
if [[ "$mode" == --execute ]]; then
  args+=(--cap-add NET_RAW --cap-add NET_ADMIN --cap-add SETUID --cap-add SETGID)
fi
# Only the explicit output directory is writable; captured traffic stays in this isolated namespace.
args+=(--mount "type=bind,src=$control_dir,dst=/receipt")
command=(python3 packages/eval/scripts/run_native_preflight.py --output /receipt)
if [[ "$mode" == --execute ]]; then command+=(--execute); fi
if (( ${#design_flags[@]} )); then command+=("${design_flags[@]}"); fi
container_id=$(docker create "${args[@]}" "$image" "${command[@]}")
python3 scripts/dec026-docker-start-once.py "$container_id"
echo "Native preflight output: $control_dir"
