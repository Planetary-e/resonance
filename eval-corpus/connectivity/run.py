"""Issue 63. Run only on a local Docker Linux engine. No host routing changes."""
import argparse
import concurrent.futures
import json
from pathlib import Path
import secrets
import subprocess as sp
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
IMAGE = 'resonance-lab63:local'
# Internal isolated bridge only. ICE excludes RFC1918 and documentation ranges.
WAN = '192.31.196.'
RELAY, STUN = WAN+'2', WAN+'3'
CASES = ('home', 'double-nat', 'mobile-cgnat', 'udp-blocked', 'remap', 'turn', 'handover',
         'loss', 'interruption', 'relay-restart', 'turn-outage')


def build():
    # Allowlist the build context. Never send local profiles or untracked data.
    with sp.Popen(['docker', 'build', '-t', IMAGE, '-'], stdin=sp.PIPE, stdout=sys.stderr) as child:
        with tarfile.open(fileobj=child.stdin, mode='w|gz') as archive:
            archive.add(HERE/'Dockerfile', 'Dockerfile')
            for name in ['package.json', 'package-lock.json', *[str(p.relative_to(ROOT))
                         for p in ROOT.glob('packages/*/package.json')]]:
                archive.add(ROOT/name, 'manifests/'+name)
            for name in sp.check_output(['git', 'ls-files', 'packages/core/src', 'packages/node/src',
                                         'packages/relay/src'], cwd=ROOT, text=True).splitlines():
                if name.endswith(('.ts', '.js', '.json')) and '__tests__' not in name:
                    archive.add(ROOT/name, 'source/'+name)
            for name in ('packages/node/scripts/connectivity.ts', 'eval-corpus/connectivity/relay.ts',
                         'eval-corpus/connectivity/peer.ts'):
                archive.add(ROOT/name, 'source/'+name)
        child.stdin.close()
        if child.wait():
            raise RuntimeError('image build failed')


def docker(*args, data=None):
    result = sp.run(['docker', *args], input=data, capture_output=True, text=True, timeout=45)
    if result.returncode:
        # Keep daemon output and command lines (including ephemeral secrets) out of reports.
        raise RuntimeError('docker ' + args[0] + ' failed')
    return result.stdout.strip()


