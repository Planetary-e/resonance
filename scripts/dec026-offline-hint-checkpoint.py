#!/usr/bin/env python3
"""Offline bounded schedule/byte/observer counterexamples, never a protocol run."""
import hashlib,json,math
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
IN='docs/handover/2026-12-05/dec026-offline-hint-checkpoint/frozen-inputs.json'
CODEC='docs/handover/2026-12-05/dec026-offline-envelope-representation/result.json'
SETUP='docs/evals/dec026-wss-setup-control-2026-12-05.json'
source=json.loads((ROOT/IN).read_text());codec=json.loads((ROOT/CODEC).read_text());setup=json.loads((ROOT/SETUP).read_text())
MIB=2**20;GOOD=997;BUDGET=GOOD*MIB;SMALL=31383;POPULATED=47767
PRIVATE_RESIDUAL=10254;DISCOVERY_BUNDLE=21948
DISCOVERY_CONNECTIONS={'entry-contact':7574,'entry-indirect':7435,'destination-contact':6939}
assert sum(DISCOVERY_CONNECTIONS.values())==DISCOVERY_BUNDLE


def response_cost(body):
    bucket=next(b for b in (8192,16384,32768,65536,131072,262144) if body+4<=b)
    # Compact request7,003+forward7,402; unmodified raw response padding,
    # 16B AEAD +269B legacy metadata+12B carrier on each physical hop.
    return {'requestBothHops':14405,'responseBucket':bucket,'responseEachHop':bucket+297,
            'oneRelayData':14405+2*(bucket+297)}


def plan(N,mode='hint',candidates=0,invalid=False,cold=False,owned_bad=False):
    assert 1<=N<=64 and 0<=candidates<=N
    if mode=='hint' and N==1:return {'pages':0,'ordinaryFetches':5,'fallback':False,'claim':'ordinary-only'}
    fallback=invalid or cold or owned_bad
    return {'pages':5,'ordinaryFetches':5*(N if fallback else candidates if mode=='hint' else 0),
            'fallback':fallback,'claim':'unknown-until-original-fetch' if fallback else 'original-record-verification-required' if mode=='full' else 'no-owned-hint-is-not-an-ACK'}


