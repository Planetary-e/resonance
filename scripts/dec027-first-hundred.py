"""Reproduce the 100-install DEC-027 founder outage experiment (Python standard library)."""
import argparse
import json
import random
from collections import Counter
from pathlib import Path
from statistics import median

HOURS = 30 * 24
FOUNDERS_END = 14 * 24
# Start times of separately operated public relays. Phones are outbound-only.
OPENS = [0, 3 * 24, 6 * 24, 9 * 24, 12 * 24]
SCENARIOS = {
    # public relays, sharing, new store fallback, founder cutoff, shared outage
    "single_server": (1, True, False, FOUNDERS_END, False),
    "current_single_url": (5, False, False, FOUNDERS_END, False),
    "sharing_only": (5, True, False, FOUNDERS_END, False),
    "sharing_and_updated_app": (5, True, True, FOUNDERS_END, False),
    "one_surviving_operator": (2, True, True, FOUNDERS_END, False),
    "early_founder_loss": (5, True, True, 4 * 24, False),
    "community_2pct": (1, True, True, FOUNDERS_END, False, .02),
    "community_5pct": (1, True, True, FOUNDERS_END, False, .05),
    "common_provider_outage": (5, True, True, FOUNDERS_END, True),
}


def population(seed):
    rng = random.Random(seed)
    arrivals = sorted(rng.randrange(21 * 24) for _ in range(99))
    users = []
    for i, t in enumerate([0] + arrivals):
        attempts = [t]
        while attempts[-1] < HOURS:
            # First retry soon; thereafter use the app intermittently. Some stop returning.
            if rng.random() < .045:
                break
            gap = rng.choice([1, 4, 12]) if len(attempts) == 1 else rng.choice([8, 24, 48, 72])
            attempts.append(attempts[-1] + gap)
        users.append((t, i > 0 and rng.random() < .65, rng.random(), rng.random(),
                      rng.random(), [(a, rng.random() >= .12) for a in attempts if a < HOURS]))
    # Independent operator willingness draws preserve the same user behavior across policies.
    operator_rng = random.Random(seed + 1000000)
    willingness = [operator_rng.random() for _ in users]
    outages = [set() for _ in range(max(len(OPENS), 1 + sum(v < .05 for v in willingness)))]
    for down in outages:
        for t in range(HOURS):
            if rng.random() < .003:
                down.update(range(t, t + rng.randint(2, 12)))
    return users, outages, willingness