class Lab:
    def __init__(self, case):
        self.case = case
        self.prefix = 'rs63-' + secrets.token_hex(5) + '-'
        self.label = 'org.resonance.lab=' + self.prefix
        self.children = []
        self.turn = case in ('turn', 'turn-outage')
        self.password = secrets.token_hex(24)
        self.stage = 'setup'
        self.receipt = {'lab': case, 'success': False}

    def close(self):
        # A timed-out create can still have succeeded on the daemon. Discover
        # by a per-run label and retry survivors without touching other labs.
        remaining = False
        for kind, flags in [('container', ['-a']), ('network', [])]:
            for attempt in range(3):
                try:
                    ids = docker(kind, 'ls', *flags, '-q', '--filter', 'label='+self.label).split()
                    if not ids:
                        break
                    if attempt < 2:
                        docker(kind, 'rm', *(['-f'] if kind == 'container' else []), *ids)
                except (RuntimeError, sp.TimeoutExpired):
                    continue
            else:
                remaining = True
        for child in self.children:
            if child.poll() is None:
                child.kill()
            child.wait(timeout=10)
        if remaining:
            raise RuntimeError('cleanup incomplete')

    def net(self, name, subnet):
        self.stage = 'bridge-' + name
        net = self.prefix + name
        # Docker internal bridges filter off-subnet frames before the router sees them.
        # Keep the WAN isolated and remove default routes before starting any services.
        flags = ['--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated'] if name == 'wan' else [
            '-o', 'com.docker.network.bridge.enable_ip_masquerade=false']
        docker('network', 'create', '--label', self.label, '--subnet', subnet, *flags, net)

    def start(self, name, net, ip, admin=False):
        self.stage = 'start-' + name
        ident = self.prefix + name
        docker('run', '-d', '--label', self.label, '--name', ident, '--network', self.prefix+net, '--ip', ip,
               '--tmpfs', '/tmp:mode=1777,size=128m', '--log-driver', 'none',
               *(['--cap-add', 'NET_ADMIN'] if admin else []), IMAGE)

    def sh(self, name, cmd, data=None, user='root'):
        return docker('exec', '-i', '-u', user, self.prefix+name, 'sh', '-ec', cmd, data=data)

    def route(self, name, inside, address, outside, external, source):
        self.start(name, outside, external, True)
        docker('network', 'connect', '--ip', address, self.prefix+inside, self.prefix+name)
        self.stage = 'nat-' + name
        self.sh(name, f"""
          if ip route show default | grep -q default; then ip route del default; fi
          test "$(cat /proc/sys/net/ipv4/ip_forward)" = 1
          iptables -P FORWARD DROP
          # Refuse unsolicited datagrams before conntrack reserves the public port locally.
          iptables -A INPUT -p udp -d {external} -j DROP
          iptables -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
          iptables -A FORWARD -s {source} -d {WAN}0/27 -j ACCEPT
          iptables -t nat -A POSTROUTING -s {source} -d {WAN}0/27 -j SNAT --to-source {external}
        """)

    def topology(self):
        self.net('wan', WAN+'0/27')
        for side, index in [('A', 1), ('B', 2)]:
            base = f'10.63.{index}.'
            self.net(side, base+'0/24')
            self.start(side, side, base+'10', True)
            self.sh(side, f'ip route del default; ip route replace {WAN}0/27 via {base}2')
            self.route('gw'+side, side, base+'2', 'wan', WAN+str(10+index), base+'0/24')
        if self.case in ('double-nat', 'mobile-cgnat', 'handover'):
            middle = '172.26.63.' if self.case == 'double-nat' else '100.64.63.'
            self.net('access', middle+'0/24')
            self.route('carrier', 'access', middle+'2', 'wan', WAN+'13', middle+'0/24')
            self.route('hotspot', 'B', '10.63.2.3', 'access', middle+'3', '10.63.2.0/24')
            self.sh('hotspot', f'ip route replace {WAN}0/27 via {middle}2')
            if self.case != 'handover':
                self.switch()
        if self.case == 'remap':
            # Different source port for peer traffic than the STUN mapping.
            self.sh('gwB', f'iptables -t nat -I POSTROUTING -p udp -s 10.63.2.0/24 '
                    f'-d {WAN}11 -j SNAT --to-source {WAN}12:20000-20999')
        if self.case == 'udp-blocked':
            self.sh('gwB', 'iptables -I FORWARD -p udp -j DROP')
        if self.turn:
            for gw in ['gwA', 'gwB']:
                self.sh(gw, f'iptables -I FORWARD -p udp ! -d {STUN} -s 10.63.0.0/16 -j DROP')
        self.start('relay', 'wan', RELAY)
        self.start('stun', 'wan', STUN)
        self.stage = 'services'
        self.sh('relay', f"""openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=lab \
          -addext subjectAltName=IP:{RELAY} -keyout /tmp/key.pem -out /tmp/cert.pem 2>/dev/null""", user='node')
        cert = self.sh('relay', 'cat /tmp/cert.pem')
        for side in ['A', 'B']:
            self.sh(side, 'cat >/tmp/ca.pem', cert+'\n', user='node')
        self.relay_key = secrets.token_hex(24)
        self.relay()
        # A separate coturn process. Only this isolated bridge is reachable.
        docker('exec', '-d', '-u', 'node', self.prefix+'stun', 'turnserver', '-n', '--no-cli',
               '--no-tls', '--no-dtls', '--no-tcp', '--no-tcp-relay', '--no-multicast-peers',
               '--listening-ip='+STUN, '--relay-ip='+STUN, '--realm=lab', '--lt-cred-mech',
               '--user=observer:'+self.password, '--pidfile=/tmp/turn.pid', '--log-file=stdout')
        self.sh('stun', 'for i in $(seq 1 50); do test -s /tmp/turn.pid && '
                'ss -lun | grep -q :3478 && exit 0; sleep .1; done; exit 1')
        if self.case == 'mobile-cgnat':
            self.start('subscriber', 'access', '100.64.63.4', True)
            self.sh('subscriber', f'ip route del default; ip route replace {WAN}0/27 via 100.64.63.2')
            self.stage = 'shared-egress'
            for name in ['subscriber', 'B']:
                self.check_mapping(name, '13')

    def check_mapping(self, name, suffix):
        mapped = self.sh(name, f'timeout 5 turnutils_stunclient {STUN} 2>&1', user='node')
        if f'addr: {WAN}{suffix}:' not in mapped:
            raise RuntimeError('unexpected STUN mapping')

    def switch(self):
        self.sh('B', f'ip route replace {WAN}0/27 via 10.63.2.3')
        self.sh('gwB', 'iptables -I FORWARD -j DROP')

    def relay(self):
        docker('exec', '-d', '-u', 'node', '-e', 'LAB_RELAY='+self.relay_key,
               self.prefix+'relay', 'sh', '-c',
               'echo $$ >/tmp/pid; exec node --import tsx eval-corpus/connectivity/relay.ts >/tmp/log 2>&1')
        self.sh('relay', 'for i in $(seq 1 100); do grep -q "^READY" /tmp/log && exit 0; sleep .1; done; exit 1')

    def peer(self, side, bootstrap):
        scenario = 'independent-turn' if self.turn else self.case if self.case in (
            'mobile-cgnat', 'udp-blocked', 'handover') else 'home'
        args = (['eval-corpus/connectivity/peer.ts', side, RELAY, STUN, 'yes' if self.turn else 'no']
                if bootstrap else ['packages/node/scripts/connectivity.ts', side, scenario, '/tmp/config.json'])
        child = sp.Popen(['docker', 'exec', '-i', '-u', 'node', '-e', 'NODE_EXTRA_CA_CERTS=/tmp/ca.pem',
                          '-e', 'RESONANCE_CHANNEL_PQ=require-hybrid', '-e', 'LAB_TURN='+self.password,
                          self.prefix+side, 'node', '--import', 'tsx', *args],
                         stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True)
        self.children.append(child)
        return child

    def change(self):
        if self.case == 'handover':
            self.check_mapping('B', '12')
            self.switch()
            self.check_mapping('B', '13')
        elif self.case == 'loss':
            self.sh('gwA', 'iptables -I FORWARD -p udp -m length --length 700:1500 '
                    '-m statistic --mode nth --every 10000 --packet 0 -j DROP')
        elif self.case == 'interruption':
            self.sh('gwB', 'iptables -I FORWARD -p udp -j DROP')
        elif self.case == 'relay-restart':
            self.sh('relay', 'kill -STOP "$(cat /tmp/pid)"')
        elif self.case == 'turn-outage':
            self.sh('stun', 'kill -STOP "$(cat /tmp/turn.pid)"')

    def recover(self):
        if self.case == 'relay-restart':
            self.sh('relay', 'kill -KILL "$(cat /tmp/pid)"; sleep .3; : >/tmp/log')
            self.relay()
        elif self.case == 'turn-outage':
            self.sh('stun', 'kill -CONT "$(cat /tmp/turn.pid)"')
        elif self.case in ('loss', 'interruption', 'udp-blocked', 'handover'):
            router = 'gwA' if self.case == 'loss' else 'gwB'
            self.drops = int(self.sh(router, "iptables -nvxL FORWARD | awk '$3==\"DROP\" {print $1}'"))
            if not self.drops:
                raise RuntimeError('fault not observed')
            if self.case in ('loss', 'interruption'):
                self.sh(router, 'iptables -D FORWARD 1')

    def pair(self, bootstrap):
        peers = [self.peer(side, bootstrap) for side in 'AB']
        steps = (['published', 'offered', 'accepted'] if bootstrap else
                 ['connected', 'change-network-if-planned', 'restart', 'reconnected', 'close'])

        def wait(child):
            stream = child.stdout if bootstrap else child.stderr
            for line in stream:
                if line.strip() == expected:
                    return
            raise RuntimeError('early exit')

        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            try:
                for step in steps:
                    self.stage = step
                    expected = step if bootstrap else step+' (both ready? type go)'
                    pending = [pool.submit(wait, child) for child in peers]
                    for future in pending:
                        future.result(timeout=90)
                    if step == 'change-network-if-planned':
                        self.change()
                    if step == 'restart':
                        self.recover()
                    for child in peers:
                        child.stdin.write('go\n')
                        child.stdin.flush()
                        if step == steps[-1]:
                            child.stdin.close()
            except BaseException:
                for child in peers:
                    child.kill()
                raise
        self.stage = 'activation' if bootstrap else 'drain'
        results = []
        for child in peers:
            if child.wait(timeout=60):
                raise RuntimeError('observer failed')
            if not bootstrap:
                results.append(json.loads(child.stdout.read()))
        return results

    def run(self):
        self.drops = 0
        self.topology()
        self.pair(True)
        reports = self.pair(False)
        self.receipt.update(injectedDrops=self.drops, reports=reports)
        self.stage = 'routes'
        if self.case == 'remap':
            count = self.sh('gwB', "iptables -t nat -nvxL POSTROUTING | awk '/20000-20999/ {print $1}'")
            if int(count) < 2:
                raise RuntimeError('missing remapping')
            self.receipt.update(remappedFlows=int(count))
        validate(self.case, reports, self.drops)
        self.receipt['success'] = True


