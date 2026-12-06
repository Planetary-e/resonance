"""Validate the separate extended-carrier numeric WSS receipt."""
import json,sys
x=json.load(open(sys.argv[1]))
assert x['extendedSchema'] and x['staticSchemaDictionary'] and x['publicSnapshotRows']==0
ok=[r for r in x['rows'] if r['success']];bad=[r for r in x['rows'] if not r['success']]
assert len(ok)==16 and len(bad)==4
assert all(r['applicationAccepted'] and r['proxyTcpJoined'] for r in ok)
assert all(not r['applicationAccepted'] and not r['fallback'] and r['proxyTcpJoined'] for r in bad)
for r in ok:
 assert r['gateUnits']==({'entry':1,'destination':1,'application':1} if r['mode']=='data-reference' else {'entry':3,'destination':2,'application':1})
 for h in r['closedHops'].values():
  assert not h['forcedCleanup'] and h['errors']==0
  for name in ['frontend','backend']:
   s=h[name];assert s['closed'] and s['endObserved'] and not s['closeHadError']
   assert s['readableResidue']==s['writableResidue']==0 and s['dataBytes']==s['apiRead']
  assert h['frontend']['apiRead']==h['backend']['apiWritten']
  assert h['backend']['apiRead']==h['frontend']['apiWritten']
wide=[r for r in ok if r.get('wideRoster')];assert len(wide)==1
assert wide[0]['metadataData']['total']==27648
counter=x['sameLengthCounterexample'];assert counter['lowAccepted'] and not counter['highAccepted']
assert counter['compressed'][0]<=2773<counter['compressed'][1]
large=[r for r in x['extendedMeasurements'] if r['extended']]
assert large and all(r['wireBytes']==256*((41+r['originalBytes']+255)//256) for r in large)
assert all(r['originalBytes']>x['extendedCutoffs'][r['phase']] for r in large)
normal=[r['dictionaryMarginalStream']['total'] for r in x['pairs']]
print(json.dumps({'qualified':False,'healthyArms':16,'incompleteArms':4,'harnessAssertions':x['assertions'],
 'standardMetadataData':6144,'standardTcpMarginalRange':[min(normal),max(normal)],
 'wideMetadataData':wide[0]['metadataData'],'wideClosedTcpBytes':wide[0]['stream'],
 'wideGateUnits':wide[0]['gateUnits'],'wideElapsedMs':wide[0]['elapsedMs'],
 'sameLengthSmallClassCounterexample':counter,'extendedFrames':large,
 'boundary':'finite naturally closed encrypted TCP controls; no K6 or arbitrary-input availability claim'},indent=2))
