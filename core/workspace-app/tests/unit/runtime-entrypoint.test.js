/**
 * The generic stack sets the entrypoint itself (webship/workspace#1051).
 *
 * A project of the generic stack runs its web container from an image an application names (`rt_stack image <name>`)
 * with the stack's own command. Without an entrypoint of its own the image's ENTRYPOINT stayed and got the command as
 * its arguments: Meilisearch's (tini) ran it, Jellyfin's (the server itself) took it as its own and exited (1).
 *
 * Docker Compose and Podman: `entrypoint: []` clears the image's, and `init: true` puts the runtime's init in front of
 * the stack's start, so orphans are reaped and the stop is passed on, as an image's own tini did, for every image.
 * Kubernetes: the container's `command:` is its entrypoint already (no `args:`), so the image's is never run.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');
const STACKS = path.join(__dirname, '..', '..', '..', 'config', 'runtimes');
const JELLYFIN = 'docker.io/jellyfin/jellyfin@sha256:fea863d0cd9ec445985d9c75fc6ed64e38a1d2766cf0c250a33d553f4fc1b771';
const START = '["setpriv", "--reuid=www-data", "--regid=www-data", "--init-groups", "--", "bash", "/var/www/html/.webship/runtime/start.sh"]';
const DAEMONS = '["setpriv", "--reuid=www-data", "--regid=www-data", "--init-groups", "--", "bash", "/var/www/html/.webship/runtime/daemons.sh"]';

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-entry-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  // The image probe of rt_stack (`docker run --entrypoint /bin/sh <image> -c 'command -v apt-get …'`) says apt-get.
  for (const cli of ['docker', 'podman', 'ddev', 'kind']) fs.writeFileSync(path.join(dir, 'bin', cli), '#!/usr/bin/env bash\n[ -t 0 ] || cat > /dev/null\ntrue\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'bin', 'kubectl'), '#!/usr/bin/env bash\ncase "$*" in *"get nodes"*) printf 172.18.0.2 ;; esac\n', { mode: 0o755 });
  return dir;
}

function run(dir, cwd, script, env = {}) {
  const r = spawnSync('bash', ['-c', `RT_STACKS=${STACKS}; source ${SCRIPTS}/functions/fun-runtime.sh; RT_STACKS=${STACKS}; ${script}`],
    { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, HOME: dir, WORKSPACE_ROOT: path.join(SCRIPTS, '..', '..'), ...env } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return r.stdout + r.stderr;
}

/** A Jellyfin-like project on a runtime: the generic stack with the application's own image, a server and a task. */
function jellyfin(dir, runtime) {
  const p = path.join(dir, `jf${runtime}`); fs.mkdirSync(p);
  run(dir, p, `ddev config --project-type=generic --webserver-type=generic --omit-containers=db --project-name=jf${runtime}`, { WORKSPACE_RUNTIME: runtime });
  run(dir, p, `rt_stack image ${JELLYFIN} && rt_serve 8096 '/jellyfin/jellyfin --datadir /var/www/html/data' && rt_daemon tick 'while sleep 60 ; do : ; done'`);
  return p;
}

const service = (compose, name) => {
  const at = compose.indexOf(`\n  ${name}:\n`);
  assert.ok(at > -1, `${name} in compose.yaml`);
  const rest = compose.slice(at + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n|\n[a-z]/);
  return end === -1 ? rest : rest.slice(0, end + 1);
};

test('Docker Compose and Podman: the web service clears the image\'s ENTRYPOINT and runs the stack\'s start behind the runtime\'s init', () => {
  const dir = sandbox();
  for (const runtime of ['docker', 'podman']) {
    const compose = fs.readFileSync(path.join(jellyfin(dir, runtime), 'compose.yaml'), 'utf8');
    const web = service(compose, 'web');
    assert.match(web, new RegExp(`\\n {8}BASE_IMAGE: "${JELLYFIN.replace(/[.@]/g, '\\$&')}"\\n`), runtime);
    assert.match(web, /\n {4}entrypoint: \[\]\n {4}init: true\n {4}command: \["setpriv"/, `${runtime}: entrypoint, init, then the command`);
    assert.ok(web.includes(`    command: ${START}\n`), runtime);
    // The tasks beside the server run from the same image: the same entrypoint and init.
    const daemons = service(compose, 'daemons');
    assert.match(daemons, /\n {4}entrypoint: \[\]\n {4}init: true\n/, `${runtime}: daemons`);
    assert.ok(daemons.includes(`    command: ${DAEMONS}\n`), runtime);
  }
});

test('written again, the entrypoint stays; the php stack\'s web service keeps its image\'s entrypoint (Apache\'s)', () => {
  const dir = sandbox();
  const p = jellyfin(dir, 'docker');
  run(dir, p, 'ddev config', { WORKSPACE_RUNTIME: 'docker' });
  assert.match(service(fs.readFileSync(path.join(p, 'compose.yaml'), 'utf8'), 'web'), /\n {4}entrypoint: \[\]\n {4}init: true\n/);
  const php = path.join(dir, 'php'); fs.mkdirSync(php);
  run(dir, php, 'ddev config --project-type=drupal --docroot=web --project-name=php', { WORKSPACE_RUNTIME: 'docker' });
  assert.doesNotMatch(service(fs.readFileSync(path.join(php, 'compose.yaml'), 'utf8'), 'web'), /entrypoint|init: true/);
});

test('Kubernetes: the web and daemons containers\' command is their entrypoint (no args), so the image\'s ENTRYPOINT never runs', () => {
  const dir = sandbox();
  const p = jellyfin(dir, 'kubernetes');
  const manifests = fs.readdirSync(path.join(p, 'k8s')).map((f) => fs.readFileSync(path.join(p, 'k8s', f), 'utf8')).join('\n');
  assert.ok(manifests.includes(`          command: ${START}\n`), manifests);
  assert.ok(manifests.includes(`          command: ${DAEMONS}\n`));
  assert.doesNotMatch(manifests, /\n\s+args:/, 'no args: command replaces the image\'s ENTRYPOINT and its CMD');
});
