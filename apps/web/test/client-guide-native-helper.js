import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Optional native checks require the client's real dependencies, supplied by env.
// The only replaced code is the platform hook, endpoint and retry interval.
export async function checkNativeGuide(t, language, source) {
  const { WebSocketServer, WebSocket } = await import('../../cable/node_modules/ws/wrapper.mjs');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const directory = await mkdtemp(join(tmpdir(), 'walltaker-guide-'));
  let child,
    output = '',
    errors = '',
    closed = false,
    exitCode;
  t.after(async () => {
    if (child && !closed) child.kill('SIGTERM');
    for (const client of server.clients) client.terminate();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const until = async (predicate) => {
    const deadline = Date.now() + 10000;
    while (!predicate()) {
      assert.ok(!closed, 'Client exited early: ' + output + '\n' + errors);
      assert.ok(Date.now() < deadline, 'Client timed out: ' + output + '\n' + errors);
      await delay(10);
    }
  };
  const url = 'ws://127.0.0.1:' + server.address().port + '/cable';
  source = source.replaceAll('wss://example.test/cable', url);
  let executable, args;
  if (language === 'python') {
    source =
      'import time\n' +
      source
        .replace('def set_wallpaper(url):', 'attempts = {}\n\ndef set_wallpaper(url):')
        .replace('timeout=5', 'timeout=0.05');
    source = source.replace(
      'print(f"Set wallpaper to {url}")',
      `attempts[url] = attempts.get(url, 0) + 1
    print("ATTEMPT", url, flush=True)
    if url == "primary-A" or (url == "backup-A" and attempts[url] == 1):
        raise RuntimeError("Simulated failure")
    if url == "slow-B":
        print("SLOW_START", flush=True)
        time.sleep(0.2)
    print("APPLIED", url, flush=True)`,
    );
    const filename = join(directory, 'client.py');
    await writeFile(filename, source);
    executable = process.env.WALLTAKER_GUIDE_PYTHON;
    args = [filename];
  } else {
    source =
      '#include <map>\n#include <stdexcept>\n' +
      source.replace('std::chrono::seconds(5)', 'std::chrono::milliseconds(50)');
    source = source.replace(
      'std::cout << "Set wallpaper to " << url << std::endl;',
      `static std::map<std::string, int> attempts;
  std::cout << "ATTEMPT " << url << std::endl;
  if (url == "primary-A" || (url == "backup-A" && ++attempts[url] == 1)) throw std::runtime_error("Simulated failure");
  if (url == "slow-B") { std::cout << "SLOW_START" << std::endl; std::this_thread::sleep_for(std::chrono::milliseconds(200)); }
  std::cout << "APPLIED " << url << std::endl;`,
    );
    const filename = join(directory, 'client.cpp');
    await writeFile(filename, source);
    executable = join(directory, 'client');
    args = [];
    await promisify(execFile)('g++', [
      '-std=c++17',
      '-pthread',
      '-DIXWEBSOCKET_USE_TLS',
      '-DIXWEBSOCKET_USE_OPEN_SSL',
      '-DIXWEBSOCKET_USE_ZLIB',
      '-I' + process.env.WALLTAKER_GUIDE_CPP_INCLUDE,
      '-I' + process.env.WALLTAKER_GUIDE_JSON_INCLUDE,
      filename,
      '-L' + process.env.WALLTAKER_GUIDE_CPP_LIB,
      '-Wl,-rpath,' + process.env.WALLTAKER_GUIDE_CPP_LIB,
      '-lixwebsocket',
      '-o',
      executable,
    ]);
  }
  const sockets = [],
    subscriptions = [],
    pongs = [];
  const envelope = (socket, message) =>
    socket.send(JSON.stringify({ identifier: subscriptions[sockets.indexOf(socket)], message }));
  server.on('connection', (socket) => {
    const index = sockets.push(socket) - 1;
    socket.on('pong', () => pongs.push(Date.now()));
    socket.on('message', (raw) => {
      const command = JSON.parse(raw.toString());
      if (command.command === 'subscribe') subscriptions[index] = command.identifier;
    });
    socket.send(JSON.stringify({ type: 'welcome' }));
  });
  const pingTimer = setInterval(() => {
    for (const socket of server.clients)
      if (socket.readyState === WebSocket.OPEN) {
        socket.ping('audit');
        socket.send(JSON.stringify({ type: 'ping', message: Date.now() }));
      }
  }, 20);
  t.after(() => clearInterval(pingTimer));
  child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('error', (error) => {
    errors += error.message;
    closed = true;
  });
  child.stdout.on('data', (data) => {
    output += data;
  });
  child.stderr.on('data', (data) => {
    errors += data;
  });
  child.on('close', (code) => {
    exitCode = code;
    closed = true;
  });
  await until(() => subscriptions[0]);
  assert.equal(JSON.parse(subscriptions[0]).channel, 'LinkChannel');
  sockets[0].send('not JSON');
  sockets[0].send('[]');
  sockets[0].send(JSON.stringify({ type: 'confirm_subscription', identifier: subscriptions[0] }));
  envelope(sockets[0], 42);
  envelope(sockets[0], { type: 'user', success: true, user: { username: 'apple' } });
  envelope(sockets[0], { success: true, post_url: 'primary-A', post_url_backup: 'backup-A' });
  await until(() => output.includes('APPLIED backup-A'));
  envelope(sockets[0], { success: true, post_url: 'primary-A', post_url_backup: 'backup-A', online: false });
  envelope(sockets[0], { success: true, post_url: 'slow-B' });
  await until(() => output.includes('SLOW_START'));
  const pongsBefore = pongs.length;
  envelope(sockets[0], { success: true, post_url: 'obsolete' });
  envelope(sockets[0], { success: true, post_url: 'latest-C' });
  await until(() => output.includes('APPLIED latest-C'));
  assert.ok(pongs.length >= pongsBefore + 3, 'Socket must answer pings during slow wallpaper work');
  sockets[0].close(1012, 'restart');
  await until(() => subscriptions[1]);
  envelope(sockets[1], { success: true, post_url: 'latest-C' });
  envelope(sockets[1], { success: true, post_url: 'final-D' });
  await until(() => output.includes('APPLIED final-D'));
  sockets[1].send(JSON.stringify({ type: 'disconnect', reason: 'unauthorized', reconnect: false }));
  await delay(language === 'cpp' ? 1200 : 100);
  if (language === 'cpp') child.stdin.end('\n');
  await until(() => closed);
  assert.equal(exitCode, 0, errors);
  assert.equal(sockets.length, 2, 'Permanent disconnect must not reconnect');
  assert.deepEqual(
    output.split('\n').filter((line) => line.startsWith('APPLIED ')),
    ['APPLIED backup-A', 'APPLIED slow-B', 'APPLIED latest-C', 'APPLIED final-D'],
  );
  assert.equal(output.split('\n').filter((line) => line === 'ATTEMPT primary-A').length, 2);
  assert.equal(output.split('\n').filter((line) => line === 'ATTEMPT backup-A').length, 2);
}