def row_cost(profile,kind,capacity,owner_direct=False):
    base=next(p for p in codec['mailboxMix'] if p['pairs']==profile['pairs'])
    old=next(c for c in base['costs'] if c['format']=='compact')
    original_rpc=sum(base['counts'].values());cold=[s for s in profile['statuses'] if s['cold']]
    removed_empty=profile['emptyFetches'];target_rpc=334*5;target_data=target_rpc*SMALL
    if kind=='global-checkpoint':
        page_rpc=334*5;data=old['countedDataBytes']+target_data+page_rpc*SMALL
        rpc=original_rpc+target_rpc+page_rpc
        return {'kind':kind,'capacity':0,'dataBytes':data,'privateRPCs':rpc,'dataMargin':BUDGET-data,
                'reason':'Every successful mailbox deposit changes all5global roots, so requester scans cannot be removed.'}
    if kind=='hint':
        body=next(x['pagePlaintextBytes'] for x in source['pageSizes'] if x['capacity']==capacity)
        one=response_cost(body);page_rpc=334*5
        fallback_rpc=sum(5*s['N'] for s in cold)
        data=old['countedDataBytes']-removed_empty*SMALL+page_rpc*one['oneRelayData']+fallback_rpc*SMALL+target_data
        rpc=original_rpc-removed_empty+page_rpc+fallback_rpc+target_rpc
    else:
        a=source['fullPayloadAssumptions'];body=next(x['bodyBytes'] for x in a['sizes'] if x['capacity']==capacity)
        one=response_cost(body);page_rpc=(1 if owner_direct else 2)*334*5
        fallback_requester=sum(5*s['N'] for s in cold);fallback_owner=0 if owner_direct else 5*len(cold)
        fallback_rpc=fallback_requester+fallback_owner
        data=old['countedDataBytes']-removed_empty*SMALL-(0 if owner_direct else 334*5*POPULATED)+page_rpc*one['oneRelayData']+fallback_requester*SMALL+fallback_owner*POPULATED+target_data
        rpc=original_rpc-removed_empty-(0 if owner_direct else 334*5)+page_rpc+fallback_rpc+target_rpc
    private=rpc*PRIVATE_RESIDUAL
    row={'kind':kind,'ownerN1OrdinaryUpfront':owner_direct,'capacity':capacity,'pageCost':one,'pageBodyBytesScenario':body,'pageRPCs':page_rpc,
         'coldFallbackRPCs':fallback_rpc,'privateRPCs':rpc,'dataBytes':data,'dataMargin':BUDGET-data,
         'privateTwoWssResidualScenario':private,'marginAfterPrivateResidual':BUDGET-data-private,
         'coldDiscoveryContextWarning':'Publication scope is one processPublication call+destination+entry, not one unique publication. Page scopes are unimplemented. Counts below are sensitivity, not call-count bounds.',
         'scenarios':[]}
    # Include requester page namespaces separately. Owner uses existing publication
    # scopes under hint policy; full-page owner namespace adds another pair scope.
    contexts=5*(334+2*profile['pairs']+(profile['pairs'] if kind=='hint' or owner_direct else 2*profile['pairs']))
    warm=[s for s in profile['statuses'] if not s['cold']]
    worst=sorted(warm,key=lambda s:s['N'],reverse=True)
    for multiplier in (1,19/9,3):
        bundles=math.ceil(contexts*multiplier)
        for reserve_mib in (0,50,100):
            margin=BUDGET-data-private-bundles*DISCOVERY_BUNDLE-reserve_mib*MIB
            extra=0;fallbacks=0
            for s in worst:
                # Already paid pages; full fallback keeps5independent requester
                # reads. Full-page mode additionally restores owner5body reads.
                cost=5*s['N']*(SMALL+PRIVATE_RESIDUAL)
                if kind=='full' and not owner_direct:cost+=5*(POPULATED+PRIVATE_RESIDUAL)
                if extra+cost>max(0,margin):break
                extra+=cost;fallbacks+=1
            row['scenarios'].append({'coldDiscoveryMultiplier':multiplier,'coldBundlesScenario':bundles,'reserveMiB':reserve_mib,
                'totalStreamScenario':BUDGET-margin,'marginBytes':margin,'arithmeticFits':margin>=0,
                'maxAdditionalWarmFallbackStatusesWorstResidentOrder':fallbacks,
                'fullFallbackFrontierRemainderBytes':margin-extra if margin>=0 else margin,
                'maxAdditionalSingleCandidateFalsePositiveScopes':max(0,margin)//(5*(SMALL+PRIVATE_RESIDUAL)) if kind=='hint' else 0,
                'maxExtraExactDepositAttemptsWithFreshDiscovery':max(0,margin)//(82583+PRIVATE_RESIDUAL+DISCOVERY_BUNDLE),
                'qualificationPass':False})
    frontier=max(0,BUDGET-data-private-100*MIB)
    row['uncertaintyWith100MiBOtherReserve']={
        'maximumTotalColdDiscoveryBundles':frontier//DISCOVERY_BUNDLE,
        'maximumWorstCostIndividualDiscoveryOpens':frontier//max(DISCOVERY_CONNECTIONS.values()),
        'perDiscoveryConnectionCosts':DISCOVERY_CONNECTIONS,
        'note':'These maxima are mutually exclusive frontiers, not additive allowances. Discovery attempts, retries and every additional run consume the same margin.'}
    row['newPublicationCursorSensitivity']={'additionalPublications':334,'smallSeedRPCs':5*334,'additionalDataBytes':5*334*SMALL,'additionalPrivateResidualBytes':5*334*PRIVATE_RESIDUAL,'additionalFreshDiscoveryBytesIfNoSharedScope':5*334*DISCOVERY_BUNDLE,'condition':'Conservative +5smallRPC/newpub unless atomic durable birth-key registration before remote admission and per-key cursor commit serialization are established. Separate sensitivity; not an observed scan count.'}
    for scenario in row['scenarios']:
        scenario['marginAfterNewPublicationSeedSensitivity']=scenario['marginBytes']-5*334*(SMALL+PRIVATE_RESIDUAL)
    if kind=='full':
        per_front=[]
        for bad_fronts in range(1,6):
            allowance=max(0,row['scenarios'][2]['marginBytes']) # multiplier1 +100MiB other reserve.
            used=0;count=0
            for status in worst:
                cost=bad_fronts*status['N']*(SMALL+PRIVATE_RESIDUAL)
                if used+cost>allowance:break
                used+=cost;count+=1
            per_front.append({'badFronts':bad_fronts,'maxAdditionalWarmRequesterFallbackStatusesWorstResidentOrder':count,'remainingBytes':allowance-used,
              'condition':'Only invalid/gapped/missing front scopes need oldNreads; all other4/3/etc pages must independently authenticate complete coverage. Permanently missing front remains unknown.'})
        row['perFrontRecoveryFrontierAtOneColdMultiplierAnd100MiBReserve']=per_front
    pub_routes=5*(334+2*profile['pairs']);nonpub=rpc-3*pub_routes
    row['publicationOnlyContactReuseSourceScenario']=[{'publicationScopeCallsAssumed':334+2*profile['pairs'],'publicationDistinctEntryFactor':factor,
      'coldBundles':math.ceil(nonpub+factor*pub_routes),
      'marginBeforeAllOtherReserve':BUDGET-data-private-math.ceil(nonpub+factor*pub_routes)*DISCOVERY_BUNDLE,
      'warning':'One call/publication is optimistic; additional scheduled/manual/retrycalls cost more. Nonpublication/newpageRPCs use unscoped freshcontacts, not inherited publication scopes.'}for factor in (1,19/9,3)]
    # Retain exact all-fallback negative, with no free attempts/absent frames.
    full_rpc=sum(5*s['N'] for s in warm);full_data=full_rpc*SMALL
    if kind=='full' and not owner_direct:full_rpc+=5*len(warm);full_data+=5*len(warm)*POPULATED
    row['allWarmStatusesFallback']={'additionalRPCs':full_rpc,'additionalDataBytes':full_data,
        'dataTotal':data+full_data,'dataMargin':BUDGET-data-full_data,
        'marginAfterPrivateResidualBeforeAnyDiscovery':BUDGET-data-full_data-private-full_rpc*PRIVATE_RESIDUAL}
    return row


