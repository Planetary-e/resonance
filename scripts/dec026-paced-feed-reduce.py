"""Validate numeric bounded path receipts; never infer qualification from success."""
import collections,hashlib,json,sys
from pathlib import Path

def reduce(x):
 n=x['pairs']; success=x['failure'] is None
 assert n in (1,2,8) and x['qualified'] is False
 assert len(x['rpcStreams'])==8
 rows=x['rpcRows']; rates=x['rateRows']
 if success:
  assert len(x['offers'])==n and all(r['ok'] for r in x['offers'])
  assert len(rows)==16*n and all(r['ok'] for r in rows)
  assert collections.Counter(r['method'] for r in rows)=={'deposit':5*n,'recipient-fetch':5*n,'recipient-ack':5*n,'sender-ack-fetch':n}
  assert len(x['reopened'])==n and all(r['inboxRows']==1 and r['pendingAcks']==0 and r['exactSenderAck'] for r in x['reopened'])
  assert all(r['deposits']==r['recipientReceives']==r['relayAcks']==5 and r['senderAck'] and 0<r['activeMs']<10000 for r in x['postCommitCounts'])
  assert not any(not r['accepted'] for r in rates)
  for role in range(8):
   actual=sum(r['units'] for r in rates if r['role']==role and r['action']=='discovery' and r['accepted'])
   calls=sum(r['entry']==role if role<3 else r['front']==role-3 for r in rows)
   assert actual==1+(3 if role<3 else 2)*calls,(role,actual,calls)
  assert sum(a.get('mailbox-deposit:accepted',0) for a in x['admissions'])==5*n
  assert sum(a.get('mailbox-fetch:accepted',0) for a in x['admissions'])==6*n
 streams=[r for s in x['rpcStreams'] for r in s['records']]
 phases={phase:sum(r['up']+r['down'] for r in streams if r['phase']==phase) for phase in sorted({r['phase'] for r in streams})}
 return {'pairs':n,'success':success,'qualified':False,'wholeAssemblyThroughFeedCloseMs':x['wholeElapsedMs'],
  'offeredThroughFeedCloseMs':x['offeredElapsedMs'],'activeMs':[r['activeMs'] for r in x['postCommitCounts']],
  'queuedMs':[r['admittedMs']-r['offeredMs'] for r in x['offers']],
  'offeredToCompletionMs':[r['completedMs']-r['offeredMs'] for r in x['offers']],
  'rpcCounts':dict(collections.Counter(r['method'] for r in rows)),
  'entryDiscoveryUnitsIncludingCalibration':[sum(r['units'] for r in rates if r['role']==i and r['action']=='discovery' and r['accepted']) for i in range(3)],
  'destinationDiscoveryUnitsIncludingCalibration':[sum(r['units'] for r in rates if r['role']==i and r['action']=='discovery' and r['accepted']) for i in range(3,8)],
  'rateRefusals':sum(not r['accepted'] for r in rates),'rpcConnections':len(streams),'rpcObservedBytesByPhase':phases,
  'rpcStrictCloseFailures':sum(not r['naturalClosePass'] for r in streams),'allRpcEndpointsClosed':all(r['independentlyClosed'] for r in streams),
  'signedFeedTicks':x['feed']['ticks'],'signedFeedConnections':x['feed']['connections'],
  'signedFeedNaturallyClosedBytes':x['feed']['encryptedTcpBytes'],
  'combinedObservedRpcAndFeedBytes':sum(phases.values())+x['feed']['encryptedTcpBytes'],
  'boundary':'TCP proxy-read sums across each actual leg once. Strict transient RPC failures retained; no packet/native or lossless physical upper-bound claim. All setup grants/publications are preinstalled and issuance is in-process; no measured full workload.'}

def main():
 paths=[Path(p) for p in sys.argv[1:]]
 assert paths,'provide one or more immutable receipt paths'
 print(json.dumps({'qualified':False,'controls':[{'input':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),**reduce(json.loads(p.read_text()))} for p in paths]},indent=2))
if __name__=='__main__':main()