def validate(case, reports, drops):
    # A successful close alone could conceal a completely broken direct path.
    mailbox = 'relay-bridged'
    primary = (mailbox if case in ('udp-blocked', 'remap') else
               'turn' if case in ('turn', 'turn-outage') else 'udp')
    if len(reports) != 2 or case not in CASES:
        raise ValueError('bad pair')
    for index, role in enumerate('AB'):
        peer, other = reports[index], reports[1-index]
        if (peer['role'] != role or peer['successes'] != 1 or peer['failure'] is not None
                or not all(peer[k] for k in ('consentActive', 'reopened', 'closed'))
                or [c['route'] for c in peer['connections']] != [primary, primary]
                or len(peer['sends']) != 4-index or len(other['inbound']) != 4-index):
            raise ValueError('incomplete session')
        for seq, (sent, received) in enumerate(zip(peer['sends'], other['inbound'])):
            outage = seq == 1 and case in ('interruption', 'handover', 'turn-outage')
            expected = mailbox if outage else primary
            if (sent['sequence'] != seq or received['sequence'] != seq or sent['route'] != expected
                    or sent['receipt'] != ('deposit' if expected == mailbox else 'peer')
                    or received['via'] != ('mailbox' if expected == mailbox else 'ice')):
                raise ValueError('unexpected delivery')
    if case == 'loss' and (drops != 1 or reports[0]['sends'][1]['receiptMs'] < 900):
        raise ValueError('missing retransmission')


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--no-build', action='store_true')
    modes.add_argument('--build-only', action='store_true')
    parser.add_argument('cases', nargs='*')
    args = parser.parse_args()
    if set(args.cases) - set(CASES):
        parser.error('Choose from '+', '.join(CASES))
    if not args.no_build:
        build()
    if args.build_only:
        return 0
    failed = False
    for case in args.cases or CASES:
        lab = Lab(case)
        row = lab.receipt
        try:
            lab.run()
        except Exception as exc:
            failed = True
            row.update(stage=lab.stage, error=type(exc).__name__)
        finally:
            try:
                lab.close()
            except Exception as exc:
                failed = True
                row.update(success=False, cleanup=type(exc).__name__, prefix=lab.prefix)
        print(json.dumps(row), flush=True)
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
