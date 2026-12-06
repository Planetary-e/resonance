#!/usr/bin/env python3
"""Offline public-shard/recipient-selector comparison; no runtime or network."""
import collections,hashlib,json,math,statistics
if not __debug__:raise RuntimeError('Offline study requires assertions enabled')
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
IN='docs/handover/2026-12-05/dec026-offline-hint-checkpoint/frozen-inputs.json'
CODEC='docs/handover/2026-12-05/dec026-offline-envelope-representation/result.json'
inputs=json.loads((ROOT/IN).read_text());codec=json.loads((ROOT/CODEC).read_text())
MIB=2**20;BUDGET=997*MIB;SMALL=31383;PRIVATE=10254
COST={1:47767,2:80535,3:80535,4:146071,8:277143,12:277143,10:80535,11:80535}


def schedule(workers):
    jobs=collections.Counter();pubs={};events=[];statuses=[]
    for start in range(0,1002,workers):
        batch=[]
        for worker,i in enumerate(range(start,min(1002,start+workers))):
            pair=jobs[worker]//48;key=(worker,pair);pubs.setdefault(key,1)
            if i%3==0:pubs[key]+=1
            if i%3==2:events.append((worker,pair));batch.append({'reader':key,'N':pubs[key],'sequence':i})
            jobs[worker]+=1
        for row in batch:statuses.append({**row,'end':len(events)})
    return events,statuses


def bucket(seed,key,S):
    # Synthetic honest-key placement only; not retained actual publication IDs.
    raw=hashlib.sha256((str(seed)+':'+str(key)).encode()).digest()
    return int.from_bytes(raw,'big')%S


def cost_case(events,statuses,S,C,threshold,seed,partial,hot=False):
    owned={};checkpoint={};data=0;rpc=0;page_status=0;fallback_status=0;fallback_keys=0;cold=0
    for row in statuses:
        key=row['reader'];N=row['N']
        if N<threshold:
            data+=5*N*SMALL;rpc+=5*N;continue
        page_status+=1;data+=5*S*COST[C];rpc+=5*S
        if key not in checkpoint:
            cold+=1;bad=N
        else:
            dirty=events[checkpoint[key]:row['end']]
            load=collections.Counter(0 if hot else bucket(seed,('owner',w,p),S)for w,p in dirty)
            bad_shards={s for s,n in load.items()if n>C}
            if partial:
                shards=[0 if hot else bucket(seed,('requester',*key,i),S)for i in range(N)]
                bad=sum(s in bad_shards for s in shards)
            else:bad=N if bad_shards else 0
            if bad:fallback_status+=1
        fallback_keys+=bad;data+=5*bad*SMALL;rpc+=5*bad
        # Any missing coverage is recovered by the original scoped full reads
        # before cursor advancement. This presumes success inside originaldeadline.
        checkpoint[key]=row['end']
    return {'requesterData':data,'requesterRPCs':rpc,'requesterStreamScenario':data+rpc*PRIVATE,
            'pageStatuses':page_status,'coldSeeds':cold,'warmFallbackStatuses':fallback_status,'fallbackResidentScopes':fallback_keys}


def base(profile):
    m=next(x for x in codec['mailboxMix']if x['pairs']==profile['pairs']);c=next(x for x in m['costs']if x['format']=='compact')
    data=c['countedDataBytes']-profile['emptyFetches']*SMALL+1670*SMALL
    rpc=sum(m['counts'].values())-profile['emptyFetches']+1670
    return data+rpc*PRIVATE


