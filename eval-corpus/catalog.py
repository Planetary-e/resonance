"""Index retained evaluation artifacts. Run from any directory in this checkout."""
import argparse
import csv
import hashlib
import io
import re
import sys
import subprocess
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
INDEX = HERE / "inventory.tsv"
ARCHIVE = HERE / "local" / "supplement.tar.gz"
ROOTS = ["eval-corpus/connectivity", "delivery/results", "delivery/evals", "docs/evals", "docs/handover",
         "docs/testing", "docs/developers", "packages/eval", "packages", "scripts"]
FIELDS = ["capabilities", "kind", "location", "blob", "revision", "path"]
RULES = {
    "K1": "connectivity|mailbox|application|real-app|desktop|delivery|channel|search|publish|latency|content|offline|handoff|route|client-held|notification",
    "K2": "recovery|recover|durab|retry|crash|custody|checkpoint|fault|restart|rso[0-9]|replay|journal|persist",
    "K3": "history|witness|authorit|issuer|revocation|policy|successor|lifecycle|terminal|rso[0-9]",
    "K4": "admission|eligib|sybil|fairness|entitlement|coupon|wallet|quota|blind-token",
    "K5": "fingerprint|semantic|embedding|match|recall|corpus|judgment|multilingual|hnsw|lsh|perturbation|epoch|false-positive",
    "K6": "connectivity|observer|private-mix|private-timing|private-schedule|collusion|quiet|anonym|correlation|traffic-analysis|privacy",
    "K7": "econ-|rso[0-9]|dec026|dec025|resource|budget|cpu|power|memory|cost|capacity|throughput|load|bandwidth|network|disk|measurement",
    "K8": "connectivity|volunteer|churn|pilot|deployment|nat-|tls-renew|availability|packaging|platform|windows|linux|macos",
}


def git(*args, cwd=ROOT):
    return subprocess.check_output(["git", *args], cwd=cwd)


def kind(path):
    if path.startswith("eval-corpus/connectivity/") or path == "packages/node/scripts/connectivity.ts":
        return "test" if Path(path).name.startswith("test_") else "driver-or-support"
    if path.startswith("docs/evals/v06-connectivity") and path.endswith(".jsonl"):
        return "structured-artifact"
    if path == "delivery/evals/cases.json":
        return "contract"
    if path.startswith(("delivery/results/", "docs/evals/", "docs/handover/")):
        ext = Path(path).suffix
        return {".md": "report-or-notes", ".json": "structured-artifact",
                ".py": "driver", ".ts": "driver", ".patch": "fixture"}.get(ext, "support")
    if path.startswith(("docs/testing/", "docs/developers/")):
        return "method" if re.search("eval|acceptance|pilot|qualif|baseline|benchmark", path) else None
    if ".test." in path or Path(path).name.startswith("test_"):
        return "test"
    if path.startswith(("scripts/", "packages/eval/")):
        return "driver-or-support"
    return None


def tags(path):
    return ",".join(k for k, pattern in RULES.items() if re.search(pattern, path.lower())) or "shared"


def entries():
    with INDEX.open() as stream:
        return list(csv.DictReader(stream, delimiter="\t"))


