#!/usr/bin/env node
/**
 * The host side of a project's named app commands (webship/workspace#1056).
 *
 *   node app-command-helper.js <socket> <project root> -- <exec prefix...>
 *
 * Off DDEV a project's suite runs in the core's tests container, which has no docker, podman or kubectl. A platform
 * plugin declares commands the suite may run in the app's own container (rt_test_command <name>: the script in
 * <root>/.webship/test-commands/<name>.sh). rt_tests_run starts this helper for the length of one run, on a socket in
 * a private folder that only that run's tests container sees, and stops it after.
 *
 * - The commands are read once, here, at the start: regular files only, never a symlink, 64 KiB at most. That is the
 *   allow-list of the run; what the suite writes into the project folder meanwhile cannot add or change one.
 * - The exec prefix is the runtime layer's, for this project's web container only (`docker compose exec -T -u
 *   www-data web`, `kubectl … exec -i deploy/web -c web -- runuser -u www-data --`). This appends `bash -c <script>`:
 *   nothing a caller sends ever reaches a command line. A call carries a name and its input (stdin), no arguments.
 * - At most 4 calls at once, 1 MiB of input each, 300 s each (WEBSHIP_APP_COMMAND_TIMEOUT), killed after.
 *
 * The protocol: the client sends one JSON line {"name": "<name>"}, then its input, then ends its side. The helper
 * answers in frames, one byte of type (1 stdout, 2 stderr, 3 the exit code as text), four bytes of length, the bytes.
 */
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_SCRIPT = 64 * 1024;
const MAX_INPUT = 1024 * 1024;
const MAX_CALLS = 4;
const TIMEOUT_MS = Math.max(1, Number(process.env.WEBSHIP_APP_COMMAND_TIMEOUT) || 300) * 1000;

/** The project's declared commands, read once: Map(name -> script). */
function readCommands(root) {
  const dir = path.join(root, '.webship', 'test-commands');
  const out = new Map();
  let names = [];
  try {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory()) return out;
    names = fs.readdirSync(dir);
  } catch (_) { return out; }
  for (const file of names.sort()) {
    const m = file.match(/^(.+)\.sh$/);
    if (!m || !NAME.test(m[1])) continue;
    const full = path.join(dir, file);
    const st = fs.lstatSync(full);
    if (!st.isFile() || st.size > MAX_SCRIPT) {
      process.stderr.write(`app commands: ${file} is not a regular file of at most 64 KiB, so it is not offered.\n`);
      continue;
    }
    out.set(m[1], fs.readFileSync(full, 'utf8'));
  }
  return out;
}

function frame(type, data) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  const head = Buffer.alloc(5);
  head.writeUInt8(type, 0);
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

function serve(socketPath, root, prefix) {
  const commands = readCommands(root);
  let calls = 0;
  const server = net.createServer({ allowHalfOpen: true }, (sock) => {
    let head = Buffer.alloc(0);
    let child = null;
    let input = 0;
    let done = false;
    const finish = (code, message) => {
      if (done) return;
      done = true;
      if (message) sock.write(frame(2, `${message}\n`));
      sock.end(frame(3, String(code)));
    };
    sock.on('error', () => { if (child) child.kill('SIGKILL'); });
    sock.on('data', (chunk) => {
      if (child) {
        input += chunk.length;
        if (input > MAX_INPUT) { child.kill('SIGKILL'); return finish(1, 'app commands: more than 1 MiB of input.'); }
        if (child.stdin.writable) child.stdin.write(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const nl = head.indexOf(10);
      if (nl === -1) { if (head.length > 4096) finish(2, 'app commands: no request.'); return; }
      let name = '';
      try { name = String(JSON.parse(head.subarray(0, nl).toString('utf8')).name || ''); } catch (_) { /* refused below */ }
      const rest = head.subarray(nl + 1);
      if (!NAME.test(name) || !commands.has(name)) {
        const offered = [...commands.keys()].join(', ') || 'none';
        return finish(2, `app commands: '${name.slice(0, 64)}' is not a command this project declared (rt_test_command). Declared: ${offered}.`);
      }
      if (calls >= MAX_CALLS) return finish(2, `app commands: ${MAX_CALLS} calls are running already.`);
      calls += 1;
      let released = false;
      const release = () => { if (!released) { released = true; calls -= 1; } };
      child = spawn(prefix[0], [...prefix.slice(1), 'bash', '-c', commands.get(name)], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { child.kill('SIGKILL'); finish(124, `app commands: ${name} took more than ${TIMEOUT_MS / 1000} s, and was stopped.`); }, TIMEOUT_MS);
      child.stdout.on('data', (d) => { if (!done) sock.write(frame(1, d)); });
      child.stderr.on('data', (d) => { if (!done) sock.write(frame(2, d)); });
      child.stdin.on('error', () => {});
      child.on('error', (e) => { clearTimeout(timer); release(); finish(127, `app commands: ${e.message}`); });
      child.on('close', (code, signal) => { clearTimeout(timer); release(); finish(code === null ? 128 + (signal === 'SIGKILL' ? 9 : 15) : code); });
      input = rest.length;
      if (rest.length) child.stdin.write(rest);
    });
    sock.on('end', () => { if (child && child.stdin.writable) child.stdin.end(); });
  });
  try { fs.unlinkSync(socketPath); } catch (_) { /* none yet */ }
  server.listen(socketPath, () => {
    fs.chmodSync(socketPath, 0o600);
    process.stdout.write(`app commands: ${[...commands.keys()].join(', ') || 'none'}\n`);
  });
  const stop = () => { server.close(); try { fs.unlinkSync(socketPath); } catch (_) { /* gone */ } process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // Never outlives the run that started it: a run killed before it could stop the helper leaves no listener behind.
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) stop(); }, 2000).unref();
  return server;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const sep = argv.indexOf('--');
  if (argv.length < 4 || sep !== 2) {
    process.stderr.write('usage: app-command-helper.js <socket> <project root> -- <exec prefix...>\n');
    process.exit(2);
  }
  serve(argv[0], argv[1], argv.slice(3));
}

module.exports = { readCommands, frame, serve };