def entry_view(N,mode,case):
    # Abstract exact event-count/bucket probe. Timings are fixed public stage
    # slots, not calibrated packet timing. ACK phase is always included.
    if mode=='baseline':
        return {'reads':5*N,'pageReads':0,'smallResponses':5*N-(5 if case=='positive' else 0),'largeResponses':5 if case=='positive' else 0,'ACKs':1 if case=='positive' else 0}
    if mode=='hint':
        R=1 if case in ('positive','false-owned') else N if case=='missing' else 0
        return {'reads':5*R,'pageReads':5,'smallResponses':5*R-(5 if case=='positive' else 0),'largeResponses':5 if case=='positive' else 0,'ACKs':1 if case=='positive' else 0}
    return {'reads':5*N if case in ('missing','false-owned') else 0,'pageReads':5,'smallResponses':5*N if case in ('missing','false-owned') else 0,'largeResponses':0,'ACKs':1 if case=='positive' else 0}


def completeness_controls():
    def consume(fronts,N=17,eligible=True,new_key=False,deadline_ms=10000):
        if deadline_ms<=0:return {'boundedFailure':True,'ACKs':0,'delivered':[],'fallbackFetches':0}
        bad=len(fronts)!=5 or any(not f.get('signed') or not f.get('fresh') or not f.get('covers') or f.get('oversize') for f in fronts)
        owned=[m for f in fronts for m in f.get('owned',[])]
        bad=bad or any(not m.get('originalValid') for m in owned)
        delivered=sorted({m['id'] for m in owned if m.get('originalValid')}) if eligible else []
        return {'boundedFailure':False,'ACKs':len(delivered),'delivered':delivered,'fallbackFetches':5*N if bad else 5 if new_key else 0,'complete':not bad and not new_key}
    good=lambda owned=[]:{'signed':True,'fresh':True,'covers':True,'owned':owned}
    empty=[good()for _ in range(5)]
    real={'id':1,'originalValid':True}
    positives=[good([real]),good([{'id':2,'originalValid':True}]),good(),good(),good()]
    assert consume(positives)['delivered']==[1,2]
    assert consume([good([real])]+[good()for _ in range(4)])['delivered']==[1]
    assert consume([good([real])for _ in range(5)])['ACKs']==1
    assert consume([good()for _ in range(5)])['complete'] # authorship/freshness model, no honestomission proof.
    checked=['all5independentfrontunion','onecompleteholderpositive','exact-canonical-replica-duplicateACKonce','allmalicioussignedempty-not-detectable']
    for flag in ('signed','fresh','covers','oversize'):
        altered=[good()for _ in range(5)];altered[2][flag]=False if flag!='oversize' else True
        assert consume(altered)['fallbackFetches']==85;checked.append('bad-'+flag+'-requires-old85reads')
    assert consume(empty[:-1])['fallbackFetches']==85
    assert consume([good([{'id':3,'originalValid':False}])]+[good()for _ in range(4)])['ACKs']==0
    assert consume([good([real])for _ in range(5)],eligible=False)['ACKs']==0
    assert consume(empty,new_key=True)['fallbackFetches']==5
    assert consume(positives,deadline_ms=0)['boundedFailure'] and consume(positives,deadline_ms=0)['ACKs']==0
    checked+=['missingfront-noquorumempty','invalidoriginal-noACK','retiredgeneration-noACK','newkey-seed5','originaldeadline-noreset']
    return checked

