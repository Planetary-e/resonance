"""Pinned364e56f feed composition. Reference prices, never a qualification verdict."""
from pathlib import Path
import hashlib,json,math,runpy
ROOT=Path(__file__).resolve().parents[1]
PATHS={
 'originWire':'docs/handover/2026-12-06/dec026-feed-budget/origin-wire-input.json',
 'notifications':'docs/handover/2026-12-06/dec026-notification-budget/result.json',
 'feed':'docs/handover/2026-12-06/dec026-triggered-delivery/common-feed.json',
 'heartbeat':'docs/handover/2026-12-06/dec026-triggered-delivery/heartbeat.json',
 'static':'docs/evals/dec026-static-metadata/control.json',
 'memory':'docs/handover/2026-12-06/dec026-resident-tls-state/result.json',
 'lifetime':'docs/evals/dec026-recipient-q16-lifetime/healthy-fixed.json',
 'loss':'docs/evals/dec026-recipient-q16-lifetime/lost-hint.json',
 'observer':'docs/handover/2026-12-06/dec026-fanout-reaction/result.json',
 'acceptance':'packages/eval/src/client-held-integrated-fixtures.ts',
 'placement':'scripts/dec026-resident-mailbox-forecast.py'}
BUDGET=997*1572864

def service_ms(rpcs):return max(0,math.ceil(rpcs/60)-2)*60001

def raw_feed_tick(slots,clients):
 def record(payload):return payload+(2 if payload<=125 else 4)+22
 return 15*record(64*slots)+clients*record(5*64*slots)

def feed_tick(slots,clients):
 # Each destination origin record retains64-byte Ed25519 signature plus16-byte header.
 # Payloads already use extended WS lengths, so no additional length-class change.
 return raw_feed_tick(slots,clients)+(15+5*clients)*80

def counts(pairs,sender_fetches):
 pubs=334+2*pairs
 return {'publication-lookup':10*pubs,'publication-submit':5*pubs,'search':1670,
 'offline-deposit':1670,'nonempty-fetch':1670,'offline-ack':1670,
 'offline-ack-fetch':334*sender_fetches,'offline-target':1670,
 'empty-fetch':5*pubs+1670}

def inventory(rows,sender_fetches):
 out=[]
 for p in rows:
  pubs,mail=p['publishes'],p['mailboxes'];search=p['operations']-pubs-mail
  # Separate wake coupons are comparison-priced1; no per-success rearm.
  requester=15+15*pubs+5*search+5*mail+5*(1+pubs)+5*mail+sender_fetches*mail+5*mail
  owner=15+5+5*mail
  out.append({'offers':p['operations'],'requester':requester,'owner':owner,'requesterRemaining':1024-requester,'ownerRemaining':128-owner})
 return out

def cohort_units(workers,sender_fetches):
 # Exclude first batch entirely to avoid inferring simultaneous life during startup.
 # Uniform stride2 is only a nominal placement scenario, while burst8 is source exact.
 phases={}
 for seq in range(1002):
  batch,worker=divmod(seq,workers);cohort,position=divmod(batch,48)
  if position==0:continue
  kind=seq%3
  calls=(20 if kind==0 else 5 if kind==1 else 25+sender_fetches)
  phases[cohort]=phases.get(cohort,0)+calls
 return phases

