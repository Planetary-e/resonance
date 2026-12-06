#!/usr/bin/env python3
"""Conditional arithmetic only; neither sampled TLS nor workload is a qualification."""
import json
from pathlib import Path
x=json.loads(Path(__file__).with_name('control.json').read_text())
assert len(x['rows'])==20 and sum(r['success'] for r in x['rows'])==15
assert all(p['metadataData']['total']==3072 for p in x['pairs'])
# Published fixed-prefix conditional workload:26,974 RPC,997 good denominator.
baseline=1493082966
budget=997*int(1.5*1024*1024)
lo=min(p['dictionaryMarginalStream']['total'] for p in x['pairs'])
hi=max(p['dictionaryMarginalStream']['total'] for p in x['pairs'])
print(json.dumps({'qualified':False,'baselineIncludesDataSocketSetup':True,
 'baselineDataPlusSampledResidual':baseline,'budget':budget,'remainingBeforeMetadata':budget-baseline,
 'sampledMetadataMarginalRange':[lo,hi],
 'scenarios':[{'freshBundles':n,'metadataData':3072*n,
 'sampledTotalRange':[baseline+n*lo,baseline+n*hi],
 'sampledBudgetMarginRange':[budget-baseline-n*hi,budget-baseline-n*lo]}
 for n in [23154,26974]],
 'excludedAdditionalCosts':['public snapshot distribution/refresh','failures/background','unobserved stream suffix','new wire negotiation'],
 'cold23154IsConditionalPublicationContactScopeNotAllFreshPerCall':True},indent=2))