def observer_tests():
    quiet=entry_view(17,'baseline','quiet');false=entry_view(17,'baseline','false-owned')
    assert quiet==false and quiet['ACKs']==0
    assert entry_view(17,'hint','quiet')!=entry_view(17,'hint','false-owned')
    assert entry_view(17,'full','quiet')=={**entry_view(17,'full','positive'),'ACKs':0}
    assert entry_view(17,'baseline','positive')!=quiet # original positive already leaks via reply bucket+ACK.
    assert entry_view(17,'full','quiet')!=entry_view(17,'full','missing')
    return {'baselineQuietAndFalseOwnedEqual':True,'hintFalseOwnedChangesReadCountWithoutACK':True,
        'fullPageValidQuietAndPositiveReadSchedulesEqual':True,'positiveACKAlreadyDistinguishesBaseline':True,
        'fullPageFailureFallbackStillChangesCadence':True,
        'views':{mode:{case:entry_view(17,mode,case) for case in ('quiet','positive','false-owned','missing')} for mode in ('baseline','hint','full')},
        'scope':'Exact abstract paired local views only. False-owned means a fresh signed decryptable hint without a valid original deposit. No attribution of extra target knowledge or whole-systemK6/AUC pass is inferred.'}


def controls():
    checked=[]
    for N in (1,5,17):
        assert plan(N,'hint',0)['ordinaryFetches']==(5 if N==1 else 0)
        for candidates in (0,1,N):
            p=plan(N,'hint',candidates)
            if N>1:assert p['ordinaryFetches']==5*candidates
        for reason in ('invalid','cold','owned_bad'):
            if N>1:assert plan(N,'hint',**{reason:True})['ordinaryFetches']==5*N
            assert plan(N,'full',**{reason:True})['ordinaryFetches']==5*N
        checked.append('N'+str(N)+' normal/union/cold/bad/missing-old-fallback')
    assert plan(17,'hint',1)['ordinaryFetches']==5 # any older resident key, not newest only.
    assert plan(17,'full',0)['ordinaryFetches']==0
    for n in (1,2,3):assert response_cost(n*(10240+72)+96)['responseBucket']==(16384 if n==1 else 32768)
    assert GOOD==math.ceil(1002*.995)
    return checked

