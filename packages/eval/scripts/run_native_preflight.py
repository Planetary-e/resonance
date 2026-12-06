"""Explicit one-smoke Linux entrypoint. Default is prerequisites only; never runs a campaign."""
import argparse,hashlib,ipaddress,json,os,platform,shutil,signal,subprocess,sys,time
from pathlib import Path
from native_edge_capture import TcpdumpCapture,read_tcp_capture,require_isolated_loopback,packet_metadata,read_packet_metadata,endpoints
from native_tree_memory import TreeMemory
from preupgrade_capture_bounds import CaptureOwnershipBounds
from native_namespace_census import capture_namespace_census, closed_preflight_roots
from native_prerequisite_children import claim_execution, run_prerequisite
from native_edge_reconciliation import reconcile_connection,late_closed_read
from native_edge_repaired_audit import NativeBracketLifetimes,late_closed_read as native_shutdown_proof

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'docs/handover/2026-12-04/dec026-desktop-packet-smoke'))
from exported_lifetimes import ExportedLifetimes
from tcp_packet_capture import take_connection
from desktop_supervisor import wait_for_evaluator


def original_lifetimes(tracker,export):
    rows=[]
    for connections in export['edges']:
        for row in connections:
            front=endpoints(row['clientTuple']);back=endpoints(row['relayTuple'])
            rows.extend([(front,front[::-1],row['observedAtMicros'],row['closedAtMicros'],row['complete']),
                         (back,back,row['backendConnectedAtMicros'],row['closedAtMicros'],row['complete'])])
    for desktop in export['locals']:
        for row in desktop['connections']:
            local=endpoints(row['clientTuple'])
            rows.append((local,local[::-1],row['observedAtMicros'],row['closedAtMicros'],row['complete']))
    return ExportedLifetimes(tracker,rows)


def reconcile_export(export,path,capture_stats,expected_edges=None,*,native_brackets=False):
    assert export.get('schemaVersion')==1 and len(export['edges'])>0
    if expected_edges is not None:assert len(export['edges'])==expected_edges
    assert any(export['edges']),'Missing native proxy exports'
    if native_brackets and not isinstance(path,dict):
        raise ValueError('Native proof requires header-only packet metadata')
    if isinstance(path,dict):count,packets,tracker=read_packet_metadata(path)
    else:
        with open(path,'rb') as file: count,packets,tracker=read_tcp_capture(file)
    assert count==capture_stats['records']
    if native_brackets:
        if capture_stats.get('kernelDrops') != 0:
            raise ValueError('Kernel capture drops')
        if not all(ipaddress.ip_address(endpoint[0]).is_loopback for _,direction in packets for endpoint in direction):
            raise ValueError('Non-loopback packet header')
    mappings = NativeBracketLifetimes(tracker,export) if native_brackets else original_lifetimes(tracker,export)
    shutdown_proof = native_shutdown_proof if native_brackets else late_closed_read
    consumed=set();results=[];front_ip=0;back_ip=0;local_ip=0;observer_us=0;observer_calls=0
    for relay,connections in enumerate(export['edges']):
        for row in connections:
            directions=[]
            for edge,key in (('front','clientTuple'),('back','relayTuple')):
                observed=row['observedAtMicros'] if edge=='front' else row['backendConnectedAtMicros']
                directions.append(take_connection(packets,mappings,consumed,endpoints(row[key]),observed,row['closedAtMicros']))
            result=reconcile_connection(row,*directions,shutdown_proof=shutdown_proof)
            observer_us+=sum(side['observationMicros'] for side in row['nativeDisposition'].values())
            observer_calls+=sum(side['observationCalls'] for side in row['nativeDisposition'].values())
            front_ip+=sum(direction['ip'] for direction in directions[0])
            back_ip+=sum(direction['ip'] for direction in directions[1])
            result.update(relay=relay,connection=row['connectionId'])
            results.append(result)
    for desktop in export['locals']:
        for row in desktop['connections']:
            sent,received=take_connection(packets,mappings,consumed,endpoints(row['clientTuple']),row['observedAtMicros'],row['closedAtMicros'])
            assert (sent['unique'],received['unique'])==(row['clientBytesWritten'],row['clientBytesRead']),'Local API stream mismatch'
            local_ip+=sent['ip']+received['ip']
    assert consumed==set(packets),'Unassociated capture direction'
    return {'connections':results,'captureDirections':len(packets),'consumedDirections':len(consumed),
            'allObservedIpBytes':front_ip+back_ip+local_ip,'mappedWorkloadIpBytes':front_ip+local_ip,
            'artificialProxyBackIpBytes':back_ip,'localHttpIpBytes':local_ip,
            'nativeObserverMicros':observer_us,'nativeObservationCalls':observer_calls,
            'overheadBoundary':'hot JS/native observation only; module load/export/reconciliation not included in this submetric',
            'nativeReconciled':True}


