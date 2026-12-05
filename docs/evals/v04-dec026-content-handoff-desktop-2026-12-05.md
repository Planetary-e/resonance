# DEC-026 desktop handoff opt-in — December 5, 2026

Frozen baseline: a7a11f9 plus the reviewed one-shot handoff 0d5cd80 (cherry-picked
as 2a13521). Use the existing first configured desktop lifecycle, unchanged
assertions and timeouts, with explicit experimental flags only. No campaign or
session is authorized by this control. Runtime selection, transport outcomes and
safe fallback are retained as fixed labels/numeric counts without message,
channel or destination identifiers. Transport outcomes are not registration or
complete byte coverage. Preserve the first failure if the integrated status
barrier waits through P2 rather than making durable P1 promptly visible.

Opt-in requires RESONANCE_EXPERIMENTAL_CONTENT_HANDOFF=1 in the desktop process
and an explicitly enabled relay. The controlled lifecycle sets these only with
RESONANCE_TEST_CONTENT_HANDOFF=1. Ordinary app and fixture behavior remain off.
