/**
 * A plugin's memory limits on every runtime (webship/workspace#1044): rt_memory <service> <size> keeps the plugin's
 * value in the project; a person's `memory:` in the plugin's settings wins per service (`none` takes a limit away).
 * Docker Compose and Podman get mem_limit and memswap_limit, Kubernetes resources.limits.memory with requests at a
 * quarter (at least 64Mi), DDEV the layer's own .ddev/docker-compose.webship-memory.yaml. A project with none gets what
 * it got before.
 *
 * Stand-in docker, podman, ddev, kind and kubectl on PATH record what is called; nothing is started.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');
const STACKS = path.join(__dirname, '..', '..', '..', 'config', 'runtimes');

const SANDBOX_RE = /^ws-runtime-memory-[A-Za-z0-9]{6}$/;
const sandboxes = [];

/** Remove a file or a folder of this test's sandboxes, never a path outside one. */
function removeInSandbox(target) {
  const parts = path.relative(os.tmpdir(), path.resolve(target)).split(path.sep);
  assert.ok(SANDBOX_RE.test(parts[0]) && !parts.includes('..'), `refused to remove ${target}: not in a sandbox of this test`);
  fs.rmSync(target, { recursive: true, force: true });
}
after(() => { for (const dir of sandboxes) removeInSandbox(dir); });

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-runtime-memory-'));
  sandboxes.push(dir);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const cli of ['docker', 'podman', 'ddev', 'kind']) {
    fs.writeFileSync(path.join(bin, cli), `#!/usr/bin/env bash\necho "${cli} $*" >> "${dir}/calls.log"\ntrue\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(bin, 'kubectl'), `#!/usr/bin/env bash\necho "kubectl $*" >> "${dir}/calls.log"\ncase "$*" in *"get nodes"*) printf 172.18.0.2 ;; *"get --raw /readyz"*) echo ok ;; esac\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'config'));
  return dir;
}

function run(dir, cwd, script, env = {}) {
  const r = spawnSync('bash', ['-c', `RT_STACKS=${STACKS}; source ${SCRIPTS}/functions/fun-runtime.sh; RT_STACKS=${STACKS}; ${script}`],
    { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, HOME: dir, WORKSPACE_ROOT: path.join(SCRIPTS, '..', '..'), WORKSPACE_CONFIG: path.join(dir, 'config'), ...env } });
  return { out: r.stdout + r.stderr, status: r.status };
}

/** A generic project on a runtime, claimed by a plugin. */
function project(dir, runtime, name, platform = 'meilisearch') {
  const p = path.join(dir, name);
  fs.mkdirSync(p, { recursive: true });
  const r = run(dir, p, `ddev config --project-type=generic --webserver-type=generic --database=postgres:15 --project-name=${name} > /dev/null && rt_claim ${platform} && ddev config > /dev/null`, { WORKSPACE_RUNTIME: runtime });
  assert.strictEqual(r.status, 0, r.out);
  return p;
}

const read = (...f) => fs.readFileSync(path.join(...f), 'utf8');
const settings = (dir, platform, line) => fs.writeFileSync(path.join(dir, 'config', `plugin.${platform}.settings.yml`), `# The plugin's settings.\nallow_writes: false\n${line}\n`);
/** What compose.yaml and k8s/ hold, every file. */
function written(p) {
  const files = ['compose.yaml', ...(fs.existsSync(path.join(p, 'k8s')) ? fs.readdirSync(path.join(p, 'k8s')).filter((f) => f.endsWith('.yaml')).map((f) => `k8s/${f}`) : [])];
  return Object.fromEntries(files.sort().map((f) => [f, read(p, f)]));
}
const service = (p, name) => yaml.load(read(p, 'compose.yaml')).services[name];
function container(p, name) {
  for (const f of fs.readdirSync(path.join(p, 'k8s')).filter((x) => x.endsWith('.yaml'))) {
    const d = yaml.loadAll(read(p, 'k8s', f)).filter(Boolean).find((x) => x.kind === 'Deployment' && x.metadata.name === name);
    if (d) return d.spec.template.spec.containers[0];
  }
  return null;
}

test('no limit set: nothing is written on any runtime, and a config again gives the same files', () => {
  const dir = sandbox();
  for (const runtime of ['docker', 'podman', 'kubernetes']) {
    const p = project(dir, runtime, `none-${runtime}`);
    assert.strictEqual(run(dir, p, 'ddev config > /dev/null').status, 0);
    const before = written(p);
    assert.doesNotMatch(JSON.stringify(before), /mem_limit|memswap_limit|rt_memory|resources:\\n *limits/, runtime);
    assert.strictEqual(run(dir, p, 'ddev config > /dev/null').status, 0);
    assert.deepStrictEqual(written(p), before, `${runtime}: the same files`);
    assert.strictEqual(run(dir, p, 'rt_memory_effective "$PWD"').out.trim(), '', `${runtime}: no limit applies`);
  }
});

