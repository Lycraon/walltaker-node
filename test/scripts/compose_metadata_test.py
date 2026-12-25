"""Wrapper checks and opt-in, isolated Docker deployment/cache verification."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[2]


def command(*args, cwd=None, env=None):
    return subprocess.check_output(args, cwd=cwd, env=env, text=True, stderr=subprocess.STDOUT).strip()


class ComposeMetadataTest(unittest.TestCase):
    def test_wrapper_refreshes_checkout_identity_and_clears_missing_git(self):
        with tempfile.TemporaryDirectory(prefix='walltaker-compose-metadata-') as directory:
            root = Path(directory)
            (root / 'scripts').mkdir()
            shutil.copy2(ROOT / 'scripts/compose', root / 'scripts/compose')
            (root / '.env.example').write_text('')
            (root / 'walltaker.env').write_text('')
            tools = root / 'bin'
            tools.mkdir()
            docker = tools / 'docker'
            docker.write_text('#!/bin/sh\nprintf "%s\\n%s\\n" "$WALLTAKER_GIT_COMMIT_HASH" "$WALLTAKER_GIT_COMMIT_TIME"\n')
            docker.chmod(0o755)
            env = {**os.environ, 'PATH': str(tools) + os.pathsep + os.environ['PATH'],
                   'COMMIT_HASH': 'a' * 40, 'RELEASE_CREATED_AT': '2000-01-01T00:00:00Z',
                   'WALLTAKER_PREVIEW': '0', 'WALLTAKER_PRUNE_DOCKER': '0'}
            command('git', 'init', '-q', cwd=root)
            command('git', 'config', 'user.name', 'Footer test', cwd=root)
            command('git', 'config', 'user.email', 'footer@example.test', cwd=root)
            for message in ['First deployment', 'Backend-only deployment']:
                command('git', 'commit', '-q', '--allow-empty', '-m', message, cwd=root)
                expected = command('git', 'show', '-s', '--format=%H%n%cI', 'HEAD', cwd=root).splitlines()
                self.assertEqual(expected, command('bash', '-c', 'umask 077\nexec bash scripts/compose config', cwd=root, env=env).splitlines())
                self.assertEqual({'COMMIT_HASH': expected[0], 'RELEASE_CREATED_AT': expected[1]},
                                 json.loads((root / '.build-metadata.json').read_text()))
                self.assertEqual(0o644, (root / '.build-metadata.json').stat().st_mode & 0o777)
            shutil.rmtree(root / '.git')
            command('bash', 'scripts/compose', 'config', cwd=root, env=env)
            self.assertEqual({}, json.loads((root / '.build-metadata.json').read_text()))


@unittest.skipUnless(os.environ.get('WALLTAKER_TEST_DOCKER_METADATA') == '1',
                     'Set WALLTAKER_TEST_DOCKER_METADATA=1 to build isolated test images')
class DockerMetadataTest(unittest.TestCase):
    def test_direct_compose_source_rebuilds_metadata_without_rebuilding_frontend(self):
        prefix = 'walltaker-footer-test-' + uuid.uuid4().hex[:12]
        images = []
        with tempfile.TemporaryDirectory(prefix='walltaker-footer-build-') as directory:
            root = Path(directory)
            # Copy the reviewed working sources, never the developer's .git or
            # environment files. Only disposable fixture commits are created.
            names = command('git', 'ls-files', '--cached', '--others', '--exclude-standard', cwd=ROOT).splitlines()
            for name in names:
                source = ROOT / name
                if source.is_file():
                    target = root / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, target)
            command('git', 'init', '-q', cwd=root)
            command('git', 'config', 'user.name', 'Footer build test', cwd=root)
            command('git', 'config', 'user.email', 'footer@example.test', cwd=root)
            command('git', 'config', 'http.extraHeader', 'BUILD_ONLY_CREDENTIAL_SENTINEL', cwd=root)
            command('git', 'add', '.', cwd=root)
            previous_layers = None
            identities = []
            try:
                for index, phase in enumerate(['fresh', 'next', 'backend', 'missing']):
                    if phase == 'missing':
                        shutil.rmtree(root / '.git')
                        expected = None
                    else:
                        if phase == 'backend':
                            backend = root / 'apps/wallpaper-api/src/server.js'
                            backend.write_text(backend.read_text() + '\n// Backend-only deployment fixture.\n')
                            command('git', 'add', '.', cwd=root)
                        stamp = f'2026-01-0{index + 1}T12:00:00Z'
                        env = {**os.environ, 'GIT_AUTHOR_DATE': stamp, 'GIT_COMMITTER_DATE': stamp}
                        command('git', 'commit', '-q', '--allow-empty', '-m', phase, cwd=root, env=env)
                        expected = command('git', 'rev-parse', 'HEAD', cwd=root)
                        identities.append({'COMMIT_HASH': expected, 'RELEASE_CREATED_AT': stamp})
                    tag = prefix + ':' + phase
                    images.append(tag)
                    print('Building isolated footer fixture:', phase, flush=True)
                    log = command('docker', 'build', '--progress=plain', '-f', 'apps/web/Dockerfile',
                                  '--build-arg', 'APP_DIR=apps/web', '--build-arg', 'WORKSPACE=@walltaker/web',
                                  '-t', tag, '.', cwd=root)
                    if previous_layers is not None:
                        cached_frontend_runs = re.findall(r'(#[0-9]+) \[frontend [^\]]+\] RUN [^\n]+', log)
                        self.assertGreaterEqual(len(cached_frontend_runs), 2, log)
                        for step in cached_frontend_runs:
                            self.assertIn(step + ' CACHED', log)
                    script = """
                      import fs from 'node:fs';
                      import {deploymentMetadata} from './src/deployment-metadata.js';
                      import {layout} from './src/templates/layout.js';
                      import {html} from './src/templates/html.js';
                      const env=deploymentMetadata();
                      const view={env,user:null,users:new Map(),graph:{},flash:{},csrf:'',
                        baseUrl:'http://localhost',asset:name=>'/assets/'+name,
                        stream:()=>html``,globalStream:()=>html``};
                      const page=String(layout(view,html`test`,'Footer test'));
                      const forbidden=['/.git','/checkout','/app/web/.git','/app/source/.git','/usr/bin/git'];
                      console.log(JSON.stringify({env,footer:page.match(/<footer>([\\s\\S]*?)<\\/footer>/)[1],
                        leaked:forbidden.filter(path=>fs.existsSync(path))}));
                    """
                    value = json.loads(command('docker', 'run', '--rm', '--network', 'none',
                        '-e', 'COMMIT_HASH=' + 'a' * 40, '-e', 'COMMIT_LINK=https://example.com/stale',
                        '-e', 'RELEASE_CREATED_AT=2000-01-01T00:00:00Z',
                        '--entrypoint', 'node', tag, '--input-type=module', '-e', script))
                    self.assertEqual([], value['leaked'])
                    if expected:
                        self.assertEqual(expected, value['env']['COMMIT_HASH'])
                        self.assertEqual(stamp.replace('Z', '.000Z'), value['env']['RELEASE_CREATED_AT'])
                        self.assertIn('https://github.com/Lycraon/walltaker-node/commit/' + expected, value['footer'])
                        self.assertIn('#' + expected[:9], value['footer'])
                        self.assertRegex(value['footer'], r'#[a-f0-9]{9} \d+ days ago')
                    else:
                        self.assertEqual({}, value['env'])
                        self.assertIn('Commit unavailable', value['footer'])
                    layers = json.loads(command('docker', 'image', 'inspect', tag))[0]['RootFS']['Layers']
                    if previous_layers is not None:
                        self.assertEqual(previous_layers[:-1], layers[:-1])
                        self.assertNotEqual(previous_layers[-1], layers[-1])
                    previous_layers = layers
                    print('Verified footer and cache:', phase, expected or 'unavailable', flush=True)
                # Preview recreation refreshes metadata through its file mount,
                # even while using the same frontend image throughout.
                preview = root / '.build-metadata.json'
                for identity in identities[1:]:
                    preview.write_text(json.dumps(identity))
                    value = json.loads(command('docker', 'run', '--rm', '--network', 'none',
                        '--mount', f'type=bind,src={preview},dst=/app/web/build-metadata.json,readonly',
                        '--entrypoint', 'node', images[0], '--input-type=module', '-e', script))
                    self.assertEqual(identity['COMMIT_HASH'], value['env']['COMMIT_HASH'])
                    self.assertIn('/commit/' + identity['COMMIT_HASH'], value['footer'])
                print('Verified preview metadata refresh without rebuilding its image', flush=True)
            finally:
                if images:
                    subprocess.run(['docker', 'image', 'rm', '-f', *images], check=False, stdout=subprocess.DEVNULL)


if __name__ == '__main__':
    unittest.main()
