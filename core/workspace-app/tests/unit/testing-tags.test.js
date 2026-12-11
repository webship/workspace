/**
 * A --tags given to cmd-tools-testing.sh replaces the project's default tag filter (webship/workspace#1103).
 *
 * The CakePHP, CodeIgniter and Statamic testing hooks write a default filter into cucumber.js that keeps the
 * pack's development lane out of a normal run: `tags: process.env.CUCUMBER_TAGS || '… and not @development'`.
 * cucumber-js ANDs a --tags on the command line with the config's own, so `--tags @development` matched nothing.
 * The tags now travel as CUCUMBER_TAGS, which such a config reads in place of its default; a config that does not
 * read it still gets --tags; a run without --tags keeps the default.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', '..', 'scripts');

// What the plugins' testing hooks write (workspace-cakephp scripts/functions/fun-cakephp.sh).
const PLUGIN_CONFIG = `module.exports = {
  default: {
    paths: [process.env.FEATURES || 'tests/features/**/*.feature'],
    tags: process.env.CUCUMBER_TAGS || 'not @wip and not @must-fail and not @development',
  },
};
`;
const PLAIN_CONFIG = `module.exports = { default: { paths: ['tests/features/**/*.feature'] } };\n`;

/** testing_run on a throwaway project with `config` as its cucumber.js; returns the command it handed the container. */
function run({ config, tags = '_none_' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-tt-'));
  const site = path.join(root, 'dev', 'site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), '{"scripts":{"test":"cucumber-js"}}');
  if (config) fs.writeFileSync(path.join(site, 'cucumber.js'), config);
  const script = `
source ${SCRIPTS}/functions/fun-testing.sh
WORKSPACE_ROOT=${root}; doc_name=dev; PROJECT_NAME=site
BROWSER=chromium; HEADED=no; DRY_RUN=no; RETRY=_none_; TAGS=$1; TESTING_PATH=_none_
testing_require_project() { return 0 ; }
testing_stack() { printf 'webship-js' ; }
testing_ensure_browser_libs() { return 0 ; }
testing_install_browsers() { return 0 ; }
ddev() {
  if [ "$1 $2 $3" = "exec printenv LAUNCH_URL" ]; then echo https://site.ddev.site ; return 0 ; fi
  if [ "$1" = "exec" ]; then shift ; printf 'EXEC %s\\n' "$*" ; printf '1 scenario (1 passed)\\n' ; return 0 ; fi
  return 0
}
testing_run
echo "status $?"`;
  const r = spawnSync('bash', ['-c', script, 'bash', tags], { encoding: 'utf8' });
  fs.rmSync(root, { recursive: true, force: true });
  r.exec = (r.stdout.match(/^EXEC (.*)$/m) || [])[1] || '';
  r.status_ = Number((r.stdout.match(/^status (\d+)$/m) || [])[1]);
  return r;
}

/** The tag expression cucumber-js reads from the plugin's config, with `env` as the environment. */
function configTags(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-tt-'));
  fs.writeFileSync(path.join(dir, 'cucumber.js'), PLUGIN_CONFIG);
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).default.tags)', path.join(dir, 'cucumber.js')],
    { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  fs.rmSync(dir, { recursive: true, force: true });
  return r.stdout;
}

test('--tags on a project whose cucumber.js reads CUCUMBER_TAGS replaces its default filter', () => {
  const r = run({ config: PLUGIN_CONFIG, tags: '@development' });
  assert.strictEqual(r.status_, 0, r.stdout + r.stderr);
  assert.match(r.exec, /CUCUMBER_TAGS="@development"/);
  // No second expression on the command line for cucumber-js to AND with the config's.
  assert.doesNotMatch(r.exec, /--tags/);
  assert.match(r.exec, /cucumber\.js --config cucumber\.js/);
  // And what the config then hands cucumber-js is the tag alone, not "… and not @development".
  assert.strictEqual(configTags({ CUCUMBER_TAGS: '@development' }), '@development');
});

test('a tag expression with spaces travels whole', () => {
  const r = run({ config: PLUGIN_CONFIG, tags: '@development and not @slow' });
  assert.match(r.exec, /CUCUMBER_TAGS="@development and not @slow"/);
  assert.doesNotMatch(r.exec, /--tags/);
});

test('without --tags the default filter stays: the development lane is left out', () => {
  const r = run({ config: PLUGIN_CONFIG });
  assert.strictEqual(r.status_, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.exec, /CUCUMBER_TAGS|--tags/);
  assert.match(r.exec, /run test:chromium/);
  assert.strictEqual(configTags({}), 'not @wip and not @must-fail and not @development');
});

test('a cucumber.js that does not read CUCUMBER_TAGS still gets --tags, as before', () => {
  const r = run({ config: PLAIN_CONFIG, tags: '@smoke' });
  assert.match(r.exec, /--tags "@smoke"/);
  const none = run({ tags: '@smoke' });
  assert.match(none.exec, /--tags "@smoke"/);
});