results=[]
for workers in (2,8):
    profile=next(x for x in inputs['profiles']if x['pairs']==(22 if workers==2 else 24))
    events,statuses=schedule(workers)
    assert len(statuses)==334 and sum(x['N']*5 for x in statuses)==profile['emptyFetches']
    fixed=base(profile)
    options=[]
    for S in (1,2,4,8,16):
      for C in (1,3):
       for threshold in (S+1,max(S+1,4),max(S+1,8),max(S+1,12),18):
        if any(x['S']==S and x['C']==C and x['threshold']==threshold for x in options):continue
        for partial in (False,True):
            samples=[cost_case(events,statuses,S,C,threshold,seed,partial)for seed in range(64)]
            totals=[fixed+x['requesterStreamScenario']for x in samples]
            hot=cost_case(events,statuses,S,C,threshold,0,partial,True)
            options.append({'S':S,'C':C,'threshold':threshold,'partialShardRecovery':partial,
              'uniformHonestPlacementScenarios':64,'minimumOptimisticStream':min(totals),'medianOptimisticStream':statistics.median(totals),
              'maximumOptimisticStream':max(totals),'medianMarginBeforeAllDiscoveryAndOtherCosts':BUDGET-statistics.median(totals),
              'medianWarmFallbackStatuses':statistics.median(x['warmFallbackStatuses']for x in samples),
              'hotShardLegalKeyPlacementStream':fixed+hot['requesterStreamScenario'],
              'hotShardWarmFallbackStatuses':hot['warmFallbackStatuses']})
    best=min(options,key=lambda x:x['medianOptimisticStream'])
    # Also optimally choose first globalC12seed per pair; this is a lower bound
    # giving all discovery/retries/newkeys/local/background zero cost.
    groups={}
    for row in statuses:groups.setdefault(row['reader'],[]).append(row['N'])
    globalcost=0;transitions=collections.Counter()
    page=5*(COST[12]+PRIVATE)
    for Ns in groups.values():
        choices=[(sum(5*N*(SMALL+PRIVATE)for N in Ns),'ordinary')]
        for i,N in enumerate(Ns):choices.append((sum(5*n*(SMALL+PRIVATE)for n in Ns[:i+1])+(len(Ns)-i)*page,N))
        val,first=min(choices,key=lambda x:x[0]);globalcost+=val;transitions[str(first)]+=1
    # Ideal selector's private result ignores unrelated writes without disclosing
    # a recipient set; overwrite all warm fallback. Cold seeds stay paid.
    # Use known policyC1 lower scenario from the committed model's exact counts.
    h=json.loads((ROOT/'docs/handover/2026-12-05/dec026-offline-hint-checkpoint/result.json').read_text())
    prior=next(p for p in h['profiles']if p['pairs']==profile['pairs'])
    ideal=next(x for x in prior['cases']if x['kind']=='hint'and x['capacity']==64)
    results.append({'workers':workers,'source': 'exact burstbatchassignment'if workers==8 else 'hypothetical balanced nominalstride2',
       'knownRequesterStatuses':334,'ordinaryOptimisticStream':fixed+sum(5*x['N']*(SMALL+PRIVATE)for x in statuses),
       'publicHashShardCases':options,'bestSeededPublicShardCase':best,
       'globallyAdaptiveNOnlyC12LowerBound':{'minimumDataPlusPrivateResidual':fixed+globalcost,'margin':BUDGET-fixed-globalcost,'firstSeedResidentCountsByPair':dict(transitions)},
       'idealObliviousOwnSetOracleLowerCase':{'dataBytes':ideal['dataBytes'],'privateRPCs':ideal['privateRPCs'],
          'zeroQueryAndProofOverhead':True,'marginBeforeAnyDiscoveryAndOther':BUDGET-ideal['dataBytes']-ideal['privateTwoWssResidualScenario'],
          'publicationOnlyReuseMinimumBundles':ideal['publicationOnlyContactReuseSourceScenario'][0]['coldBundles'],
          'publicationOnlyReuseMarginBeforeAllOther':ideal['publicationOnlyContactReuseSourceScenario'][0]['marginBeforeAllOtherReserve'],
          'newAuthAndObliviousComputationImplemented':False}})

coded_input_path='docs/handover/2026-12-05/dec026-offline-sharded-pages/coded-inputs.json'
coded_inputs=json.loads((ROOT/coded_input_path).read_text())
assert next(x['compactFiveRelayBothHopData']for x in coded_inputs['sizes']if x['capacity']==10)==402675
assert next(x['compactFiveRelayBothHopData']for x in coded_inputs['sizes']if x['capacity']==11)==402675
coded_cases=[]
for workers in (2,8):
    profile=next(x for x in inputs['profiles']if x['pairs']==(22 if workers==2 else 24))
    events,statuses=schedule(workers)
    point=cost_case(events,statuses,1,11,2,0,False)
    assert point['warmFallbackStatuses']==0 # batchend canonicalpoint, not realjournalproof.
    fixed=base(profile);prior=json.loads((ROOT/'docs/handover/2026-12-05/dec026-offline-hint-checkpoint/result.json').read_text())
    old=next(x for x in prior['profiles']if x['pairs']==profile['pairs'])
    bound=next(x for x in old['cases']if x['kind']=='full'and x['capacity']==3 and x['ownerN1OrdinaryUpfront'])
    coded_cases.append({'workers':workers,'capacity':11,'requesterGeometry':point,
        'dataPlusPrivateResidual':fixed+point['requesterStreamScenario'],'marginBeforeAllDiscoveryAndOther':BUDGET-fixed-point['requesterStreamScenario'],
        'priorConservativeAll334RequesterPageCostFrontiers':bound,
        'newLocalPublicationBirthProof':'May remove334×5seed sensitivity only after durable pre-admission registry/cursor serialization and rosterCAS; coldpair/import/oldkey/rebind/unknownfront cuts remain seeds.',
        'counts':'N1ordinary upfront including requester; allolderkeys trialopened; originalowner delivery/ACK retained.',
        'coverage':'C11covers sourcecanonical6..10deposit intervals, but not unmeasuredbackground/retries/partial-source groups or dishonest omissions.'})
# An ideal private own-set selector plus two coded slots fits the8KiBresponse
# tier; it is an optimistic point, not an implemented auth/PIR protocol.
for profile in results:
    ideal=profile['idealObliviousOwnSetOracleLowerCase'];saved=334*(238835-156915)
    ideal['codedTwoOwnSlotsOptimisticPoint']={'fiveRelayData':156915,'savedDataVersusUncodedOwnSlotPoint':saved,
        'publicationOnlyReuseMarginBeforeAllOther':ideal['publicationOnlyReuseMarginBeforeAllOther']+saved,
        'zeroQueryAndProofBytes':True,'existingAuthorizationSolved':False,'moreThanTwoOwnedRecordsRequiresPaidFallback':True}
