/**
 * The Kubernetes runtime's cluster (webship/workspace#1038): a kind cluster that is there is never created again. Its
 * node is started when it is stopped and its API server is waited for (/readyz, up to RT_K8S_READY_WAIT seconds); only
 * a cluster kind does not know is created; one that does not answer in time is reported, not created again.
 *
 * Stand-in docker, kind and kubectl on PATH play the node and the API server and record what is called; nothing is
 * started.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');

const SANDBOX_RE = /^ws-kind-cluster-[A-Za-z0-9]{6}$/;
const sandboxes = [];

/** Remove a folder of this test's sandboxes, never a path outside one. */
function removeInSandbox(target) {
  const parts = path.relative(os.tmpdir(), path.resolve(target)).split(path.sep);
  assert.ok(SANDBOX_RE.test(parts[0]) && !parts.includes('..'), `refused to remove ${target}: not in a sandbox of this test`);
  fs.rmSync(target, { recursive: true, force: true });
}
after(() => { for (const dir of sandboxes) removeInSandbox(dir); });

/**
 * A sandbox with stand-ins:
 * - docker: `inspect` answers the node's state (state: 'running', 'exited', or '' for no such container); `start` makes
 *   it running;
 * - kind: `get clusters` lists the cluster when known; `create cluster` is recorded;
 * - kubectl: `get --raw /readyz` answers ok once the node is running and `readyAfter` checks have been made (Infinity:
 *   never).
 */
function sandbox({ state, known, readyAfter }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-kind-cluster-'));
  sandboxes.push(dir);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(dir, 'state'), state);
  fs.writeFileSync(path.join(dir, 'checks'), '0');
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
echo "docker $*" >> "${log}"
if [ "$1" = inspect ] ; then s="$(cat "${dir}/state")" ; [ -n "$s" ] || exit 1 ; echo "$s" ; exit 0 ; fi
if [ "$1" = start ] ; then echo running > "${dir}/state" ; exit 0 ; fi
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'kind'), `#!/usr/bin/env bash
echo "kind $*" >> "${log}"
if [ "$1 $2" = "get clusters" ] ; then ${known ? 'echo webship' : 'true'} ; exit 0 ; fi
cat > /dev/null
exit 0
`, { mode: 0o755 });
  const after = Number.isFinite(readyAfter) ? readyAfter : 1e9;
  fs.writeFileSync(path.join(bin, 'kubectl'), `#!/usr/bin/env bash
echo "kubectl $*" >> "${log}"
case "$*" in *"get --raw /readyz"*)
  n=$(( $(cat "${dir}/checks") + 1 )) ; echo $n > "${dir}/checks"
  [ "$(cat "${dir}/state")" = running ] && [ "$n" -gt ${after} ] && { echo ok ; exit 0 ; } ; exit 1 ;;
esac
exit 1
`, { mode: 0o755 });
  // A sleep that does not wait: the loop's time is counted, not spent.
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  return { dir, log };
}

function run(s, env = {}) {
  const r = spawnSync('bash', ['-c', `source ${SCRIPTS}/functions/fun-runtime.sh ; rt_k8s_cluster ; echo "status $?"`],
    { cwd: s.dir, encoding: 'utf8', env: { ...process.env, PATH: `${s.dir}/bin:${process.env.PATH}`, HOME: s.dir, WORKSPACE_ROOT: '/home/someone/workspace', WORKSPACE_KUBE_CONTEXT: '', ...env } });
  const calls = fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8') : '';
  return { out: (r.stdout || '') + (r.stderr || ''), calls };
}

test('a cluster whose API server answers is used as it is: nothing started, nothing created', () => {
  const s = sandbox({ state: 'running', known: true, readyAfter: 0 });
  const r = run(s);
  assert.match(r.out, /^status 0$/m);
  assert.doesNotMatch(r.calls, /docker start|kind create/);
});

test('a kind cluster whose node is stopped: the node started, its API server waited for, never created again', () => {
  const s = sandbox({ state: 'exited', known: true, readyAfter: 5 });
  const r = run(s);
  assert.match(r.out, /^status 0$/m, r.out);
  assert.match(r.out, /Starting the node of the kind cluster webship \(webship-control-plane\)\./);
  assert.match(r.calls, /^docker start webship-control-plane$/m);
  assert.doesNotMatch(r.calls, /kind create/, 'a cluster kind knows is never created again');
  assert.ok((r.calls.match(/get --raw \/readyz/g) || []).length >= 6, 'its API server waited for');
});

test('a kind node that is running but not answering yet (just started): waited for, not started again, not created', () => {
  const s = sandbox({ state: 'running', known: true, readyAfter: 3 });
  const r = run(s);
  assert.match(r.out, /^status 0$/m, r.out);
  assert.doesNotMatch(r.calls, /docker start|kind create/);
});

test('a node container that exists although kind does not list the cluster counts as there', () => {
  const s = sandbox({ state: 'exited', known: false, readyAfter: 1 });
  const r = run(s);
  assert.match(r.out, /^status 0$/m, r.out);
  assert.match(r.calls, /^docker start webship-control-plane$/m);
  assert.doesNotMatch(r.calls, /kind create/);
});

test('a kind cluster that does not answer within the time limit is reported, and not created again', () => {
  const s = sandbox({ state: 'exited', known: true, readyAfter: Infinity });
  const r = run(s, { RT_K8S_READY_WAIT: '10' });
  assert.match(r.out, /^status 1$/m);
  assert.match(r.out, /The kind cluster webship exists but its API server did not answer within 10 s: it is not created again\./);
  assert.doesNotMatch(r.calls, /kind create/);
  assert.strictEqual((r.calls.match(/get --raw \/readyz/g) || []).length, 7, 'checked every 2 s for 10 s, and once at the start');
});

test('a cluster kind does not know, with no node container: created, once', () => {
  const s = sandbox({ state: '', known: false, readyAfter: Infinity });
  const r = run(s);
  assert.match(r.out, /^status 0$/m, r.out);
  assert.match(r.out, /Creating the kind cluster webship \(once\)/);
  assert.strictEqual((r.calls.match(/^kind create cluster --name webship --config - --wait 120s$/gm) || []).length, 1);
  assert.doesNotMatch(r.calls, /docker start/);
});