profiles=[]
for p in source['profiles']:
    profiles.append({'allocation':p['allocation'],'pairs':p['pairs'],'statusCount':len(p['statuses']),
        'residentSum':sum(s['N'] for s in p['statuses']),'coldStatuses':sum(s['cold'] for s in p['statuses']),
        'cases':[row_cost(p,'global-checkpoint',0)]+[row_cost(p,'hint',C) for C in (16,64,256)]+[row_cost(p,'full',C,owner_direct) for C in (1,2,3,4,8) for owner_direct in (True,False)]})

# Exact source batch-mix counterfactual, not observed per-front journal epochs.
batches=[sum(i%3==2 for i in range(start,min(1002,start+8))) for start in range(0,1002,8)]
assert sum(batches)==334
coverage=[]
for C in (1,2,3,4,8):
    coverage.append({'capacity':C,'burstBatchBarrier':{'batchesWithMailbox':sum(n>0 for n in batches),
       'overflowBatches':sum(n>C for n in batches),'mailboxStatusesInOverflowBatches':sum(n for n in batches if n>C),
       'condition':'All new deposits in each8operation sourcebatch precede its page reads; prior cursor gap/ACK/retained work may only worsen. This is a permissible ordering, not a measured page timing trace.'},
       'allReplicaACKMaintenanceSensitivity':{'extraACKRPCsPerMailbox':4,'extraACKRPCsFor334':1336,'extraDataBytes':1336*SMALL,'extraPrivateResidualBytes':1336*PRIVATE_RESIDUAL,'extraFreshDiscoveryBytes':1336*DISCOVERY_BUNDLE,'condition':'Counterfactual only; all5ACKsuccess and boundedremotedrain are not baselinegood conditions. No shared maintenance contact scope assumed.'},
       'globalPendingSnapshotWithoutFurtherReplicaDrain':{'firstGuaranteedOverflowDeposit':(5*C)//4+1,
       'subsequentPotentiallyAffectedMailboxStatuses':334-(5*C)//4,
       'proof':'Each logical deposit stores5copies; the baseline one successful recipientACK removes at most1copy.4j>5C forces at leastone front overC if no expiry/withdraw/further drains. Do not equate this with measured retention.'},
       'nominalNextFreeActualOverflowRate':None,'actualPerFrontEpochTraceAvailable':False,
       'neededMeasurement':'For each5front page: requested watermark, covered interval, payload count/bytes, missing/overflow/stale flag, and sender original deadline; numeric aggregates only.'})

journal_gaps=[]
for workers in (2,8):
    used={};seen={};previous_batch={};gaps=[];interval_bounds=[];cold=0;global_writes=0
    batch_counts=[sum(i%3==2 for i in range(start,min(1002,start+workers)))for start in range(0,1002,workers)]
    for start in range(0,1002,workers):
        batch=list(range(start,min(1002,start+workers)));global_writes+=sum(i%3==2 for i in batch)
        for worker,i in enumerate(batch):
            pair=used.get(worker,0)//48
            if i%3==2:
                key=(worker,pair)
                if key in seen:
                    gaps.append(global_writes-seen[key])
                    old=previous_batch[key];current=start//workers;middle=sum(batch_counts[old+1:current])
                    interval_bounds.append({'minimum':middle+1,'maximum':batch_counts[old]-1+middle+batch_counts[current]})
                else:cold+=1
                seen[key]=global_writes;previous_batch[key]=start//workers
            used[worker]=used.get(worker,0)+1
    histogram={str(n):gaps.count(n) for n in sorted(set(gaps))}
    journal_gaps.append({'workers':workers,'sourceAssignment': 'exact burstbatch worker allocation' if workers==8 else 'hypothetical balanced nominalstride2; actual nextfree unmeasured',
      'coldStatuses':cold,'warmStatuses':len(gaps),'gapHistogram':histogram,
      'capacities':[{'capacity':C,'warmGapsExceedingCapacity':sum(n>C for n in gaps),'guaranteedOverflowForAllWithinBatchOrders':sum(x['minimum']>C for x in interval_bounds),'possibleOverflowWithinBatchOrders':sum(x['maximum']>C for x in interval_bounds)}for C in (1,2,3,4,8,10,12)],
      'intrabatchOrderIndependentGapBounds':{'minimum':min(x['minimum']for x in interval_bounds),'maximum':max(x['maximum']for x in interval_bounds)},
      'condition':'Only334explicit requesterstatus visits. Histogram assumes batch-endreads; minimum/maximum bounds are independent of withinbatchorder with canonicalsuccessful5replica writes. The priorcursor must be valid; failedcoverage can widen gaps further. Extra backgroundreads cost paid traffic/CPU.'})
