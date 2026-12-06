#!/usr/bin/env python3
"""Conditional arithmetic only; no empirical hazard or workload success inference."""
import hashlib,json,math
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
IN='docs/handover/2026-12-05/dec026-route-confirmation-offline/result.json'
r=json.loads((ROOT/IN).read_text()); b=r['budget']; n=b['rpcs']; available=b['availableForProofAndAllRemainingCosts']; proof=r['countedBytesPerRpcBeforeTlsIp']
cold=21948; ordinary_retry=10254; retry=cold+ordinary_retry+proof
assert proof==2135 and n==16244 and retry==34337
def binomial_cdf(n,p,k):
 if k<0:return 0.0
 if k>=n:return 1.0
 logs=[math.lgamma(n+1)-math.lgamma(i+1)-math.lgamma(n-i+1)+i*math.log(p)+(n-i)*math.log1p(-p) for i in range(k+1)]
 peak=max(logs)
 return min(1.0,math.exp(peak)*sum(math.exp(value-peak) for value in logs))
scopes=[]
for owners in [16,44,100]:
 for extra_transport in [0,132,512,1024]:
  pairs=15*owners;remaining=available-(proof+extra_transport)*n-pairs*cold
  scopes.append({'ownerClientAgeEpochs':owners,'chargedInitialPairs':pairs,'hypotheticalAdditionalTransportBytesEachRpc':extra_transport,
   'remainingForPreApplicationMismatchRetry':remaining,'maxPaidRetryScenarios':max(0,remaining//retry),
   'expectedHazardFrontierIfIndependent':max(0,remaining//retry)/n,
   'conditionalBudgetProbabilities':[{'assumedMismatchProbability':p,'probabilityMismatchCountFitsRetryAllowance':binomial_cdf(n,p,max(0,remaining//retry)) if remaining>=0 else 0.0}for p in [0.001,0.01,0.03,0.05]]})
occupancy=[]
for draws in [1,2,3,5,10,20]:
 # P(next uniform entry unseen), not an observed cache hit rate.
 occupancy.append({'drawsPerDestinationInOneStableEpoch':draws,'expectedDistinctEntries':3*(1-(2/3)**draws),
  'probabilityNextEntryUnseen':(2/3)**draws,'probabilityAll3Seen':1-3*(2/3)**draws+3*(1/3)**draws})
assert abs(occupancy[2]['expectedDistinctEntries']-19/9)<1e-12
probability=[]
for hazard,retry_success,m in [(0.003,0,1),(0.01,0.9,3),(0.01,0.99,15),(0.05,0.99,5),(0.05,0,5)]:
 per_rpc_failure=hazard*(1-retry_success); logical=(1-per_rpc_failure)**m
 tail=sum(math.comb(1000,k)*logical**k*(1-logical)**(1000-k) for k in range(997,1001))
 probability.append({'assumedIndependentPreApplicationMismatchProbability':hazard,
  'assumedRetrySuccessWithinRemainingOriginalDeadline':retry_success,'assumedPrivateRpcsPerLogicalOperation':m,
  'conditionalLogicalSuccessProbability':logical,'conditionalProbabilityAtLeast997GoodOf1000':tail,
  'expectedMismatchAttemptsInFrozenRpcCount':n*hazard,'expectedAdditionalRetrySpliceBytes':n*hazard*retry})
calendar=[]
for proof_latency in [10,50,100,250,1000]:
 calendar.append({'assumedProofToDispatchElapsedMs':proof_latency,'calendar5sExpiryProbabilityIfPhaseUniform':min(1,proof_latency/5000),
  'originalDeadlineModeCalendarBoundaryPenalty':0})
result={'kind':'baseline-relative-route-confirmation-conditional-review','observedHazardOrLatency':False,'qualification':False,
 'retrySplice':{'coldBundle':cold,'newOrdinaryTwoWssSetupAndPostData':ordinary_retry,'confirmationWsAndCarriers':proof,'sum':retry,
  'condition':'Pre-application mismatch only; one permitted paid recovery, same original identity/reservation and original deadline. All TLS/IP/new policy/witness traffic and second failures still charged separately. Spliced size scenario, not measured new-protocol retry.'},
 'scopeAndRetryEnvelope':scopes,'uniformEntryOccupancy':occupancy,
 'threeDrawExactProbabilities':{'oneEntry':1/9,'twoEntries':2/3,'threeEntries':2/9},
 'hypotheticalSuccessScenarios':probability,'calendarBoundarySensitivity':calendar,
 'logicalTargetPerRpcFailureMaxima':[{ 'privateRpcsPerLogicalOperation':m,'maximumIndependentFinalPerRpcFailureForExpected99_7PercentLogical':1-0.997**(1/m)}for m in [1,3,5,15,45]],
 'limits':['Successful cold recovery is conditional on unchanged local permission/exact configured endpoint/pinned relay identity and valid current admission. Revoked permission, unauthorized endpoint/identity replacement and persistent refusal are not recoverable by arbitrary contact reuse; their retry success is zero until separately authorized state changes.',
 'No empirical independence, hazard, retry success, latency or distribution is supplied by the WSS size/race controls.',
 'Mean expected997 is not a guarantee of997/1000; binomial tail assumes identical independent logical outcomes and is illustrative, not the actual mixed workload.',
 'Uniform independent entry choice is mandatory. A cold draw cannot be redirected to a warm pair, and an age/rebind/permission change creates a new scope. Correlated/active failures can force all misses; no stochastic allowance protects against them.',
 'Calendar5s expiry was an offline experimental restriction, not a binding original property. Selectable original-operation-deadline mode keeps the same byte lengths and the unchanged original active deadline; actual end-to-end expiry/deadline behavior remains unmeasured.',
 'A metadata handshake failure before application send does not refund its frames, sockets or local work. No new application retry/default exists. Once application bytes have been handed off, exact reservation/idempotency and uncertainty rules remain authoritative; previously accepted deposits are never withdrawn.',
 'K3 requires no new authorization under revoked policy after effective cutoff. The baseline race demonstrates application ciphertext can arrive before dispatch admission rejects it; this does not authorize stale application policy or require a new stronger global no-disclosure oracle.'],
 'sourceSha256':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in [IN,'scripts/dec026-route-confirmation-review.py','packages/node/src/private-relay-client.ts','packages/relay/src/server.ts','docs/developers/v0.4-acceptance-kpis.md']}}
print(json.dumps(result,indent=2))
