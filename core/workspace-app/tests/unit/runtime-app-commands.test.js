/**
 * The tests container runs the app's own commands (webship/workspace#1056).
 *
 * A platform plugin declares a command (rt_test_command <name>, its script on the input); the suite runs it with
 * `node .webship/runtime/app-command.js <name>`, its input on stdin. Off DDEV, rt_tests_run starts a helper on the host
 * (core/scripts/libs/app-command-helper.js) for the run, on a socket in a folder of its own that is all the tests
 * container gets: it runs only the declared commands, read at its start, in the project's web container.
 *
 * A stand-in docker plays both parts: `docker run` is the tests container (its command run here, with the socket's
 * folder where the mount puts it), `docker compose exec -T -u www-data web bash -c <script>` is the app's container
 * (the script run here). Every command line the engine is given is logged, to prove no input reaches one.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');
const STACKS = path.join(__dirname, '..', '..', '..', 'config', 'runtimes');
const CLIENT = path.join(STACKS, 'tests', 'app-command.js');

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-appc-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
printf '%s\\n' "docker $*" >> "${dir}/argv.log"
case "$1" in
  image) exit 0 ;;
  info) exit 0 ;;
  compose)
    # docker compose exec -T -u www-data web bash -c <script>: the app's container is this machine here.
    while [ $# -gt 0 ] && [ "$1" != web ] ; do shift ; done ; shift
    echo "$PWD" > "${dir}/exec-cwd"
    exec "$@" ;;
  run)
    # The tests container: its socket folder is where the mount puts it, its command is the last argument.
    sock="" ; for a in "$@" ; do case "$a" in *:/run/webship-app) sock="\${a%%:/run/webship-app}" ;; esac ; done
    last="\${@: -1}"
    [ -n "$sock" ] && export WEBSHIP_APP_SOCKET="$sock/app.sock" && echo "$sock" > "${dir}/sockdir"
    bash -c "$last" ;;
esac
`, { mode: 0o755 });
  for (const cli of ['podman', 'kubectl', 'ddev', 'lando', 'fin']) fs.writeFileSync(path.join(bin, cli), `#!/usr/bin/env bash\nprintf '%s\\n' "${cli} $*" >> "${dir}/argv.log"\n`, { mode: 0o755 });
  return dir;
}

function bash(dir, cwd, script, env = {}, input) {
  return spawnSync('bash', ['-c', `RT_STACKS=${STACKS}; source ${SCRIPTS}/functions/fun-runtime.sh; RT_STACKS=${STACKS}; ${script}`],
    { cwd, input, encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, HOME: dir, WORKSPACE_ROOT: path.join(SCRIPTS, '..', '..'), ...env } });
}

/** A Docker Compose project with a console that reads its input, and a few more commands. */
function project(dir, runtime = 'docker') {
  const p = path.join(dir, `app${runtime}`); fs.mkdirSync(p);
  let r = bash(dir, p, `ddev config --project-type=php --project-name=app${runtime}`, { WORKSPACE_RUNTIME: runtime });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  r = bash(dir, p, 'rt_test_command console', {}, 'read -r line ; echo "made user from: ${line}" ; echo "a warning" >&2 ; exit 3\n');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  bash(dir, p, 'rt_test_command big', {}, 'head -c 300000 /dev/zero | tr "\\0" x\n');
  bash(dir, p, 'rt_test_command slow', {}, 'sleep 5\n');
  return p;
}

const argv = (dir) => (fs.existsSync(path.join(dir, 'argv.log')) ? fs.readFileSync(path.join(dir, 'argv.log'), 'utf8') : '');

test('rt_test_command writes the script and the client; a name that is not one is refused', () => {
  const dir = sandbox();
  const p = project(dir);
  assert.strictEqual(fs.readFileSync(path.join(p, '.webship', 'test-commands', 'console.sh'), 'utf8').split('\n')[0], 'read -r line ; echo "made user from: ${line}" ; echo "a warning" >&2 ; exit 3');
  assert.strictEqual(fs.readFileSync(path.join(p, '.webship', 'runtime', 'app-command.js'), 'utf8'), fs.readFileSync(CLIENT, 'utf8'));
  for (const bad of ['../x', 'Console', '', 'a b', '-x']) {
    const r = bash(dir, p, `rt_test_command '${bad}'`, {}, 'true\n');
    assert.notStrictEqual(r.status, 0, bad);
    assert.match(r.stderr, /rt_test_command: a name/);
  }
  assert.match(bash(dir, dir, 'rt_test_command x', {}, 'true\n').stderr, /no project/);
});

test('the suite runs a declared command in the app\'s container: its input on stdin, its output and exit code back, nothing on a command line', () => {
  const dir = sandbox();
  const p = project(dir);
  const secret = 'Pa55-word-' + Date.now();
  const line = `echo ${secret} | node .webship/runtime/app-command.js console ; echo "code $?"`;
  const r = bash(dir, p, 'rt_tests_run docker "$PWD" "$PWD" "$LINE"', { LINE: line });
  assert.match(r.stdout, new RegExp(`made user from: ${secret}\\n`), r.stdout + r.stderr);
  assert.match(r.stderr, /a warning/);
  assert.match(r.stdout, /code 3$/m, 'the command\'s own exit code');
  const log = argv(dir);
  assert.match(log, /^docker compose exec -T -u www-data web bash -c read -r line/m, 'the declared script, in the web service, as www-data');
  // The secret went to the tests container's command (the suite's own line, as typed here) and nowhere else.
  assert.strictEqual(log.split('\n').filter((l) => l.includes(secret)).length, 1, log);
  assert.ok(log.split('\n').find((l) => l.includes(secret)).startsWith('docker run '));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'exec-cwd'), 'utf8').trim(), p, 'compose runs in the project\'s folder');
  // The helper is gone after the run, and its folder with it.
  const sockdir = fs.readFileSync(path.join(dir, 'sockdir'), 'utf8').trim();
  assert.ok(!fs.existsSync(sockdir), 'the socket\'s folder is removed');
  assert.match(log, /--network host/);
  assert.doesNotMatch(log, /docker\.sock|kubeconfig/, 'no engine socket or cluster credentials for the tests container');
});