def main():
 data={k:json.loads((ROOT/p).read_text()) for k,p in PATHS.items() if k not in ['placement','acceptance']}
 placement=runpy.run_path(str(ROOT/PATHS['placement']))
 prices=data['notifications']['referenceRpcPrices']
 assert prices['empty-fetch']==47878 and len(data['heartbeat']['rounds'])==8
 assert all(r['bytes']==104 for r in data['heartbeat']['rounds'])
 assert data['lifetime']['scope']['ownerCostIncludingSetup']==100
 assert data['lifetime']['scope']['totalOwnerAllocation']==128
 # Observed one-leg cold DATA residual reference includes its lifecycle; do not
 # count initial setup separately for every live tick or resurrect old scope sockets.
 per_leg=max(p['referenceResidual'][hop] for p in data['static']['pairs'] for hop in ['CE','ED'])
 cases=[]
 for workers in [8,2]:
  p=placement['allocated_profile'](workers);pairs=len(p['pairRows']);clients=2*workers
  for sender in [1,5]:
   calls=counts(pairs,sender);inv=inventory(p['pairRows'],sender)
   ordinary=sum(prices[k]*n for k,n in calls.items())
   token_body=472*sum(max(256,v['requester'])+max(128,v['owner']) for v in inv)
   connections=15+2*pairs;setup=connections*per_leg
   base=ordinary+token_body+setup
   floor=service_ms(sum(calls.values()))
   # Most optimistic contact-reuse count only changes timing; byte debit stays
   # all-cold, so no unearned metadata/TLS saving is applied.
   scoped_floor=max(0,math.ceil((3*sum(calls.values())-20*(334+2*pairs))/180)-2)*60001
   renewal=[]
   for cohort,n in cohort_units(workers,sender).items():
    span=service_ms(n);extra=5*max(0,math.ceil(span/120000)-1)
    renewal.append({'cohort':cohort,'interiorRPCs':n,'simultaneousPairSpanFloorMs':span,
      'extraOwnerCouponsIfGrantExpiresEvery120s':extra,
      'ownerBaseRange':[min(20+5*r['mailboxes'] for r in p['pairRows'] if r['pairWithinWorker']==cohort),max(20+5*r['mailboxes'] for r in p['pairRows'] if r['pairWithinWorker']==cohort)],
      'ownerWithRenewalRange':[min(20+5*r['mailboxes'] for r in p['pairRows'] if r['pairWithinWorker']==cohort)+extra,max(20+5*r['mailboxes'] for r in p['pairRows'] if r['pairWithinWorker']==cohort)+extra]})
   for slots in [2,4]:
    tick=feed_tick(slots,clients)
    row={'profile':p['allocation'],'workers':workers,'pairs':pairs,'slotsPerDestination':slots,
      'senderAckFetchesPerMailbox':sender,'rpcCounts':calls,'totalRPCs':sum(calls.values()),
      'ordinaryRpcReferenceBytes':ordinary,'localTokenBodyFloor':token_body,'allIssuedTokenBodyCeilingScenario':472*pairs*(1024+128),
      'additionalBodyIfAllIssuedImported':472*pairs*(1024+128)-token_body,
      'feedConnectionsOverLifetimes':connections,'peakFeedConnections':15+clients,
      'feedColdSetupReferenceBytes':setup,'baseBeforeFeed':base,'bytesPerFeedTick':tick,'rawUnsignedFeedBytesPerTick':raw_feed_tick(slots,clients),'originAuthenticationBytesPerTick':(15+5*clients)*80,
      'allColdServiceFloorMs':floor,'optimisticPublicationContactServiceFloorMs':scoped_floor,
      'inventory':inv,'continuous120SecondGrantSensitivity':renewal,
      'maxDwellSecondsBeforeAnyOmittedCost':(BUDGET-base)//tick,
      'durationCases':[],'recoveryCases':[]}
    for label,seconds in [('illustrative4point5Hours',16200),('allColdServiceFloor',math.ceil(floor/1000)),
                           ('sixHours',21600),('eightHours',28800)]:
     ticks=math.ceil(seconds);feed=ticks*tick
     # Optional measured ping/pong pulses, not mandatory privacy cover. A feed
     # frame each second may already maintain NAT; no double charge assumed.
     optional=math.ceil(seconds/30)*(15+clients)*52
     row['durationCases'].append({'label':label,'seconds':seconds,'feedBytes':feed,
       'subtotalWithoutExtraPings':base+feed,'remainingWithoutExtraPings':BUDGET-base-feed,
       'optionalMeasuredPingBytes':optional,'remainingWithExtraPings':BUDGET-base-feed-optional,
       'withinAllColdServiceFloor':seconds*1000>=floor})
    # Full-cohort mature gap: all publications need independent catchup, never
    # assume gap is empty. Optional replacement coupons separately bracketed.
    for renewal_grants in [False,True]:
     catchups=workers*90;extra_calls=catchups*(2 if renewal_grants else 1)
     extra_bytes=extra_calls*prices['empty-fetch']
     extra_token_body=workers*85*(2 if renewal_grants else 1)*472
     duration=math.ceil(service_ms(sum(calls.values())+extra_calls)/1000)
     subtotal=base+extra_bytes+extra_token_body+duration*tick
     row['recoveryCases'].append({'maturePairs':workers,'replacementCoupons':renewal_grants,
       'additionalRPCs':extra_calls,'additionalRPCReferenceBytes':extra_bytes,
       'additionalRequesterTokenBodyFloor':extra_token_body,'serviceFloorSecondsIncludingRecovery':duration,
       'subtotalAtThatFloor':subtotal,'remainingAtThatFloor':BUDGET-subtotal,
       'fullLifetimeRequesterUnits':(676 if sender==1 else 740)+85*(2 if renewal_grants else 1),
       'fullLifetimeOwnerUnits':100+5*(2 if renewal_grants else 1)})
    # Connected16-client baseline retained even during replay -> conservative
    # overlap bracket. No subtraction for bytes not sent while disconnected.
    row['publicReplaySensitivities']=[{'missedSeconds':t,'oneClientReplayBodyAndRecordBytes':t*((5*(64*slots+80))+26),
      'newTLSReference':per_leg,'retainedByFourTickToyLog':t<=4,
      'queryAndAuthorizationBytes':'unmeasured; additional'} for t in [1,4,30,120]]
    row['queueBudget']=[{'simultaneousOperations':n,'totalRecipientAndReceiptCellsPerDestination':2*n,
      'fifoServiceTicks':math.ceil(2*n/slots),
      'optimisticRemainingActiveMsAfterFeedSlots':10000-1000*math.ceil(2*n/slots),
      'remainingWarmP95BudgetMsAfterFeedSlots':6000-1000*math.ceil(2*n/slots),
      'condition':'healthy equal ingress burst, no earlier backlog or retries; excludes fetch/ACK/registration/target work and arrival phase'} for n in [3,8,16]]
    row['memoryAndCPU']={'peakFeedSocketEndpoints':2*(15+clients),
      'fullRequesterLocalKeys':165,'fullOwnerLocalKeys':5,'worstResidentKeyBytesOnly':workers*(165+5)*32,
      'fourTickEntryReplayCellBytesOnly':3*4*5*slots*64,
      'localOpensPerSecondAllClientsAtMaxKeys':workers*(165+5)*5*slots,
      'hostFilterWallMsPerSecondReference':workers*(165+5)*5*slots/data['feed']['opensFor100Cells']*data['feed']['wallMsFor100Cells'],
      'sampled32TCPConnectionRSSIncreaseRange':[min(next(row['rssDeltaFromWarmBaseline'] for row in rep['rows'] if row['point']==16) for rep in data['memory']['replicates']),max(next(row['rssDeltaFromWarmBaseline'] for row in rep['rows'] if row['point']==16) for rep in data['memory']['replicates'])],
      'conditionalPriorWholeWorkloadSlack':data['memory']['conditionalPriorSlackBytes'],
      'fullSystemPeakMeasured':False,'RSSHeadroomClaim':None}
    cases.append(row)
 out={'baseCommit':'364e56f','originRecordSupplement':{'bytes':80,'fields':'64-byte Ed25519 signature plus16-byte public counter/header per destination batch','provenance':'Measured feed-wire result at22bfb5c, copied unchanged as origin-wire-input.json. Explicit supplement to pinned364e56f base; full geometry not measured here.'},'qualified':False,'budgetBytes':BUDGET,'goodDenominator':997,
   'cases':cases,'acceptance':{'minimumNominalSuccess':0.995,'warmP95Ms':6000,'p99Ms':10000,'privateOperationMs':10000,'protectedDecisionMs':3000,'wholeProcessRssBytes':2147483648,'relayRssBytes':536870912,'idleCPUPercentOneCore':1,'measuredFullCandidateAcceptance':False},'compositionRules':[
    'Old global requester inbox scans removed by the new contract. Original publication lookup/write/post-barrier verification, all five recipient fetches/ACKs, five receipt registrations and all target lookups retained.',
    'One sender ACK fetch is a separately labeled first-honest-exact-receipt sensitivity; five is the adverse independent-front comparison. Neither is silently copied as actual from the other arm.',
    'Removed old16,978-byte per-scope wake carriers and all per-scope heartbeat/socket estimates. Real cells plus cover are already inside the common feed; do not add individual wake bytes again.',
    'All ordinary RPC prices include their own cold setup/metadata/close. Only15 persistent inter-relay feed connections and one feed connection per desktop lifetime are added.',
    'Time is full elapsed service including queued admission. Feed remains charged while waiting. Counts alone give a favorable service floor, not actual achievable duration.',
    'Reference-priced registration/coupon and replay authority are not implemented product messages. Issuer/local API framing, content, failed work, actual reconnect and extended metadata remain additional.',
    'Continuous full client population is an explicit feed scenario: nominal4,burst16. Initial setup population and staggered replacement may differ; no all-system lower-bound claim follows from multiplying this population by service time.',
    'Standaloneq16 healthy/lost tests validate100 owner units over120s grants. A lease-longq16 grant is a modeled alternative;120s expiration renewal sensitivity is retained separately.',
    'Four-tick toy replay log proves no retention beyond4 ticks. A gap requires funded scope recovery or explicit unknown, never successful empty coverage.',
    'Full two-hop live timings/bytes are intentionally not imported from later source. Pinned header/feed prices are model estimates, not the later31-socket observation.',
    'Memory is a separate32-connection comparator and key/log byte floor. Do not subtract these from unrelated99.3MB conditional slack or claim2GiB pass.',
    'Equal input cells do not hide targeted output. Matched observer pull also exposedACK association; neither automaticK6pass nor invented cover requirement is justified. Optional constant-return cover in pinned receipt already exceeds entirebudget at4.5h on first leg alone.',
   ],'inputs':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in PATHS.values()}}
 assert feed_tick(2,16)==20566 and feed_tick(4,16)==32726
 assert len(cases)==8
 print(json.dumps(out,indent=2))
if __name__=='__main__':main()
