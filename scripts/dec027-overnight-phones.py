"""Paired overnight placement experiment. Times are seconds relative to 22:00."""
import argparse
from collections import Counter, deque
import heapq
import json
from pathlib import Path
import random
from statistics import mean, median

ROOT = Path(__file__).resolve().parents[1]
FRAMES = json.loads((ROOT / "docs/evals/dec027-phone-frame-sizes.json").read_text())
PHONES, POSTS, COPIES = 100, 600, 3
# (app-request spread, OS launch spread, OS grant multiplier, afternoon power multiplier)
CASES = {
    "synchronized": (0, 15, 1, 1),
    "staggered": (1800, 15, 1, 1),
    "os_spreads_starts": (0, 900, 1, 1),
    "staggered_shortage_of_grants": (1800, 15, .55, 1),
    "staggered_less_afternoon_charging": (1800, 15, 1, .5),
    "staggered_more_afternoon_charging": (1800, 15, 1, 2),
}


def simulate(seed, policy):
    spread, os_spread, grants, daytime = policy
    rng = random.Random(seed)
    events = []
    afternoon = set()
    # Ten local networks, each with a common chance of losing afternoon connectivity.
    sites_up = [rng.random() >= .05 for _ in range(10)]
    for phone in range(PHONES):
        ios = phone % 2 == 0
        plug = rng.uniform(-3600, 7200)
        unplug = rng.uniform(7 * 3600, 10 * 3600)
        for wave in range(4):
            gate, net, offset, os_delay, duration, retry = [rng.random() for _ in range(6)]
            start = (1 + 2 * wave) * 3600 + spread * offset + os_spread * os_delay
            until = min(start + 12 + duration * 48, unplug)
            if (plug <= start < until and net < .95 and
                    gate < (.55 if ios else .75) * grants):
                heapq.heappush(events, (start, phone, until, 0, retry, wave))
        power, wifi, runnable, linked = [rng.random() for _ in range(4)]
        if power < .25 * daytime:
            if wifi < .8 and sites_up[phone // 10]:
                if runnable < (.15 if ios else .25) and linked < .95:
                    afternoon.add(phone)

    holders = [set() for _ in range(POSTS)]
    pending = deque(range(POSTS))
    stored = Counter()
    busy = []
    wire = Counter()
    joules = Counter()
    c = Counter()
    while events:
        start, phone, until, attempt, retry, wave = heapq.heappop(events)
        while busy and busy[0] <= start:
            heapq.heappop(busy)
        c["connection_attempts"] += 1
        # Both directions: network overhead per session, including control traffic.
        wire[phone] += 4096
        joules[phone] += 1.8  # session setup including a short radio tail
        if len(busy) >= 4:
            c["busy_refusals"] += 1
            again = start + (4 + 4 * retry) * 2 ** attempt
            if attempt < 2 and again + 2 <= until:
                heapq.heappush(events, (again, phone, until, attempt + 1, retry, wave))
            continue
        # Admission/setup costs 2s; each transfer+durable write+ack occupies 0.75s.
        limit = min(16, 128 - stored[phone], int((until - start - 2) / .75))
        writes = 0
        for _ in range(len(pending)):
            if writes >= limit:
                break
            post = pending.popleft()
            if phone not in holders[post]:
                holders[post].add(phone)
                stored[phone] += 1
                writes += 1
            if len(holders[post]) < COPIES:
                pending.append(post)
        heapq.heappush(busy, start + 2 + writes * .75)
        wire[phone] += writes * (FRAMES["putBytes"] + FRAMES["ackBytes"] + 160)
        joules[phone] += 1.0 * (2 + .75 * writes)
    reachable = [len(h & afternoon) for h in holders]
    jobs = sum(stored.values())
    assert jobs == sum(map(len, holders)) <= POSTS * COPIES
    assert all(len(h) <= COPIES for h in holders) and max(stored.values(), default=0) <= 128
    return dict(jobs=jobs, complete_posts=sum(len(h) == COPIES for h in holders),
                storing_phones=len(stored), afternoon_serving=len(afternoon),
                afternoon_copies=sum(reachable), afternoon_posts=sum(bool(x) for x in reachable),
                afternoon_three=sum(x == 3 for x in reachable),
                phone_bytes=sum(wire.values()) / PHONES,
                phone_mWh=sum(joules.values()) / (3.6 * PHONES),
                p95_phone_mWh=sorted(joules[i] / 3.6 for i in range(PHONES))[94],
                p95_phone_bytes=sorted(wire[i] for i in range(PHONES))[94],
                attempts=c["connection_attempts"], busy=c["busy_refusals"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=500)
    parser.add_argument("--seed", type=int, default=2700)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("trials must be positive")
    result = {}
    for case, policy in CASES.items():
        rows = [simulate(seed, policy) for seed in range(args.seed, args.seed + args.trials)]
        stats = {}
        for k in rows[0]:
            values = sorted(r[k] for r in rows)
            stats[k] = dict(mean=round(mean(values), 3), median=round(median(values), 3),
                            p10=round(values[int((len(values)-1)*.1)], 3),
                            p90=round(values[int((len(values)-1)*.9)], 3))
        result[case] = dict(stats=stats, all_jobs_nights=sum(r["jobs"] == POSTS*COPIES for r in rows),
                            zero_afternoon_nights=sum(r["afternoon_copies"] == 0 for r in rows))
    data = json.dumps(dict(trials=args.trials, first_seed=args.seed, offered_jobs=POSTS*COPIES,
                           scenarios=result), indent=2) + "\n"
    if args.output:
        args.output.write_text(data)
    else:
        print(data, end="")


if __name__ == "__main__":
    main()