test('an undeclared name, a command added during the run, and a symlink are refused; large output comes back whole', () => {
  const dir = sandbox();
  const p = project(dir);
  fs.symlinkSync('/etc/hostname', path.join(p, '.webship', 'test-commands', 'linked.sh'));
  const line = [
    'node .webship/runtime/app-command.js nope < /dev/null ; echo "nope $?"',
    'node .webship/runtime/app-command.js linked < /dev/null ; echo "linked $?"',
    'printf "id\\n" > .webship/test-commands/added.sh ; node .webship/runtime/app-command.js added < /dev/null ; echo "added $?"',
    'node .webship/runtime/app-command.js big < /dev/null | wc -c',
  ].join(' ; ');
  const r = bash(dir, p, 'rt_tests_run docker "$PWD" "$PWD" "$LINE"', { LINE: line });
  assert.match(r.stdout, /^nope 2$/m, r.stdout + r.stderr);
  assert.match(r.stderr, /'nope' is not a command this project declared \(rt_test_command\)\. Declared: big, console, slow\./);
  assert.match(r.stdout, /^linked 2$/m, 'a symlink is never offered');
  assert.match(r.stdout, /^added 2$/m, 'the allow-list is the one read when the run started');
  assert.match(r.stdout, /^300000$/m);
  assert.doesNotMatch(argv(dir), /bash -c id\b/);
});

test('a command that takes longer than its timeout is stopped', () => {
  const dir = sandbox();
  const p = project(dir);
  const r = bash(dir, p, 'rt_tests_run docker "$PWD" "$PWD" "$LINE"', { WEBSHIP_APP_COMMAND_TIMEOUT: '1', LINE: 'node .webship/runtime/app-command.js slow < /dev/null ; echo "slow $?"' });
  assert.match(r.stdout, /^slow 124$/m, r.stdout + r.stderr);
  assert.match(r.stderr, /slow took more than 1 s, and was stopped/);
});

test('a project with no commands gets no helper; Kubernetes and Podman exec in their own way; Lando says it has none yet', () => {
  const dir = sandbox();
  const p = path.join(dir, 'plain'); fs.mkdirSync(p);
  bash(dir, p, 'ddev config --project-type=php --project-name=plain', { WORKSPACE_RUNTIME: 'docker' });
  bash(dir, p, 'rt_tests_run docker "$PWD" "$PWD" true');
  assert.doesNotMatch(argv(dir), /webship-app/);
  const k = path.join(dir, 'kp'); fs.mkdirSync(k);
  fs.writeFileSync(path.join(k, 'compose.yaml'), 'name: kp\nx-webship:\n  runtime: kubernetes\n');
  assert.deepStrictEqual(bash(dir, k, 'rt_app_exec_prefix kubernetes "$PWD"', { WORKSPACE_KUBE_CONTEXT: 'kind-x' }).stdout.trim().split('\n'),
    ['kubectl', '--context', 'kind-x', '-n', 'ws-kp', 'exec', '-i', 'deploy/web', '-c', 'web', '--', 'runuser', '-u', 'www-data', '--']);
  assert.deepStrictEqual(bash(dir, k, 'rt_app_exec_prefix podman "$PWD"').stdout.trim().split('\n'), ['podman', 'compose', 'exec', '-T', '-u', 'www-data', 'web']);
  const l = project(dir);
  const r = bash(dir, l, 'rt_app_helper_start lando "$PWD" ; echo "rc $?"');
  assert.match(r.stdout, /rc 1/);
  assert.match(r.stderr, /not offered on lando yet/);
});

test('the client: on DDEV it runs the script in the container it is in; from this machine without a helper it says how to run the suite', () => {
  const dir = sandbox();
  const p = project(dir);
  const env = { ...process.env, IS_DDEV_PROJECT: 'true', WEBSHIP_APP_SOCKET: '' };
  let r = spawnSync('node', ['.webship/runtime/app-command.js', 'console'], { cwd: p, input: 'sam\n', encoding: 'utf8', env });
  assert.strictEqual(r.status, 3);
  assert.strictEqual(r.stdout, 'made user from: sam\n');
  r = spawnSync('node', ['.webship/runtime/app-command.js', 'console'], { cwd: p, input: '', encoding: 'utf8', env: { ...process.env, IS_DDEV_PROJECT: '', WEBSHIP_APP_SOCKET: '' } });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /cmd-tools-testing\.sh <project> --run/);
  r = spawnSync('node', ['.webship/runtime/app-command.js', 'console', 'extra'], { cwd: p, encoding: 'utf8', env });
  assert.strictEqual(r.status, 2, 'no arguments: anything that varies goes on stdin');
});