# Broadcast can only save upstream body copies under a NEW cacheable freshness
# and admission contract. Existing one-use responsekey/readnonce cannot be reused.
counts=collections.Counter(sum(i%3==2 for i in range(start,min(1002,start+8)))for start in range(0,1002,8))
upstream=5*131369
ideal_saved=(334-sum(counts.values()))*upstream
expected_groups=sum(n*(3*(1-(2/3)**k))for k,n in counts.items())
expected_saved=(334-expected_groups)*upstream
broadcast={'idealOneEntryPublicBatchSavedData':ideal_saved,'unchangedThreeEntryRandomChoiceExpectedSavedData':expected_saved,
  'broadcastAllThreeEntriesExtraUpstreamData':(3*sum(counts.values())-334)*upstream,
  'currentProtocolCanReuseClientResponseKeyOrNonce':False,'freshAdmissionRPCsAreNotWaived':True,
  'nodePrivateResidualStillCharged':True,'newAuthorizationFreshnessRetentionProtocolRequired':True}

# Static incremental observer controls. No empirical AUC claim.
# Old destination sees the same four independent publication requests; old entry
# sees2requests per reader. Dedupset cardinality or aggregation changes the view.
worldA={'readerA':[0,1],'readerB':[0,1]};worldB={'readerA':[0,0],'readerB':[1,1]}
oldA={'entryCounts':[2,2],'destinationIndependentTargets':['a','b','c','d']};oldB=oldA.copy();assert oldA==oldB
unpaddedA=[len(set(x))for x in worldA.values()];unpaddedB=[len(set(x))for x in worldB.values()];assert unpaddedA!=unpaddedB
fixedAllA=[0,1];fixedAllB=[0,1];assert fixedAllA==fixedAllB
# Explicit selector aggregation reveals a grouping; newcaller-level proofset is
# not inherited from the anonymous independent oldRPCs.
assert sorted(tuple(sorted(set(x)))for x in worldA.values())!=sorted(tuple(sorted(set(x)))for x in worldB.values())

out={'schemaVersion':1,'kind':'offline-public-shards-and-oblivious-alternatives','networkConnections':0,'productionChanges':0,'qualificationPass':False,'budgetBytes':BUDGET,
  'profiles':results,'codedGlobalComparison':coded_cases,'broadcastLowerScenarios':broadcast,'observerControls':{'unpaddedDistinctShardCountLeaksOldEqualNClass':True,'fixedAllShardRequestsRemoveThatSelector':True,
    'aggregatedRecipientSelectorCanLinkPreviouslyIndependentScopes':True,'oldColludingEntryAndDestinationMayAlreadyLinkTargets':True,
    'noncolludingAndColludingGamesMustRemainSeparate':True,'fullFallbackGlobalChurnCadenceUnresolved':True},
  'branches':{'ordinary':'Chosen upfront from publicN or fixed policy; keeps original5Nreads.',
    'publicAllShards':'AllSprefixes requested at fixed capacity onceN>=threshold; no personalized target selector or active-publication partition. Oversize/gap either scopedoldread orunknown.',
    'selectivePrefixes':'Not modeled as privacyfree: dedupcount leaks; padding count doesnotautomaticallyhide groupedselectorownership. Oldpeer mayneedexistingownpubproof.',
    'obliviousSelection':'Ideal bound only; privatelyauthorized ownset selection/newproof/queryCPU is unimplemented. Query must remain firstrequestbucket to avoid a17,068B/request jump; hidden ownership cannot waive existingauthorization.',
    'broadcast':'Not charged asfree: needs new admission/freshness/cacheauthorization/retirement contract, and original3entry routing mayduplicateupstream. No stable ticket/session assumed.'},
  'limits':['Synthetic64honestkeyplacements, not actualretainedpublicationhashes or measured overflowfrequency.',
    'All recovery reads assumed successful, with zeroactualdiscovery/failure/newkey/local/backgroundcost. Positive seeded margins are optimistic, not forecastpasses.',
    'Canonical5replica writes replicated at batchend; independentdivergentfronts need their ownverifiedcoverage and paidfallback.',
    'Publichashprefix canbe targeted by legalkeyselection; hotshardcase is retained, no universalrandomnessassumption.',
    'To guarantee10unseenwrites in anypublichashshard underalllegalplacements needs capacity>=10there; fixedsmallshards cannotassert absence whenhot.',
    'Freshnonce/eligibility/generation/outboxcutoff, durableoriginalreceive beforeACK, oldkeyretirement and newkeybirthcursor conditions remain unchanged obligations.',
    'A global or publicshard page maybroaden access to encrypted historicaldata; original recipientauthorization cannotbe replaced by ciphertextalone.'],
  'inputs':[{'path':p,'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest()}for p in (IN,CODEC,coded_input_path,'docs/handover/2026-12-05/dec026-offline-hint-checkpoint/result.json','scripts/dec026-offline-sharded-pages.py','packages/eval/src/client-held-integrated-resources.ts')]}
print(json.dumps(out,indent=2))