assert journal_gaps[0]['gapHistogram']=={'2':312}
assert journal_gaps[1]['gapHistogram']=={'6':1,'8':309}

per_front_recovery=[]
for N in (1,5,17):
  for bad in range(1,6):
    calls=5+bad*N
    per_front_recovery.append({'N':N,'badFronts':bad,'pageRPCs':5,'oldFallbackRPCs':bad*N,
      'requesterDataC3':402675+bad*N*SMALL,'requesterPrivateResidual':calls*PRIVATE_RESIDUAL,
      'freshEntryCharges':3*calls,'fitsEmptyEntryAggregate':3*calls<=180,
      'fullMailboxIncludingOther21RPCFreshFitsEmptyAggregate':3*(21+calls)<=180,
      'sequentialPublicationWaves':1+N,'meanServiceCeilingInOriginal10sMs':10000/(1+N),
      'bounded5ConcurrencyBestCaseWaves':1+math.ceil(bad*N/5),
      'note':'Bestcase concurrency is a separate scheduling counterfactual, not an implementedlatency guarantee. Original ACK rules unchanged; unresolved permanentlymissing scopes cannot certifyempty.'})

# Gate and deadline necessary conditions; no deadline reset or threshold change.
gates=[]
for N in (1,5,17):
    requester_rpc=5+5*N
    gates.append({'N':N,'fallbackRequesterRPCs':requester_rpc,'freshEntryCharges':3*requester_rpc,
        'idealContactReuseEntryCharges':requester_rpc,'emptyThreeEntryWindowCapacity':180,
        'freshFitsNecessaryAggregate':3*requester_rpc<=180,
        'nominalTwoFullMailboxRPCsIncludingForeground':2*(21+requester_rpc),
        'twoCachedMailboxFitsEmptyAggregate':2*(21+requester_rpc)<=180,
        'requesterSequentialWaves':1+N,'originalRequesterNoPageWaves':N,'requesterMeanServiceCeilingAt10sMs':10000/(1+N),
        'fullMailboxWarmWaves':6,'fullMailboxColdN1OrdinaryOwnerWaves':6+N,'fullMailboxColdBothReaderFallbackWaves':7+N,
        'coldMeanServiceCeilingAt10sMs':10000/(7+N),
        'p95Warm6sUniformWaveCeilingMs':1000,'observedGateScope':'Separate frozenfollowup requesteroffline-ack-fetch incarnation4; not an observedpagefailure',
        'observedSeparateDesktopGateRetryAfterMs':49550,'observedRetryExceeds10s':True,
        'saturatedAtStartResult':'Fixed window retryAfter>=60001ms exceeds unchanged10000ms operation deadline; return bounded non-good, no empty/ACK success.'})

