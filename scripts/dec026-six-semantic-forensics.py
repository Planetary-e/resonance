"""Bounded offline reduction of strict semantic failures; never exports IDs/digests.
Usage: python3 scripts/dec026-six-semantic-forensics.py PRIVATE_RUN SAFE_JSON
"""
import collections,hashlib,json,re,sys
from pathlib import Path
sys.dont_write_bytecode=True
raw,out=map(Path,sys.argv[1:]);paths=[raw/'edges.json',next((raw/'artifacts').glob('*bundled-six*run-1.json'))]
assert all(p.stat().st_size<=64*1024*1024 for p in paths)
edge,artifact=[json.loads(p.read_bytes()) for p in paths]
def tuple_key(t):return tuple(sorted(((t['localAddress'],t['localPort']),(t['remoteAddress'],t['remotePort']))))
events=[e for kind in ('locals','relays') for owner in edge[kind] for e in owner['semanticEvidence']['events']]
groups=collections.defaultdict(list)
for e in events:groups[e['observerId']].append(e)
result={'scope':'offline fixed-label semantic failure reduction','qualificationEligible':False,'historicalSemanticResultUnchanged':True,
 'privateInputSha256':{'edges':hashlib.sha256(paths[0].read_bytes()).hexdigest(),'applicationArtifact':hashlib.sha256(paths[1].read_bytes()).hexdigest()},
 'asymmetricResponses':[],'localTerminalCollisions':[]}
for failure in artifact['semantic']['relay']['failures']:
 if failure['reason']!='unmatched_or_duplicate_frame':continue
 assert re.fullmatch(r'\d+:\d+',failure['connection'])
 relay,connection=map(int,failure['connection'].split(':'))
 rows=[r for r in edge['edges'][relay] if r['connectionId']==connection];assert len(rows)==1;row=rows[0]
 keys={tuple_key(row[k]) for k in ('clientTuple','relayTuple')}
 selected={e['observerId'] for e in events if e['frameKind']=='raw' and tuple_key(e['socket'])in keys and row['observedAtMicros']<=e['observedAtMicros']<=row['closedAtMicros']}
 selected_groups=[groups[k] for k in selected]
 assert len(selected_groups)==2
 item={'relayOrdinal':relay,'connectionId':connection,'direction':failure['direction'],'globalLedgerStillInvalid':True,'roles':[]}
 requests=[];kinds=set()
 for group in selected_groups:
  role=group[0]['observerRole'];assert role in ('relay-inbound','relay-outbound') and len({e['observerRole'] for e in group})==1
  lifecycle=[e for e in group if e['frameKind']=='lifecycle'];assert len(lifecycle)==1
  wire=lifecycle[0]['transportLifecycle']['wire'];frames=[e for e in group if e['frameKind']=='raw']
  requests.extend(e for e in frames if e['direction']=='client_to_relay')
  kinds.update(e['operationKind'] for e in group if e['frameKind']=='inner')
  item['roles'].append({'role':role,'wireFinalizedValid':wire['valid'],
   'wireSentMessages':wire['sent']['messages'],'wireReceivedMessages':wire['received']['messages'],
   'rawRequestFrames':sum(e['direction']=='client_to_relay' for e in frames),'rawResponseFrames':sum(e['direction']=='relay_to_client' for e in frames),
   'requestFrameBytes':[e['frameBytes'] for e in frames if e['direction']=='client_to_relay'],
   'responseFrameBytes':[e['frameBytes'] for e in frames if e['direction']=='relay_to_client']})
 assert len(requests)==2
 item['requestPairMatches']=all(len({e[k] for e in requests})==1 for k in ('frameBytes','frameDigest','exchangeDigest'))
 item['applicationOperationKind']=next(iter(kinds)) if len(kinds)==1 and kinds<={'content'} else 'unrecognized'
 item['roles'].sort(key=lambda r:r['role']);result['asymmetricResponses'].append(item)
for owner_ordinal,ledger in enumerate(artifact['semantic']['desktopLocal']):
 if not any(f['reason']=='conflicting_terminal_outcome' for f in ledger['failures']):continue
 source=edge['locals'][owner_ordinal]['semanticEvidence']['events'];terminal=collections.defaultdict(list)
 for e in source:
  if e.get('terminal')is True:terminal[e['exchangeDigest']].append(e)
 for group in terminal.values():
  if len({e['outcome'] for e in group})<2:continue
  assert all(e['observerRole']=='desktop-local-api' and e['operationKind']=='content' for e in group)
  request_bytes=[];request_frames=[]
  for end in group:
   reqs=[e for e in source if e['observerId']==end['observerId'] and e['frameKind']=='raw' and e['direction']=='local_request' and e['sequence']<end['sequence'] and e['exchangeDigest']==end['exchangeDigest']]
   assert reqs;request=max(reqs,key=lambda e:e['sequence']);request_bytes.append(request['frameBytes']);request_frames.append(request['frameDigest'])
  result['localTerminalCollisions'].append({'ownerOrdinal':owner_ordinal,'terminalEvents':len(group),
   'outcomes':dict(collections.Counter(e['outcome'] for e in group)),
   'observerGroups':len({e['observerId'] for e in group}),'socketTuples':len({tuple_key(e['socket']) for e in group}),
   'allRequestBodiesEmpty':all(n==0 for n in request_bytes),'sameCapturedRequestFrameValue':len(set(request_frames))==1,'sameRequestBodyLength':len(set(request_bytes))==1,'sameCapturedRunScopedExchangeValue':True,
   'rawValuesExported':False})
text=json.dumps(result,indent=2)+'\n'
assert not any(k in text for k in ('did:key:','pub_','mbx_','hmac-sha512:','observerId','frameDigest','exchangeDigest'))
out.write_text(text)
