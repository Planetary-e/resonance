"""Paired, seeded discrete-event stress model of DEC-027. Run with Python 3."""
import argparse
import heapq
import json
import random
from collections import Counter
from pathlib import Path
from statistics import median

USERS = 10000
CUT = 600
LIMITS = (60, 30, 10, 120)  # discovery, read, publish, and peer replication
# Surviving public relays, assumed service units/s each, users per shared IP, wake spread, discovery.
CASES = {
    "founder_only_address": (4, 100, 25, 60, False),
    "normal_hour": (4, 100, 25, 3600, True),
    "burst_four": (4, 100, 25, 60, True),
    "burst_slow": (4, 25, 25, 60, True),
    "burst_fast": (4, 400, 25, 60, True),
    "sustained_four": (4, 100, 25, 600, True, 6),
    "repeated_surge_four": (4, 100, 25, 60, True, 6),
    "repeated_surge_eight": (8, 100, 25, 60, True, 6),
    "repeated_surge_twelve": (12, 100, 25, 60, True, 6),
    "sustained_eight": (8, 100, 25, 600, True, 6),
    "burst_eight": (8, 100, 25, 60, True),
    "burst_two": (2, 100, 25, 60, True),
    "burst_shared_carrier": (4, 100, 500, 60, True),
}


def percentile(values, p):
    if not values:
        return None
    return round(sorted(values)[int((len(values) - 1) * p)], 3)


def run(seed, case):
    n, capacity, group, spread, sharing, *repeat = case
    waves = repeat[0] if repeat else 1
    users = random.Random(seed)
    jitter = random.Random(seed + 50000)
    windows = {}
    ready = [0.] * (n + 1)
    c = Counter()
    events = []
    state = []
    counts = [0] * (USERS * waves)
    elapsed = {"open": [], "post": []}
    attempts_per_second = Counter()

    def schedule(t, uid, stage, index=0):
        heapq.heappush(events, (t, uid, stage, index))

    def service(t, relay, caller, action):
        attempts_per_second[int(t)] += 1
        key = (relay, caller)
        w = windows.get(key)
        if w is None or t - w[0] > 60:
            w = windows[key] = [t, 0, 0, 0, 0]
        if w[action + 1] >= LIMITS[action]:
            c["limited_" + str(action)] += 1
            return None, w[0] + 60.001 + jitter.uniform(0, 3)
        w[action + 1] += 1
        # Bounded waiting: shed work that would queue for more than two seconds.
        if ready[relay] > t + 2:
            c["queue_refusals"] += 1
            return None, t + jitter.uniform(10, 35)
        ready[relay] = max(t, ready[relay]) + 1 / capacity
        return ready[relay] + .08, None  # simulated round-trip overhead

    for uid in range(USERS * waves):
        wave, person = divmod(uid, USERS)
        fresh = person >= 9000
        invited = users.random() < .65
        has_update = users.random() < .9
        hint_live = users.random() >= .15
        # Consume the same population draws even when relay capacity/count changes.
        home_draw, target_draw = users.random(), users.random()
        posts = users.random() < .30
        arrival = CUT + wave * spread + users.random() * spread
        offline = users.random() < .12
        defer = users.uniform(15, 180)
        # 9,000 existing users have validated cached alternatives; 1,000 are new.
        cohort = "returning" if not fresh else ("invited" if invited else "direct")
        reachable = sharing and (not fresh or has_update or (invited and hint_live))
        entry = (1 + int(home_draw * n)) if not fresh or (invited and hint_live) else 1
        targets = [i for i in range(1, n + 1) if i != entry]
        random.Random(int(target_draw * (2**32))).shuffle(targets)
        if wave:
            # Reuse the same customer's install type, contacts and home; later opens create new work.
            _, entry, destinations, _, cohort, reachable = state[person]
        else:
            destinations = targets[:3]
        state.append((arrival, entry, destinations, posts, cohort, reachable))
        c[cohort] += 1
        c["posts"] += posts
        schedule(arrival + (defer if offline else 0), uid, "contact")
    while events:
        t, uid, stage, i = heapq.heappop(events)
        arrival, entry, targets, posts, cohort, reachable = state[uid]
        if t - arrival > 300:
            continue
        if stage == "contact" and not reachable:
            # Hints are fixed during the five-minute observation window.
            c["no_live_hint"] += 1
            continue
        if stage == "opened":
            elapsed["open"].append(t - arrival)
            c[cohort + "_ok"] += 1
            if posts:
                schedule(t, uid, "publish")
            continue
        if stage == "stored":
            counts[uid] += 1
            if counts[uid] == 3:
                elapsed["post"].append(t - arrival)
            continue
        if stage == "replica":
            relay, caller, action = targets[i], ("relay", entry), 3
        else:
            relay, caller = entry, ("ip", (uid % USERS) // group)
            action = {"contact": 0, "read": 1, "publish": 2}[stage]
        done, retry_at = service(t, relay, caller, action)
        if done is None:
            schedule(retry_at, uid, stage, i)
        elif stage == "contact":
            schedule(done, uid, "read")
        elif stage == "read":
            schedule(done, uid, "opened")
        elif stage == "publish":
            for j in range(len(targets)):
                schedule(done, uid, "replica", j)
        else:
            schedule(done, uid, "stored", i)
    assert len(elapsed["open"]) <= USERS * waves and len(elapsed["post"]) <= c["posts"]
    return dict(sessions=USERS * waves, open_ok=len(elapsed["open"]), post_ok=len(elapsed["post"]), post_offered=c["posts"],
                post_10s=sum(t <= 10 for t in elapsed["post"]), open_p95=percentile(elapsed["open"], .95),
                post_p95=percentile(elapsed["post"], .95), peak_attempts_s=max(attempts_per_second.values(), default=0),
                counters=dict(c))


def summarize(rows):
    c = sum((Counter(r["counters"]) for r in rows), Counter())
    total_posts = sum(r["post_offered"] for r in rows)
    def pct(a, b):
        return round(100 * a / b, 2)
    result = dict(open_5min_pct=pct(sum(r["open_ok"] for r in rows), sum(r["sessions"] for r in rows)),
                  posts_5min_pct=pct(sum(r["post_ok"] for r in rows), total_posts),
                  posts_10s_pct=pct(sum(r["post_10s"] for r in rows), total_posts),
                  offered_posts=total_posts)
    for k in ("returning", "invited", "direct"):
        result[k + "_pct"] = pct(c[k + "_ok"], c[k])
    for key in ("open_p95", "post_p95", "peak_attempts_s"):
        values = [r[key] for r in rows if r[key] is not None]
        result["median_" + key] = median(values) if values else None
    result["counts"] = dict(sorted(c.items()))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=20)
    parser.add_argument("--seed", type=int, default=2700)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("trials must be positive")
    result = {}
    for name, case in CASES.items():
        rows = [run(s, case) for s in range(args.seed, args.seed + args.trials)]
        result[name] = dict(config=case, summary=summarize(rows), trials=rows)
    assert result["founder_only_address"]["summary"]["open_5min_pct"] == 0
    assert result["burst_two"]["summary"]["posts_5min_pct"] == 0
    out = json.dumps(dict(users=USERS, first_seed=args.seed, trials=args.trials, cases=result), indent=2) + "\n"
    if args.output:
        args.output.write_text(out)
    else:
        print(out, end="")