out={'schemaVersion':1,'kind':'offline-bounded-page-and-checkpoint-schedule','networkConnections':0,'productionChanges':0,
    'qualifiedCoverage':False,'k6Qualified':False,'defaultActivation':False,'minimumGood':GOOD,'budgetBytes':BUDGET,
    'measuredControlSplice':{'privateTwoWssSetupAndPostDataBytes':PRIVATE_RESIDUAL,'threeDiscoveryConnectionBytes':DISCOVERY_BUNDLE,
      'warning':'Spliced from one real empty-search stream control; not measured page TLS/packet overhead. Packet/IP/local/application growth uses explicit remaining reserve.'},
    'tests':controls(),'completenessControls':completeness_controls(),'observerComparison':observer_tests(),'profiles':profiles,'fullPageCoverage':coverage,'perFrontRecovery':per_front_recovery,'explicitStatusJournalGaps':journal_gaps,'gateAndDeadlineNecessaryConditions':gates,
    'fullPageGeometry':source['fullPayloadAssumptions'],'fixedThreeC3PagesPerFront':{'coveredSlots':9,'fiveRelayDataPerStatus':3*402675,'pageRPCsPerStatus':15,'privateResidualPerStatus':15*PRIVATE_RESIDUAL,'incrementalDataVersusOneC8':3*402675-1385715,'incrementalPrivateResidualVersusOneC8':10*PRIVATE_RESIDUAL,'condition':'All3pages must authenticate one complete snapshot/coveragechain; always3pages, no unboundedconditionalpagination.'},
    'outcomeContract':['Never replace5independent replicas with quorum/onefront; union all5pages and run originaldeposit parsing/signatures/admission and durable ACK logic.',
      'Cold/newkey/missing/stale/mixed/lag/rollback/overflow/invalidownedpayload requires old5Nfetch or explicit original-deadline failure, never successful empty.',
      'Exact replicated canonicaldeposits may share originalACK work; linked/refreshed deposits keep their distinct originalACKbindings even if logicalinbox deduplicates.',
      'An owned hint is not a valid deposit or application success. Original send/receipt/ACK outcomes remain authoritative.',
      'Every old resident key is checked; no latest-only lookup, unsolicited-discovery omission, count-dependent pagecap, hidden retry, or new deadline.',
      'Eligibility/activegeneration/freshadmission/outboxcutoff are rechecked before accepting originalpayload and ACK; durable receive precedesACK. Withdrawing/retiringkey is not permission to process latercachedpage.',
      'Pages cached by unrelated readers before retirement expand encryptedcopy availability after retirement; mailboxcrypto alone does not establish unchanged post-retirement retrievability.',
      'Newpub/key/rebounddestination after keysnapshot cannot inherit a cursor beyond unseenadmission; use chargedseedscan or prove atomic durable birth-key/cursorserialization.',
      'Full pages carry all fixed slots/cover unconditionally. Public capacity1or2 is pinned, never selected by observed arrivals.',
      'Watermarks advance only with complete5front coverage and durable processing; old replica-only deposits and cold restart cannot be erased by a newestglobal cursor.',
      'A fresh signature/nonce proves response authorship/freshness, not honest completeness. Malicious omission remains baseline availability weakness; no new storage-honesty proof assumed.'],
    'limits':['Globalcheckpoint root changes with unrelated depositor traffic, so it cannot certify requester-specific emptiness.',
      'N1ordinary upfront selection can save page costs; actual all-reader/background visit counts are not measured by334requesterstatuses.',
      'Cryptographic keyprivacy/cover indistinguishability, common-snapshot atomicity/journalcoverage, fullpage binary framing and bounded CPU/I/O are unimplemented/unqualified.',
      'Positive byte margins depend on explicit cold-contact/run/fallback counts. Publication contact scope is percall, not perunique publication; page cache is not implemented.',
      'No actual page epoch trace exists for nominal/burst; exact source batch counterfactuals and retention negatives are not claimed observed overflow frequencies.',
      'JointACK view already reveals positive target in baseline. New quiet/fault cadence differences require an incremental observer evaluation; historicalwholeK6 failure is separate.'],
    'inputs':[{'path':p,'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest()} for p in (IN,CODEC,SETUP,'scripts/dec026-offline-hint-checkpoint.py','packages/eval/src/client-held-integrated-resources.ts','packages/eval/src/client-held-integrated-fixtures.ts','packages/node/src/client-held-runtime.ts','packages/relay/src/mailbox-generation-store.ts','docs/handover/2026-12-05/dec026-content-handoff-desktop/followup-observation.json')]}
print(json.dumps(out,indent=2))
