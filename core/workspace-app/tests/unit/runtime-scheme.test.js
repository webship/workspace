/**
 * A project's address off DDEV can be https when its platform serves TLS itself (webship/workspace#1023).
 *
 * A runtime hook says so after `ddev config` (`rt_scheme https`, or `rt_meta_set scheme https <root>`); rt_url, the
 * suite's LAUNCH_URL and the dashboard's row link (project-runtime.js urlOf) then say https://, http staying the
 * default. The scheme is kept in the x-webship block when `ddev config` writes the files again.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');
const STACKS = path.join(__dirname, '..', '..', '..', 'config', 'runtimes');
const rt = require('../../project-runtime');

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-scheme-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  for (const cli of ['docker', 'podman', 'ddev', 'kubectl', 'kind', 'lando']) {
    fs.writeFileSync(path.join(dir, 'bin', cli), '#!/usr/bin/env bash\n[ -t 0 ] || cat > /dev/null\n', { mode: 0o755 });
  }
  return dir;
}

/** Runs `script` with the layer sourced in `cwd`, the cluster's node at 172.18.0.2. */
function run(dir, cwd, script, env = {}) {
  const r = spawnSync('bash', ['-c', `RT_STACKS=${STACKS}; source ${SCRIPTS}/functions/fun-runtime.sh; RT_STACKS=${STACKS};
rt_k8s_node_ip() { echo 172.18.0.2 ; } ; rt_k8s_cluster() { return 0 ; } ; rt_k8s_free_nodeport() { echo 30090 ; } ; rt_k8s_write() { return 0 ; } ; rt_memory_k8s() { return 0 ; }
${script}`], { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, WORKSPACE_ROOT: path.join(SCRIPTS, '..', '..'), ...env } });
  return { out: r.stdout + r.stderr, status: r.status };
}

const meta = (file) => (fs.readFileSync(file, 'utf8').match(/^ {2}scheme: (.*)$/m) || [])[1];