def simulate(world, config):
    users, outages, willingness = world
    count, share, updated, cutoff, common, *organic = config
    opens = OPENS[:count]
    second_seed_ready = 10 * 24
    book = [{r} for r in range(count)]
    known = [set() for _ in users]
    invitation = [None] * len(users)
    first = [None] * len(users)
    events = [[] for _ in range(HOURS)]
    for i, u in enumerate(users):
        for t, online in u[-1]:
            events[t].append((i, online))
    c = Counter()
    recovery = set()
    final_week = set()
    three_days = set()
    for t, attempts in enumerate(events):
        live = {r for r in range(count) if t >= opens[r] and t not in outages[r]}
        if t >= cutoff:
            live.discard(0)
        if common and cutoff <= t < cutoff + 48:
            live.difference_update(range(1, count))
        if share:
            # Scheduled operators start with A; community operators also receive their recruiter's contacts. Introductions require a live known peer.
            # A relay joining after A dies needs an independent introduction to join its component.
            for r in sorted(live):
                book[r].add(0)
                peers = sorted((book[r] & live) - {r})
                if peers and (t == opens[r] or t % 6 == 0):
                    p = peers[(t // 6 + r) % len(peers)]
                    union = book[r] | book[p]
                    book[r].update(union)
                    book[p].update(union)
        for i, online in attempts:
            start, wants_invite, friend_draw, hint_draw, version_draw, _ = users[i]
            if t == start and wants_invite:
                # A shareable contact learned by an existing member; sender needn't be online at redemption.
                friends = [j for j in range(i) if known[j]]
                if friends:
                    friend = friends[int(friend_draw * len(friends))]
                    choices = sorted(known[friend])
                    invitation[i] = choices[int(hint_draw * len(choices))]
            invited = invitation[i] is not None
            cohort = "invited" if invited else "direct"
            if t == start and t >= cutoff:
                c[cohort + "_arrivals"] += 1
            if not online:
                continue
            returning = first[i] is not None and first[i] < cutoff and t >= cutoff
            if returning:
                c["return_sessions"] += 1
            # Starting on day 11, 90% of new installs have a release bundling B too.
            hints = {0} | known[i]
            if updated and start >= second_seed_ready and version_draw < .90 and count >= 2:
                hints.add(1)
            if invited:
                hints.add(invitation[i])
            contacts = hints & live
            if not contacts:
                continue
            reachable = set(contacts)
            if share:
                for r in contacts:
                    reachable.update(book[r] & live)
            known[i].update(reachable)
            if first[i] is None:
                first[i] = t
                if organic and willingness[i] < organic[0]:
                    # An opted-in community member provisions a separate public host after 24h.
                    # Its supplied initial contacts are the ones that person actually discovered.
                    opens.append(t + 24)
                    book.append({count} | known[i])
                    if count == 1:
                        second_seed_ready = max(second_seed_ready, t + 24 + 48)
                    count += 1
                if start >= cutoff:
                    c[cohort + "_joined"] += 1
            if returning:
                recovery.add(i)
                c["return_ok"] += 1
            if t >= cutoff:
                c["connected_sessions"] += 1
                if t >= HOURS - 7 * 24:
                    final_week.add((t // 24, i))
                c["three_possible"] += len(reachable) >= 3
                if t >= HOURS - 7 * 24 and len(reachable) >= 3:
                    three_days.add(t // 24)
    c["joined"] = sum(x is not None for x in first)
    c["three_final_week"] = bool(three_days)
    c["three_daily"] = len(three_days) == 7
    c["returned"] = len(recovery)
    c["active_every_final_day"] = len({day for day, _ in final_week}) == 7
    c["return_users"] = sum(f is not None and f < cutoff and any(t >= cutoff and online for t, online in u[-1])
                            for f, u in zip(first, users))
    assert c["three_possible"] <= c["connected_sessions"] and c["return_ok"] <= c["return_sessions"]
    return c


def summary(runs):
    total = sum(runs, Counter())
    def rate(a, b):
        return round(100 * total[a] / total[b], 1) if total[b] else None
    joined = sorted(x["joined"] for x in runs)
    return dict(joined_median=median(joined), joined_p10_p90=[joined[int((len(joined)-1)*p)] for p in (.1,.9)],
                post_loss_direct_join_pct=rate("direct_joined","direct_arrivals"),
                post_loss_invited_join_pct=rate("invited_joined","invited_arrivals"),
                pre_loss_users_reconnected_pct=rate("returned","return_users"),
                return_session_success_pct=rate("return_ok","return_sessions"),
                three_reachable_pct_of_connected_sessions=rate("three_possible","connected_sessions"),
                active_every_final_day_trials=total["active_every_final_day"],
                three_seen_final_week_trials=total["three_final_week"],
                three_seen_every_final_day_trials=total["three_daily"],
                total_counts=dict(sorted(total.items())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=400)
    parser.add_argument("--seed", type=int, default=2700)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("trials must be positive")
    samples = {s: [] for s in SCENARIOS}
    for seed in range(args.seed, args.seed + args.trials):
        world = population(seed)
        for name, config in SCENARIOS.items():
            samples[name].append(simulate(world, config))
    results = {name: summary(runs) for name, runs in samples.items()}
    for name in ("single_server", "current_single_url"):
        assert not results[name]["total_counts"].get("connected_sessions", 0)
    assert not results["one_surviving_operator"]["total_counts"].get("three_possible", 0)
    out = json.dumps(dict(trials=args.trials, first_seed=args.seed, scenarios=results), indent=2) + "\n"
    if args.output:
        args.output.write_text(out)
    else:
        print(out, end="")
