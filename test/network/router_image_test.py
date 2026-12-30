"""Exercise the production router without a checkout or configuration mounts."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[2]


def docker(*args):
    try:
        return subprocess.check_output(
            ['docker', *args], text=True, stderr=subprocess.STDOUT,
        ).strip()
    except subprocess.CalledProcessError as error:
        raise AssertionError(error.output) from error


@unittest.skipUnless(os.environ.get('WALLTAKER_TEST_DOCKER_ROUTER') == '1',
                     'Set WALLTAKER_TEST_DOCKER_ROUTER=1 to build an isolated router image')
class RouterImageTest(unittest.TestCase):
    def test_config_survives_checkout_removal_restart_and_recreation(self):
        name = 'walltaker-router-image-test-' + uuid.uuid4().hex[:12]
        image = name + ':test'

        def ready():
            for _ in range(50):
                try:
                    output = docker('exec', name, 'nginx', '-t')
                    self.assertIn('test is successful', output)
                    return
                except AssertionError:
                    time.sleep(0.1)
            self.fail('Router failed to start: ' + docker('logs', name))

        def start(peer):
            docker('run', '-d', '--name', name, '--network', 'none',
                   '-e', 'WALLTAKER_INGRESS_PROXY_CIDRS=' + peer, image)
            ready()
            state = json.loads(docker('inspect', name))[0]
            self.assertEqual([], state['Mounts'])
            docker('exec', name, 'test', '-x', '/docker-entrypoint.d/15-trusted-proxies.sh')
            trust = docker('exec', name, 'cat', '/etc/nginx/walltaker-trusted-proxies.conf')
            self.assertIn('set_real_ip_from ' + peer + ';', trust)
            self.assertIn('set_real_ip_from 104.16.0.0/13;', trust)
            for path in ['proxy-headers.conf', 'cloudflare-ranges.txt']:
                docker('exec', name, 'test', '-s', '/etc/nginx/walltaker/' + path)
            return trust

        try:
            with tempfile.TemporaryDirectory(prefix=name) as directory:
                context = Path(directory) / 'checkout'
                shutil.copytree(ROOT / 'infrastructure/network/nginx', context)
                docker('build', '-t', image, str(context))
                # Reproduce Dokploy replacing the source checkout after build.
                shutil.rmtree(context)
                start('192.0.2.3/32')
                docker('restart', name)
                ready()
                docker('rm', '-f', name)
                trust = start('192.0.2.4/32')
                self.assertNotIn('set_real_ip_from 192.0.2.3/32;', trust)
        finally:
            subprocess.run(['docker', 'rm', '-f', name], capture_output=True)
            subprocess.run(['docker', 'image', 'rm', image], capture_output=True)


if __name__ == '__main__':
    unittest.main()
