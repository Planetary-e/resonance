# Replay the frozen diagnostic

The evidence receipt is for one workload execution. These commands document how it was produced.

From the repository root, create temporary build and control directories. Copy the archived runner into the control directory. Use the three archived supervisor and packet modules listed below. The hashes in `runner-hashes.txt` identify the exact inputs.

```sh
candidate=a8a8180e5d5b2dc7464769ee718e1c1aed916633
archive=docs/handover/2026-12-04/dec026-desktop-coverage
previous=docs/handover/2026-12-04/dec026-desktop-packet-smoke
build_dir=$(mktemp -d)
control_dir=$(mktemp -d)
git archive "$candidate" | tar -xf - -C "$build_dir"
cp "$archive/Dockerfile" "$build_dir/Dockerfile"
cp "$archive"/{desktop.py,commit-id} "$control_dir"
cp "$previous"/{desktop_supervisor.py,tcp_lifetimes.py,tcp_packet_capture.py} "$control_dir"
git cat-file commit "$candidate" > "$control_dir/commit"
git ls-tree -r -z --name-only "$candidate" > "$control_dir/paths"
docker build --network=default --tag dec026-local-capture:desktop-a8a8180 "$build_dir"
docker run --name dec026-desktop-coverage-a8a8180 --rm --network none \
  --cap-drop ALL --cap-add NET_RAW --cap-add NET_ADMIN \
  --cap-add SETUID --cap-add SETGID --tmpfs /tmp:rw,size=1g \
  --mount "type=bind,src=$control_dir,dst=/control,readonly" \
  dec026-local-capture:desktop-a8a8180 python3 /control/desktop.py
```

The first container invocation stopped during capture startup because tcpdump could not set its UID and GID. It exited before the evaluator started. The command above supplies those two capabilities in the isolated container.