def reconcile_capture(export,metadata,stats,expected_edges):
    """Report the original check separately. Only the native-bracket proof sets the physical result."""
    failures = (ValueError, KeyError, AssertionError)
    original = {'nativeReconciled': False}
    try:
        original['nativeReconciled'] = reconcile_export(export,metadata,stats,expected_edges)['nativeReconciled']
    except failures as error:
        original['failure'] = f'{type(error).__name__}: {error}'
    report = {'nativeReconciled': False, 'originalStrict': original, 'physicalProof': 'native-brackets-fin-ack-reset-v1'}
    try:
        report.update(reconcile_export(export,metadata,stats,expected_edges,native_brackets=True))
    except failures as error:
        report['reconciliationFailure'] = f'{type(error).__name__}: {error}'
    return report


def restore_candidate_identity():
    if (ROOT/'.git').exists():return
    bundle=ROOT/'.dec026-native-candidate'
    assert (bundle/'commit').is_file() and (bundle/'paths').is_file(),'Missing candidate Git identity bundle'
    def git(*args):return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()
    subprocess.run(['git','init','-q'],cwd=ROOT,check=True)
    subprocess.run(['git','add','-f','--pathspec-from-file='+str(bundle/'paths'),'--pathspec-file-nul'],cwd=ROOT,check=True)
    commit=git('hash-object','-t','commit','-w',str(bundle/'commit'))
    assert git('write-tree')==(bundle/'commit').read_text().splitlines()[0].split()[1]
    (ROOT/'.git/shallow').write_text(commit+'\n');git('update-ref','HEAD',commit)


