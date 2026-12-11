#!/usr/bin/env node
/**
 * A command of the project's app, run from its suite (webship/workspace#1056): node .webship/runtime/app-command.js <name>
 *
 * Written into the project by the Workspace (rt_test_command). <name> is a command the project's platform plugin
 * declared (rt_test_command <name>: .webship/test-commands/<name>.sh); its input is this process's stdin, never a
 * command line, and what it prints and its exit code are this process's. The same words on every runtime:
 *
 * - in the core's tests container (Docker Compose, Podman, Kubernetes), through the run's helper on the host, whose
 *   socket WEBSHIP_APP_SOCKET names: it runs the command in the app's own web container;
 * - on DDEV, where the suite runs in the web container itself (IS_DDEV_PROJECT), the script directly.
 */
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const name = process.argv[2] || '';
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) || process.argv.length > 3) {
  process.stderr.write('usage: node .webship/runtime/app-command.js <name>   (its input on stdin, no arguments)\n');
  process.exit(2);
}

const socket = process.env.WEBSHIP_APP_SOCKET;
if (socket) {
  const conn = net.createConnection(socket);
  let buf = Buffer.alloc(0);
  let code = 1;
  conn.on('connect', () => {
    conn.write(`${JSON.stringify({ name })}\n`);
    process.stdin.pipe(conn);
  });
  conn.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      const type = buf.readUInt8(0);
      const body = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      if (type === 1) process.stdout.write(body);
      else if (type === 2) process.stderr.write(body);
      else if (type === 3) code = Number(body.toString()) || 0;
    }
  });
  conn.on('error', (e) => { process.stderr.write(`app command ${name}: the run's helper does not answer (${e.code || e.message}).\n`); process.exit(1); });
  conn.on('close', () => { process.stdin.unpipe(conn); process.stdin.destroy(); process.exitCode = code; });
} else if (process.env.IS_DDEV_PROJECT === 'true') {
  // On DDEV the suite is in the app's web container already.
  const script = path.join(__dirname, '..', 'test-commands', `${name}.sh`);
  if (!fs.existsSync(script)) {
    process.stderr.write(`app command ${name}: not declared in this project (rt_test_command).\n`);
    process.exit(2);
  }
  const child = spawn('bash', [script], { stdio: 'inherit' });
  child.on('close', (c, signal) => { process.exitCode = c === null ? 128 + (signal === 'SIGKILL' ? 9 : 15) : c; });
} else {
  process.stderr.write(`app command ${name}: run the suite through cmd-tools-testing.sh <project> --run, which gives it the app's commands (webship/workspace#1056).\n`);
  process.exit(2);
}
