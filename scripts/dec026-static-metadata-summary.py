"""Validate and summarize sanitized static-schema WSS output; no private capture input."""
import json,sys
x=json.load(open(sys.argv[1]))
assert x['staticSchemaDictionary'] and x['publicSnapshotRows']==0
assert x['publicDictionaryBytes']==931 and x['rotatedTransportKeysAfterDictionary']==8
assert x['rotatedDescriptorsAfterDictionary']==8 and x['successfulArmsNaturalCloseAttested']
assert len(x['rows'])==20
ok=[r for r in x['rows'] if r['success']]; bad=[r for r in x['rows'] if not r['success']]
assert len(ok)==15 and len(bad)==5
assert all(r['applicationAccepted'] and r['proxyTcpJoined'] for r in ok)
assert all(not r['applicationAccepted'] and not r['fallback'] and r['proxyTcpJoined'] for r in bad)
for r in ok:
 assert r['gateUnits']==({'entry':1,'destination':1,'application':1} if r['mode']=='data-reference' else {'entry':3,'destination':2,'application':1})
 for h in r['closedHops'].values():
  assert not h['forcedCleanup'] and h['errors']==0
  for side in ['frontend','backend']:
   s=h[side];assert s['closed'] and s['endObserved'] and not s['closeHadError']
   assert s['readableResidue']==s['writableResidue']==0 and s['dataBytes']==s['apiRead']
  assert h['frontend']['apiRead']==h['backend']['apiWritten']
  assert h['backend']['apiRead']==h['frontend']['apiWritten']
p=x['pairs'];assert len(p)==5
assert all(r['metadataData']['total']==6144 and r['metadataWs']['total']==6180 for r in p)
margin=[r['dictionaryMarginalStream']['total'] for r in p]
assert max(margin)<6500
oversize=[r for r in x['staticMetadataMeasurements'] if r['phase']=='entry-response' and r['overflow']]
assert len(oversize)==1
print(json.dumps({'qualified':False,'healthyArms':len(ok),'incompleteArms':len(bad),'harnessAssertions':x['assertions'],
 'metadataData':6144,'metadataWebSocket':6180,'closedTcpMarginalRange':[min(margin),max(margin)],
 'metadataCE':4800,'metadataED':1344,'oversizedValidEntryResponseCompressedBytes':oversize[0]['compressedBytes'],
 'slotCompressedCapacity':2816-43,'dictionaryBytes':931,'snapshotRows':0,
 'boundary':'paired naturally closed encrypted TCP payload; finite fixture sample, not IP or universal upper bound'},indent=2))