test('docker: http by default; rt_scheme https makes rt_url https, and it stays when ddev config writes again', () => {
  const dir = sandbox();
  const p = path.join(dir, 'vw'); fs.mkdirSync(p);
  run(dir, p, 'ddev config --project-type=php --project-name=vw --auto', { WORKSPACE_RUNTIME: 'docker' });
  const compose = path.join(p, 'compose.yaml');
  assert.match(run(dir, p, 'rt_url').out, /^http:\/\/127\.0\.0\.1:\d+$/m);
  assert.strictEqual(meta(compose), undefined, 'no scheme written by default');
  assert.strictEqual(rt.urlOf(rt.readProject(p)).slice(0, 7), 'http://');

  assert.strictEqual(run(dir, p, 'rt_scheme https').status, 0);
  assert.strictEqual(meta(compose), 'https');
  const url = run(dir, p, 'rt_url').out.trim();
  assert.match(url, /^https:\/\/127\.0\.0\.1:\d+$/);
  assert.strictEqual(rt.urlOf(rt.readProject(p)), url, 'the row link is the same address');
  assert.strictEqual(rt.readProject(p).scheme, 'https');

  // `ddev config` again (a plugin's rt_serve, rt_stack, rt_memory all run it): the scheme is kept.
  run(dir, p, 'ddev config --php-version=8.4', { WORKSPACE_RUNTIME: 'docker' });
  assert.strictEqual(meta(compose), 'https');
  assert.match(run(dir, p, 'rt_url').out, /^https:\/\//m);

  // Back to the default.
  run(dir, p, 'rt_scheme http');
  assert.match(run(dir, p, 'rt_url').out, /^http:\/\//m);
  run(dir, p, 'ddev config --php-version=8.3', { WORKSPACE_RUNTIME: 'docker' });
  assert.strictEqual(meta(compose), undefined, 'http is the default and is not written again');
});

test('rt_meta_set scheme https works the same; any value but https reads as http', () => {
  const dir = sandbox();
  const p = path.join(dir, 'raw'); fs.mkdirSync(p);
  run(dir, p, 'ddev config --project-type=php --project-name=raw --auto', { WORKSPACE_RUNTIME: 'podman' });
  run(dir, p, `rt_meta_set scheme https "${p}"`);
  assert.match(run(dir, p, 'rt_url').out, /^https:\/\/127\.0\.0\.1:\d+$/m);
  run(dir, p, `rt_meta_set scheme 'javascript' "${p}"`);
  assert.match(run(dir, p, 'rt_url').out, /^http:\/\/127\.0\.0\.1:\d+$/m);
  assert.match(rt.urlOf(rt.readProject(p)), /^http:\/\/127\.0\.0\.1:\d+$/);
  run(dir, p, 'ddev config', { WORKSPACE_RUNTIME: 'podman' });
  assert.strictEqual(meta(path.join(p, 'compose.yaml')), undefined, 'a value that is not https is not carried over');
});

test('rt_scheme refuses anything but http or https, and a folder with no project; on DDEV it changes nothing', () => {
  const dir = sandbox();
  const p = path.join(dir, 'x'); fs.mkdirSync(p);
  let r = run(dir, p, 'rt_scheme ftp');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.out, /http or https/);
  r = run(dir, p, 'rt_scheme https');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.out, /no project/);
  const d = path.join(dir, 'd'); fs.mkdirSync(path.join(d, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(d, '.ddev', 'config.yaml'), 'name: d\ntype: php\n');
  assert.strictEqual(run(dir, d, 'rt_scheme https').status, 0);
  assert.strictEqual(fs.readFileSync(path.join(d, '.ddev', 'config.yaml'), 'utf8'), 'name: d\ntype: php\n');
  assert.match(run(dir, d, 'rt_url').out, /^https:\/\/d\.ddev\.site$/m);
});

test('kubernetes: the node\'s address and the NodePort, with the scheme', () => {
  const dir = sandbox();
  const p = path.join(dir, 'k'); fs.mkdirSync(p);
  run(dir, p, 'ddev config --project-type=php --project-name=k --auto', { WORKSPACE_RUNTIME: 'kubernetes' });
  assert.match(run(dir, p, 'rt_url').out, /^http:\/\/172\.18\.0\.2:\d+$/m);
  run(dir, p, 'rt_scheme https');
  assert.match(run(dir, p, 'rt_url').out, /^https:\/\/172\.18\.0\.2:\d+$/m);
  run(dir, p, 'ddev config', { WORKSPACE_RUNTIME: 'kubernetes' });
  assert.strictEqual(meta(path.join(p, 'compose.yaml')), 'https');
});

test('lando: a port of this machine takes the scheme, and keeps it when .lando.yml is written again', () => {
  const dir = sandbox();
  const p = path.join(dir, 'l'); fs.mkdirSync(p);
  run(dir, p, 'ddev config --project-type=php --project-name=l --auto', { WORKSPACE_RUNTIME: 'lando' });
  assert.match(run(dir, p, 'rt_url').out, /^http:\/\/127\.0\.0\.1:\d+$/m);
  run(dir, p, 'rt_scheme https');
  run(dir, p, 'ddev config --php-version=8.4', { WORKSPACE_RUNTIME: 'lando' });
  assert.strictEqual(meta(path.join(p, '.lando.yml')), 'https');
  const url = run(dir, p, 'rt_url').out.trim();
  assert.match(url, /^https:\/\/127\.0\.0\.1:\d+$/);
  assert.strictEqual(rt.urlOf(rt.readProject(p)), url);
});

test('urlOf: http unless the project says https; the mailbox stays http', () => {
  assert.strictEqual(rt.urlOf({ runtime: 'docker', port: '41001' }), 'http://127.0.0.1:41001');
  assert.strictEqual(rt.urlOf({ runtime: 'docker', port: '41001', scheme: 'https' }), 'https://127.0.0.1:41001');
  assert.strictEqual(rt.urlOf({ runtime: 'podman', port: '41002', scheme: 'gopher' }), 'http://127.0.0.1:41002');
  assert.strictEqual(rt.urlOf({ runtime: 'ddev', name: 's', scheme: 'http' }), 'https://s.ddev.site', 'DDEV is DDEV\'s');
  assert.strictEqual(rt.mailUrlOf({ runtime: 'docker', mailPort: '42001', scheme: 'https' }), 'http://127.0.0.1:42001');
});