def main():
    args=argparse.ArgumentParser();args.add_argument('--execute',action='store_true');args.add_argument('--output',default='/tmp/dec026-native-preflight')
    args.add_argument('--publication-vector-six', action='store_true')
    args.add_argument('--guarded-budget-six', action='store_true')
    args.add_argument('--revised-budget-six', action='store_true')
    args.add_argument('--single-grant-recovery-six', action='store_true')
    args.add_argument('--publication-contacts', action='store_true')
    args.add_argument('--scoped-content-status', action='store_true')
    args.add_argument('--content-handoff', action='store_true')
    args.add_argument('--bundled-native', action='store_true')
    args.add_argument('--pair-startup-only', action='store_true')
    args.add_argument('--jitless-workers', action='store_true')
    args.add_argument('--identity-kdf-lane', action='store_true')
    options=args.parse_args()
    if options.single_grant_recovery_six and not options.publication_vector_six:
        args.error('--single-grant-recovery-six requires --publication-vector-six')
    publication_control = 'single-grant-recovery-six-development' if options.single_grant_recovery_six else 'publication-vector-six-primary-development'
    if options.revised_budget_six:
        if not (options.single_grant_recovery_six and options.jitless_workers and options.identity_kdf_lane and options.scoped_content_status):
            args.error('--revised-budget-six requires the complete single-grant native comparator')
        publication_control = 'revised-budget-six-development'
    if options.guarded_budget_six:
        if not options.revised_budget_six:
            args.error('--guarded-budget-six requires --revised-budget-six')
        publication_control = 'revised-budget-guarded-six-development'
    if options.publication_vector_six and (not options.bundled_native or options.pair_startup_only
                                          or not options.publication_contacts or not options.content_handoff):
        args.error('--publication-vector-six requires the bundled native six and both private design flags')
    if (options.jitless_workers or options.identity_kdf_lane) and (not options.bundled_native or options.pair_startup_only):
        args.error('Memory controls require the bundled native six')
    if options.pair_startup_only and not (options.publication_contacts and options.content_handoff):
        args.error('--pair-startup-only requires both frozen development controls')
    output=Path(options.output).resolve()
    if options.execute and output.exists():
        assert output.is_dir() and not any(output.iterdir()),'--execute requires a fresh empty output directory'
    output.mkdir(parents=True,exist_ok=True)
    if options.execute: claim_execution(output)
    assert platform.system()=='Linux','Native counters currently require Linux'
    for command in ('node','cc','python3','tcpdump','ip','ethtool','git'):assert shutil.which(command),command
    assert Path('/usr/local/include/node/node_api.h').is_file()
    prerequisite_children = run_prerequisite(['node','--import','tsx','--input-type=module','-e',"await import('@resonance/core'); console.log('core-dependencies-ready')"],cwd=ROOT)
    (output/'prerequisite-children.json').write_text(json.dumps(prerequisite_children,indent=2)+'\n')
    module=output/'socket-disposition.node'
    subprocess.run(['cc','-D_GNU_SOURCE','-Wall','-Wextra','-Werror','-fPIC','-shared','-I/usr/local/include/node',
                    str(ROOT/'packages/eval/native/socket-disposition.c'),'-o',str(module)],check=True)
    subprocess.run(['node','-e','if(typeof require(process.argv[1]).snapshot!=="function")process.exit(1)',str(module)],check=True)
    proof={'prerequisiteChildren':prerequisite_children,'platform':platform.platform(),'nativeModuleSha256':hashlib.sha256(module.read_bytes()).hexdigest(),
           'modelBoundary':'existing quantitative fixed-embedding desktop fixture; no real learned-model inference/cache claim',
           'normalTelemetry':'disabled unless this entrypoint is explicitly executed'}
    installed_ws = subprocess.check_output(['node', '-p', "require('ws/package.json').version"], cwd=ROOT, text=True).strip()
    locked_ws = json.loads((ROOT / 'package-lock.json').read_text())['packages']['node_modules/ws']['version']
    if installed_ws != locked_ws:
        raise ValueError('Installed ws version differs from the frozen source lock')
    native_vars = ('RESONANCE_EXPERIMENTAL_NATIVE_IDENTITY_KDF', 'RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE')
    if any(os.environ.get(key) == '1' for key in native_vars):
        raise ValueError('Select native backends through the source-pinned diagnostic profile')
    backend_environment = {}
    runner = ['node', '--import', 'tsx', 'packages/eval/src/client-held-integrated-resources.ts']
    proof['identityKdfBackend'] = 'hash-wasm-argon2id-65536-3-1'
    proof['localStoreBackend'] = 'sql.js in memory'
    proof['fixtureBlindSigner'] = 'Privacy Pass SDK'
    proof['fixtureLaunch'] = 'independent Node processes with --import tsx'
    if options.bundled_native:
        bundle_dir = Path('/opt/dec026-compiled')
        launch = json.loads((bundle_dir/'fixture-launch.json').read_text())
        paths = ('packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.js',
                 'packages/eval/src/fixtures/client-held-integrated-relay.js', 'packages/eval/src/client-held-integrated-resources.js')
        assert [row['entry'] for row in launch['bundle']['results']] == list(paths)
        for row in launch['bundle']['results']:
            assert hashlib.sha256((bundle_dir/row['entry']).read_bytes()).hexdigest() == row['sha256']
        assert launch['stage']['packageLockSha256'] == hashlib.sha256((ROOT/'package-lock.json').read_bytes()).hexdigest()
        proof.update(identityKdfBackend='node-native-argon2id-65536-3-1', localStoreBackend='node:sqlite in memory',
                     fixtureLaunch='three bundled entries; independent child processes; child old-space 64 MiB, semi-space 1 MiB, optimize-for-size',
                     fixtureBlindSigner='OpenSSL blinded RSA with public verification; SDK client and origin', stage=launch)
        runner = ['node', str(bundle_dir/paths[-1])]
        backend_environment = {key: '1' for key in native_vars}
    proof['workerJitless'] = options.jitless_workers
    proof['initialIdentityLane'] = options.identity_kdf_lane
    proof['wsVersion'] = installed_ws
    proof['candidate'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    proof['designControls'] = {'publicationContacts': options.publication_contacts, 'contentHandoff': options.content_handoff}
    proof['workload'] = (publication_control if options.publication_vector_six else
                         'four-desktop-startup-only' if options.pair_startup_only else 'six-operation-development')
    if options.publication_vector_six:
        proof['designControls']['publicationVectorSix'] = True
    if options.single_grant_recovery_six:
        proof['designControls']['singleGrantRecoverySix'] = True
    if options.revised_budget_six:
        proof['designControls']['revisedBudget'] = {'ownerAuthorizations': 128, 'maximumBytesPerGoodOperation': 1_572_864}
    if options.guarded_budget_six:
        proof['designControls']['guardedBudgetSix'] = True
    if not options.execute:
        print(json.dumps({'prerequisites':proof,'workloadStarted':False},indent=2));return
    require_isolated_loopback()
    subprocess.run(['ip','link','set','dev','lo','mtu','1500'],check=True)
    subprocess.run(['ethtool','-K','lo','tso','off','gso','off','gro','off'],check=True)
    settings=subprocess.check_output(['ethtool','-k','lo'],text=True)
    assert all(f'{key}: off' in settings for key in ('tcp-segmentation-offload','generic-segmentation-offload','generic-receive-offload'))
    assert (ROOT/'.git').exists(),'Candidate image must reconstruct Git identity at build time'
    export=output/'edges.json';pcap=Path('/tmp/dec026-native-preflight.pcap')
    memory_journal=output/'memory-phases.json'
    assert not memory_journal.exists(),'Refusing stale memory phase journal'
    assert not export.exists() and not pcap.exists(),'Refusing stale physical evidence' 
    bounds = CaptureOwnershipBounds()
    capture=TcpdumpCapture(pcap)
    bounds.mark('captureReady')
    command=[*runner,'--mode','smoke','--session-preflight',
             '--root','/tmp/dec026-native-smoke-workload','--output',str(output/'artifacts'),'--publications','12','--operations','6','--run','1']
    if options.publication_vector_six:
        command.append('--publication-vector-six')
    if options.single_grant_recovery_six:
        command.append('--single-grant-recovery-six')
    if options.revised_budget_six:
        command.append('--revised-budget-six')
    if options.guarded_budget_six:
        command.append('--guarded-budget-six')
    if options.bundled_native:
        command.append('--bundled-native')
    if options.jitless_workers:
        command.append('--jitless-workers')
    if options.identity_kdf_lane:
        command.append('--identity-kdf-lane')
    if options.publication_contacts:
        command.append('--publication-contacts')
    if options.scoped_content_status:
        command.append('--scoped-content-status')
    if options.content_handoff:
        command.append('--content-handoff')
    if options.pair_startup_only:
        command.append('--pair-startup-only')
    try:
        with (output/'evaluator.log').open('w') as log:
            initial_census = capture_namespace_census(os.getpid(), capture.process.pid)
            bounds.mark('ownedStartBefore')
            process=subprocess.Popen(command,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,start_new_session=True,
                env={**os.environ,**backend_environment,'NODE_EXTRA_CA_CERTS':str(ROOT/'packages/relay/src/__tests__/fixtures/tls/test-ca.crt'),
                     'RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER':str(module),'RESONANCE_EVAL_NATIVE_EDGE_EXPORT':str(export),
                     'RESONANCE_EVAL_NATIVE_MEMORY_JOURNAL':str(memory_journal)})
            bounds.mark('ownedStartAfter')
            memory = TreeMemory(process, phase_journal=memory_journal)
            memory.start()
            try:
                result = wait_for_evaluator(process)
            finally:
                process_memory = memory.finish()
        final_census = capture_namespace_census(os.getpid(), capture.process.pid)
        try:
            exported = json.loads(export.read_bytes())
            closed = closed_preflight_roots(exported, process.pid, os.getpid(), capture.process.pid)
        except (OSError, ValueError, TypeError, KeyError):
            closed = None
        complete = (closed is not None and process.poll() is not None and initial_census['complete']
                    and final_census['complete'] and process_memory['finalLiveMembers'] == 0
                    and process_memory['samplingErrors'] == 0)
        # When the child export is incomplete, only the supervisor-owned parent is authenticated.
        bounds.closed(registered_roots=closed or 1, closed_roots=closed or int(process.poll() is not None),
                      live_members=0 if final_census['complete'] else None,
                      errors=process_memory['samplingErrors'], complete_group_census=complete)
        time.sleep(.25)
    finally:
        if 'ownedEnd' in bounds.markers:
            bounds.mark('captureStopBefore')
        stats=capture.finish()
        if 'captureStopBefore' in bounds.markers:
            bounds.mark('captureStopAfter')
    metadata=packet_metadata(pcap)
    (output/'packet-metadata.json').write_text(json.dumps(metadata))
    pcap.unlink()
    bracket_status = 'unavailable'
    if export.is_file():
        try:
            bracket = bounds.finish(export_bytes=export.read_bytes(), metadata_bytes=(output/'packet-metadata.json').read_bytes(),
                                    candidate=proof['candidate'])
            bracket['ownership']['evaluatorPid'] = process.pid
            bracket['namespace'] = {'beforeEvaluator': initial_census, 'afterEvaluator': final_census}
            (output/'capture-ownership-bounds.json').write_text(json.dumps(bracket, indent=2)+'\n')
            bracket_status = 'complete' if bracket['ownership']['complete'] else 'incomplete'
        except (OSError, ValueError, AssertionError, KeyError) as error:
            bracket_status = 'unavailable:' + type(error).__name__
    report={'prerequisites':proof,'command':command,'evaluatorExit':result,'processTreeMemory':process_memory,'capture':stats,'nativeReconciled':False,'scope':'physical-input-diagnostic-only','qualification':'NO-GO until every independent gate and forecast review passes'}
    if options.publication_vector_six:
        report['control'] = publication_control
    report['captureOwnershipBounds'] = bracket_status
    try:report.update(reconcile_capture(json.loads(export.read_text()),metadata,stats,expected_edges=8))
    except (OSError,ValueError,KeyError,AssertionError) as error:report['reconciliationFailure']=type(error).__name__+': '+str(error)
    if options.pair_startup_only:
        report['scope'] = 'four-desktop-startup-only'
        path = output/'artifacts/client-held-session-preflight-pair-startup-control.json'
        startup = json.loads(path.read_text()) if path.is_file() else {}
        report['startupChecksPassed'] = (startup.get('startupChecksPassed') is True
            and startup.get('measuredOperations') == 0 and startup.get('candidate', {}).get('head') == proof['candidate'])
    (output/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2));sys.exit(0 if result==0 and report['nativeReconciled']
        and process_memory['finalLiveMembers'] == 0 and report.get('startupChecksPassed', True) else 1)


if __name__=='__main__':main()