test('Meilisearch, 512m on its web service: mem_limit and memswap_limit on Docker and Podman, 512Mi and 128Mi on Kubernetes, written once', () => {
  const dir = sandbox();
  for (const runtime of ['docker', 'podman', 'kubernetes']) {
    const p = project(dir, runtime, `meili-${runtime}`);
    const r = run(dir, p, 'rt_memory web 512m');
    assert.strictEqual(r.status, 0, r.out);
    assert.match(read(p, 'compose.yaml'), /^  memory: "web=512m"$/m, `${runtime}: kept in the x-webship block`);
    // Written again by a config, the limits are there once.
    assert.strictEqual(run(dir, p, 'ddev config > /dev/null && ddev config > /dev/null').status, 0);
    if (runtime === 'kubernetes') {
      assert.deepStrictEqual(container(p, 'web').resources, { limits: { memory: '512Mi' }, requests: { memory: '128Mi' } });
      assert.strictEqual(container(p, 'db').resources, undefined, 'the database keeps what it had');
      // In the manifests once (compose.yaml, which they are written from, carries the compose lines too).
      const k8s = Object.entries(written(p)).filter(([f]) => f.startsWith('k8s/')).map(([, t]) => t).join('');
      assert.strictEqual((k8s.match(/rt_memory, webship\/workspace#1044/g) || []).length, 1);
    } else {
      const web = service(p, 'web');
      assert.deepStrictEqual([web.mem_limit, web.memswap_limit], ['512m', '512m'], runtime);
      assert.strictEqual(service(p, 'db').mem_limit, undefined, 'the database keeps what it had');
      assert.strictEqual((read(p, 'compose.yaml').match(/mem_limit:/g) || []).length, 1, `${runtime}: written once`);
    }
  }
});

test('Twenty (a fixture): 2g on its server and 1g on its worker, a service of its own, on every runtime', () => {
  const dir = sandbox();
  for (const runtime of ['docker', 'podman', 'kubernetes']) {
    const p = project(dir, runtime, `twenty-${runtime}`, 'twenty');
    const r = run(dir, p, 'rt_service worker docker.io/twentycrm/twenty:v1.8.4 --command "yarn worker:prod" && rt_memory web 2g && rt_memory worker 1g');
    assert.strictEqual(r.status, 0, r.out);
    assert.match(read(p, 'compose.yaml'), /^  memory: "web=2g worker=1g"$/m);
    if (runtime === 'kubernetes') {
      assert.deepStrictEqual(container(p, 'web').resources, { limits: { memory: '2Gi' }, requests: { memory: '512Mi' } });
      assert.deepStrictEqual(container(p, 'worker').resources, { limits: { memory: '1Gi' }, requests: { memory: '256Mi' } });
    } else {
      assert.deepStrictEqual([service(p, 'web').mem_limit, service(p, 'web').memswap_limit], ['2g', '2g']);
      assert.deepStrictEqual([service(p, 'worker').mem_limit, service(p, 'worker').memswap_limit], ['1g', '1g']);
    }
  }
});

test('the person\'s setting wins per service, none takes a limit away, and a start says what applies', () => {
  const dir = sandbox();
  for (const runtime of ['docker', 'kubernetes']) {
    const p = project(dir, runtime, `over-${runtime}`);
    assert.strictEqual(run(dir, p, 'rt_memory web 512m && rt_memory db 256m').status, 0);
    settings(dir, 'meilisearch', 'memory: "web=1g"');
    const started = run(dir, p, 'ddev start -y');
    assert.match(started.out, /^memory: web=1g db=256m$/m, `${runtime}: the start says what applies`);
    if (runtime === 'kubernetes') {
      assert.deepStrictEqual(container(p, 'web').resources.limits, { memory: '1Gi' });
      assert.deepStrictEqual(container(p, 'db').resources.limits, { memory: '256Mi' });
    } else {
      assert.strictEqual(service(p, 'web').mem_limit, '1g');
      assert.strictEqual(service(p, 'db').mem_limit, '256m');
    }
    settings(dir, 'meilisearch', "memory: 'web=none' # the person's");
    const again = run(dir, p, 'ddev start -y');
    assert.match(again.out, /^memory: db=256m$/m);
    if (runtime === 'kubernetes') assert.strictEqual(container(p, 'web').resources, undefined);
    else assert.strictEqual(service(p, 'web').mem_limit, undefined);
    // The plugin's value stays in the project: the setting taken away, it applies again.
    settings(dir, 'meilisearch', '');
    assert.match(run(dir, p, 'ddev start -y').out, /^memory: web=512m db=256m$/m);
    removeInSandbox(path.join(dir, 'config', 'plugin.meilisearch.settings.yml'));
  }
});

test('a setting that is no size is left out, and said; the plugin\'s value applies for it', () => {
  const dir = sandbox();
  const p = project(dir, 'docker', 'bad-setting');
  assert.strictEqual(run(dir, p, 'rt_memory web 512m').status, 0);
  settings(dir, 'meilisearch', 'memory: "web=lots worker 2g"');
  const r = run(dir, p, 'rt_memory_effective "$PWD"');
  assert.match(r.out, /memory: web=lots is not a size \(<n>m or <n>g, at least 64m\): left out\./);
  assert.match(r.out, /memory: 'worker' is not <service>=<size>: left out\./);
  assert.match(r.out, /^$/m, 'the web limit is the setting\'s, left out, so none');
});

test('refused before anything is written: a size that is none, too small or of another unit, and a service that is no name', () => {
  const dir = sandbox();
  const p = project(dir, 'docker', 'refused');
  const before = written(p);
  for (const [svc, size] of [['web', '63m'], ['web', '0m'], ['web', '1t'], ['web', 'latest'], ['web', ''], ['Web', '512m'], ['', '512m'], ['web;rm', '512m']]) {
    const r = run(dir, p, `rt_memory '${svc}' '${size}'`);
    assert.strictEqual(r.status, 1, `${svc} ${size}`);
    assert.match(r.out, /^rt_memory: /m);
  }
  assert.deepStrictEqual(written(p), before, 'nothing written');
});

test('DDEV: the layer\'s own .ddev/docker-compose.webship-memory.yaml, never a plugin\'s compose file; none removes it; a refresh says what applies', () => {
  const dir = sandbox();
  const p = path.join(dir, 'ddev-site');
  fs.mkdirSync(path.join(p, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(p, '.ddev', 'config.yaml'), 'name: ddev-site\ntype: php\n');
  fs.writeFileSync(path.join(p, '.ddev', 'config.meilisearch.yaml'), 'web_environment: []\n');
  const own = 'services:\n  meilisearch:\n    image: getmeili/meilisearch:v1.59.0\n    mem_limit: 512m\n';
  fs.writeFileSync(path.join(p, '.ddev', 'docker-compose.meilisearch.yaml'), own);
  settings(dir, 'meilisearch', '');
  assert.strictEqual(run(dir, p, 'rt_memory web 512m && rt_memory meilisearch 768m').status, 0);
  const file = path.join(p, '.ddev', 'docker-compose.webship-memory.yaml');
  const doc = yaml.load(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(doc.services, { web: { mem_limit: '512m', memswap_limit: '512m' }, meilisearch: { mem_limit: '768m', memswap_limit: '768m' } });
  assert.strictEqual(read(p, '.ddev', 'docker-compose.meilisearch.yaml'), own, 'the plugin\'s own compose file is as it was');
  assert.strictEqual(read(p, '.ddev', 'webship-memory.conf').trim(), 'web=512m meilisearch=768m');
  settings(dir, 'meilisearch', 'memory: "web=none meilisearch=none"');
  assert.strictEqual(run(dir, p, 'rt_memory_ddev_refresh "$PWD"').out.trim(), '');
  assert.ok(!fs.existsSync(file), 'no limit applies: no file');
  settings(dir, 'meilisearch', 'memory: "web=1g"');
  assert.strictEqual(run(dir, p, 'rt_memory_ddev_refresh "$PWD"').out.trim(), 'memory: web=1g meilisearch=768m');
  assert.strictEqual(yaml.load(fs.readFileSync(file, 'utf8')).services.web.mem_limit, '1g');
  assert.strictEqual(read(p, '.ddev', 'docker-compose.meilisearch.yaml'), own);
  // A DDEV project with no limit set: the refresh does nothing and says nothing.
  const q = path.join(dir, 'ddev-plain');
  fs.mkdirSync(path.join(q, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(q, '.ddev', 'config.yaml'), 'name: ddev-plain\ntype: php\n');
  const r = run(dir, q, 'rt_memory_ddev_refresh "$PWD" ; ls -A .ddev');
  assert.strictEqual(r.out.trim(), 'config.yaml');
});

test('the layer\'s ddev start on a DDEV project: the limits written again and said before DDEV\'s own start; none set, nothing said', () => {
  const dir = sandbox();
  const p = path.join(dir, 'ddev-start');
  fs.mkdirSync(path.join(p, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(p, '.ddev', 'config.yaml'), 'name: ddev-start\ntype: php\n');
  fs.writeFileSync(path.join(p, '.ddev', 'config.meilisearch.yaml'), 'web_environment: []\n');
  settings(dir, 'meilisearch', 'memory: "web=1g"');
  assert.strictEqual(run(dir, p, 'rt_memory web 512m').status, 0);
  const r = run(dir, p, 'ddev start -y ; cat "$HOME/calls.log"');
  assert.match(r.out, /^memory: web=1g\nddev start -y$/m, 'said, then DDEV\'s own start');
  assert.strictEqual(yaml.load(read(p, '.ddev', 'docker-compose.webship-memory.yaml')).services.web.mem_limit, '1g');
  const q = path.join(dir, 'ddev-plain-start');
  fs.mkdirSync(path.join(q, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(q, '.ddev', 'config.yaml'), 'name: ddev-plain-start\ntype: php\n');
  const plain = run(dir, q, 'ddev start -y');
  assert.doesNotMatch(plain.out, /memory:/);
  assert.deepStrictEqual(fs.readdirSync(path.join(q, '.ddev')), ['config.yaml'], 'nothing written');
});