def build():
    # Keep every distinct version, including artifacts subsequently removed.
    rows = {}
    raw = git("log", "--all", "--full-history", "-m", "--root", "--no-renames", "--raw",
              "--no-abbrev", "--format=%H", "--", *ROOTS).decode().splitlines()
    for line in raw:
        if re.fullmatch("[0-9a-f]{40}", line):
            revision = line
        elif line.startswith(":"):
            meta, path = line.split("\t", 1)
            blob = meta.split()[3]
            if kind(path) and blob != "0"*40:
                rows.setdefault((path, blob), ("history", revision))
    head = git("rev-parse", "HEAD").decode().strip()
    for line in git("ls-tree", "-r", "HEAD", "--", *ROOTS).decode().splitlines():
        meta, path = line.split("\t", 1)
        if kind(path):
            rows[path, meta.split()[2]] = ("checkout", head)
    # Preserve dirty/untracked evaluation evidence from linked checkouts too.
    local = {}
    for line in git("worktree", "list", "--porcelain").decode().splitlines():
        if not line.startswith("worktree "):
            continue
        tree = Path(line[9:])
        if not tree.is_dir():
            continue
        for name in git("ls-files", "-mo", "--exclude-standard", "-z", "--", *ROOTS, cwd=tree).decode().split("\0"):
            file = tree / name
            if not name or not kind(name) or not file.is_file() or file.is_symlink():
                continue
            try:
                data = file.read_bytes()
            except PermissionError:
                rows.setdefault((name, "-"), ("unreadable", "-"))
                continue
            blob = hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()
            if (name, blob) not in rows:
                rows[name, blob] = ("local", "-")
                local[blob] = file
    ARCHIVE.parent.mkdir(exist_ok=True)
    # A rebuild on another machine may lack the original local checkouts.
    previous = entries() if INDEX.exists() else []
    for row in previous:
        key = row["path"], row["blob"]
        if row["location"] != "unreadable":
            location = "local" if row["location"] == "local" else "history"
            rows.setdefault(key, (location, row["revision"]))
            if rows[key][0] == "checkout" and row["location"] == "checkout":
                rows[key] = ("checkout", row["revision"])
    main_blobs = {b for (_, b), (loc, _) in rows.items() if loc == "checkout"}
    supplement = sorted({b for _, b in rows} - main_blobs - {"-"})
    temp = ARCHIVE.with_suffix(".tmp")
    prior = tarfile.open(ARCHIVE) if ARCHIVE.exists() else None
    prior_names = set(prior.getnames()) if prior else set()
    try:
        with tarfile.open(temp, "w:gz", compresslevel=3) as archive:
            for blob in supplement:
                if blob in local:
                    data = local[blob].read_bytes()
                elif prior and blob in prior_names:
                    data = prior.extractfile(blob).read()
                else:
                    data = git("cat-file", "blob", blob)
                assert hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest() == blob
                member = tarfile.TarInfo(blob)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
    finally:
        if prior:
            prior.close()
    temp.replace(ARCHIVE)
    with INDEX.open("w") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(FIELDS)
        for (path, blob), (location, revision) in sorted(rows.items(), key=lambda item:(tags(item[0][0]),item[0])):
            writer.writerow([tags(path),kind(path),location,blob,revision,path])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["build","list","show","verify"])
    parser.add_argument("query", nargs="?", default="")
    parser.add_argument("--capability", choices=[*RULES,"shared"])
    parser.add_argument("--kind")
    parser.add_argument("--location")
    args = parser.parse_args()
    if args.command == "build":
        build()
    elif args.command == "verify":
        rows = entries()
        present = {r["blob"] for r in rows if r["location"] == "checkout"}
        needed = {r["blob"] for r in rows} - present - {"-"}
        described = subprocess.check_output(["git","cat-file","--batch-check=%(objectname) %(objecttype)"],
                                            cwd=ROOT, input="".join(b+"\n" for b in sorted(present)).encode())
        if set(described.decode().splitlines()) != {b+" blob" for b in present}:
            raise ValueError("checkout objects missing")
        with tarfile.open(ARCHIVE, "r|gz") as archive:
            for member in archive:
                data = archive.extractfile(member).read()
                digest = hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()
                if digest != member.name or digest not in needed:
                    raise ValueError("invalid or duplicate supplement member: "+member.name)
                needed.remove(digest)
        if needed:
            raise ValueError(f"{len(needed)} supplement objects missing")
        print(f"Verified retrieval coverage for {sum(r['location'] != 'unreadable' for r in rows)} artifact versions.")
    elif args.command == "show":
        blob = args.query
        if not re.fullmatch("[0-9a-f]{40}", blob) or not any(r["blob"]==blob for r in entries()):
            parser.error("supply the full blob ID from the inventory")
        result = subprocess.run(["git","cat-file","blob",blob],cwd=ROOT,capture_output=True)
        if result.returncode == 0:
            data = result.stdout
        else:
            with tarfile.open(ARCHIVE) as archive:
                data = archive.extractfile(blob).read()
        if hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest() != blob:
            raise ValueError("artifact checksum mismatch")
        sys.stdout.buffer.write(data)
    else:
        for row in entries():
            if (args.query.lower() in row["path"].lower()
                and (not args.capability or args.capability in row["capabilities"].split(","))
                and (not args.kind or args.kind == row["kind"])
                and (not args.location or args.location == row["location"])):
                print("\t".join(row[k] for k in FIELDS))


if __name__ == "__main__":
    main()
