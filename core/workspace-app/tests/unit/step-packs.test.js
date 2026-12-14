/**
 * The webship-js extra-steps packs: listing them, and adding, removing and copying the examples of one.
 *
 * core/scripts/libs/step_packs.js is shared: cmd-tools-testing.sh shells out to it and the dashboard's
 * Extra steps panel requires it, so the rules are tested here once. The projects are written to a temp
 * folder in the shape webship-js's own scaffold gives them (init-webship-js 2.0.16), and the registry is a
 * stand-in fetch: the tests never reach npm or a site.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ROOT } = require('../../workspaces');
const sp = require(path.join(ROOT, 'core', 'scripts', 'libs', 'step_packs'));

const REPO = path.join(__dirname, '..', '..', '..', '..');

// The cucumber.js init-webship-js writes (2.0.16), trimmed to what the edits read.
const SCAFFOLD = `// A feature file … named on the command line of cucumber-js runs alone.
function commandLinePaths() { return []; }

module.exports = {
  default: {
    timeout: 30000,
    requireModule: ['tsx/cjs'],
    require: [
      'node_modules/webship-js/tests/step-definitions/**/*.js',          // Webship-js core step definitions.
      'tests/step-definitions/**/*.js',                                  // Your custom step definitions.
    ],
    // FEATURES=tests/features/a.feature,tests/features/b.feature runs a subset too.
    paths: process.env.FEATURES ? process.env.FEATURES.split(',') : (commandLinePaths().length ? [] : ['tests/features/**/*.feature']),
    format: [
      '@cucumber/pretty-formatter',
      'json:tests/reports/cucumber_report.json',
    ],
    worldParameters: {
      launchUrl: process.env.LAUNCH_URL || 'http://localhost:8080',
      minWaitTime: { page: 3000, before_scenario: 0 },
      selectors: { css: {}, xpath: {} },
    },
  },
};
`;
const PACKAGE = `{
  "name": "project-name",
  "scripts": {
    "test": "cucumber-js --config cucumber.js"
  },
  "dependencies": {
    "webship-js": "~2.0.0"
  }
}
`;

function project({ cucumber = SCAFFOLD, pkg = PACKAGE } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-steps-'));
  fs.mkdirSync(path.join(dir, 'tests', 'features'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ddev', 'config.yaml'), 'name: stepsdemo\ntype: wordpress\n');
  if (cucumber !== null) fs.writeFileSync(path.join(dir, 'cucumber.js'), cucumber);
  if (pkg !== null) fs.writeFileSync(path.join(dir, 'package.json'), pkg);
  return dir;
}

/** A pack as npm would install it: package.json, README and the features it ships. */
function install(dir, name, { version = '2.1.0', readme = '', features = {} } = {}) {
  const at = path.join(dir, 'node_modules', ...name.split('/'));
  fs.mkdirSync(path.join(at, 'tests', 'features'), { recursive: true });
  fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, version }));
  fs.writeFileSync(path.join(at, 'README.md'), readme);
  for (const [rel, body] of Object.entries(features)) {
    fs.mkdirSync(path.dirname(path.join(at, 'tests', 'features', rel)), { recursive: true });
    fs.writeFileSync(path.join(at, 'tests', 'features', rel), body);
  }
}

const known = sp.knownPacks();
const pack = (short) => sp.describePack({ name: sp.packName(short), version: (known.get(sp.packName(short)) || {}).version || '2.0.0' }, known);
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const loadConfig = (dir) => { const f = path.join(dir, 'cucumber.js'); delete require.cache[f]; return require(f); };

test('a pack is only ever @webship-js/<name>-steps, whatever is typed', () => {
  for (const [typed, name] of [['diffy', '@webship-js/diffy-steps'], ['diffy-steps', '@webship-js/diffy-steps'],
    ['@webship-js/diffy-steps', '@webship-js/diffy-steps'], [' WordPress ', '@webship-js/wordpress-steps'], ['drupal-cms', '@webship-js/drupal-cms-steps']]) {
    assert.strictEqual(sp.packName(typed), name, typed);
  }
  // Nothing that npm or a shell would read as something else: a path, a URL, another scope, an option.
  for (const bad of ['../../etc', '/tmp/x', 'https://example.com/x.tgz', '@other/diffy-steps', '--registry=x', 'a b', 'git+ssh://x', '', 'diffy;rm']) {
    assert.strictEqual(sp.packName(bad), null, bad);
  }
  assert.strictEqual(sp.docsUrl('@webship-js/diffy-steps'), 'https://webship.co/docs/webship-js/2.0.x/diffy-step-definitions');
});

test('the shipped list: real packs, a kind each, extensions on a base it knows', () => {
  const { packs, upcoming } = sp.shippedList();
  assert.ok(packs.length >= 42, 'the 42 packs on npm on 2026-11-24');
  for (const p of [...packs, ...upcoming]) {
    assert.match(p.name, sp.PACK_RE, p.name);
    assert.ok(['platform', 'extension', 'any-site'].includes(p.kind), `${p.name}: ${p.kind}`);
    if (p.kind === 'extension') assert.ok(known.has(p.base), `${p.name} builds on ${p.base}, which the list knows`);
    for (const rule of p.detect || []) for (const re of Object.values(rule)) assert.doesNotThrow(() => new RegExp(re, 'i'), `${p.name}: ${re}`);
  }
  for (const p of packs) assert.match(p.version, /^\d+\.\d+\.\d+$/, `${p.name} carries its last known version`);
  assert.strictEqual(known.get('@webship-js/diffy-steps').kind, 'any-site');
  assert.strictEqual(known.get('@webship-js/drupal-cms-steps').base, '@webship-js/drupal-core-steps');
  // The npm package ships it: a workspace made from npm lists the packs offline too.
  const { files } = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  assert.ok(files.includes('core/config/step-packs.json'), 'package.json files lists core/config/step-packs.json');
});

/** A stand-in fetch: url → JSON body, or an Error to throw. */
function fakeFetch(routes, asked = []) {
  return async (url) => {
    asked.push(url);
    const hit = Object.entries(routes).find(([k]) => url.startsWith(k));
    if (!hit || hit[1] instanceof Error) throw (hit ? hit[1] : new Error(`no route for ${url}`));
    return { ok: true, status: 200, json: async () => hit[1] };
  };
}
const searchBody = (names) => ({ objects: names.map((n) => ({ package: { name: n, version: '2.3.4', description: `about ${n}` } })) });

test('the list: npm search filtered by name, the keyword search when the scope is ignored, the org list for the rest', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-steps-root-'));
  const asked = [];
  const list = await sp.listPacks({ root, fetchImpl: fakeFetch({
    // What npm answered on 2026-11-19 for scope:webship-js: 250 packages, none of the scope.
    'https://registry.npmjs.org/-/v1/search?text=scope:webship-js': searchBody(['isarray', 'once']),
    'https://registry.npmjs.org/-/v1/search?text=keywords:webship-js': searchBody(['@webship-js/diffy-steps', '@webship-js/wordpress-steps', 'webship-js', '@webship-js/not-a-pack']),
    'https://registry.npmjs.org/-/org/webship-js/package': { '@webship-js/diffy-steps': 'write', '@webship-js/jira-steps': 'write', '@webship-js/wordpress-steps': 'write' },
    'https://registry.npmjs.org/@webship-js%2Fjira-steps/latest': { name: '@webship-js/jira-steps', version: '2.0.9', description: 'Jira' },
  }, asked) });
  assert.strictEqual(list.source, 'npm');
  assert.deepStrictEqual(list.packs.map((p) => p.name).sort(), ['@webship-js/diffy-steps', '@webship-js/jira-steps', '@webship-js/wordpress-steps']);
  assert.strictEqual(list.packs.find((p) => p.short === 'jira').version, '2.0.9', 'a pack the search missed is asked for by name');
  assert.strictEqual(list.packs.find((p) => p.short === 'diffy').kind, 'any-site', 'what a pack is comes from the shipped list');
  assert.ok(fs.existsSync(sp.cacheFile(root)), 'kept under the workspace cache folder');
  assert.ok(sp.cacheFile(root).startsWith(path.join(root, 'core', 'workspace-app', '.cache')));

  // Within the day: the cache, and no request.
  const again = await sp.listPacks({ root, fetchImpl: fakeFetch({}, asked) });
  assert.strictEqual(again.source, 'cache');
  const before = asked.length;
  // A day later and offline: the stale cache, said so, and the next try waits ten minutes.
  const later = Date.now() + sp.DAY + 1000;
  const stale = await sp.listPacks({ root, now: later, fetchImpl: fakeFetch({ 'https://': new Error('ENOTFOUND registry.npmjs.org') }, asked) });
  assert.strictEqual(stale.source, 'stale-cache');
  assert.match(stale.error, /ENOTFOUND/);
  assert.ok(asked.length > before);
  const quiet = asked.length;
  await sp.listPacks({ root, now: later + 60 * 1000, fetchImpl: fakeFetch({}, asked) });
  assert.strictEqual(asked.length, quiet, 'no new request within ten minutes of a failed one');
});

test('the list: npm unreachable and nothing cached gives the list shipped with the core', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-steps-root-'));
  const list = await sp.listPacks({ root, fetchImpl: fakeFetch({ 'https://': new Error('offline') }) });
  assert.strictEqual(list.source, 'shipped');
  assert.ok(list.packs.length >= 42);
  assert.ok(list.packs.every((p) => p.docs.startsWith('https://webship.co/docs/webship-js/2.0.x/')));
  const upcoming = sp.shippedList().upcoming.map((p) => p.name);
  assert.ok(!list.packs.some((p) => upcoming.includes(p.name)), 'a pack that is not on npm yet is not offered');
  assert.ok(list.packs.some((p) => p.short === 'filament'), 'Filament is offered since its release on 2026-11-21');
  assert.ok(list.packs.some((p) => p.short === 'nextcloud'), 'Nextcloud is offered since its release on 2026-11-21');
  assert.ok(list.packs.some((p) => p.short === 'spring-boot'), 'Spring Boot is offered since its release on 2026-11-21');
  assert.ok(list.packs.some((p) => p.short === 'aspnet-core'), 'ASP.NET Core is offered since its release on 2026-11-21');
  const go = list.packs.find((p) => p.short === 'laravel-go');
  assert.ok(go && go.kind === 'extension' && go.base === '@webship-js/laravel-steps', 'Laravel (Go edition) is offered since 2026-12-07, in the profile of the Laravel pack it loads');
  for (const s of ['activepieces', 'appsmith', 'budibase', 'cakephp', 'contao', 'dokuwiki', 'hugo', 'matomo', 'shopware', 'statamic', 'tooljet', 'umbraco']) {
    const p = list.packs.find((x) => x.short === s);
    assert.ok(p && p.kind === 'platform', `${s} is offered as a platform since its release`);
  }
  const rust = list.packs.find((p) => p.short === 'laravel-rust');
  assert.ok(rust && rust.kind === 'extension' && rust.base === '@webship-js/laravel-steps', 'Laravel (Rust edition) is offered, in the profile of the Laravel pack it loads');
});

test('add: the dev dependency at its release line, the glob after webship-js\'s own, written down for remove', () => {
  const dir = project();
  const r = sp.addPack(dir, pack('diffy'), { readme: "require: ['node_modules/@webship-js/diffy-steps/tests/step-definitions/**/*.js']" });
  assert.ok(r.ok, r.error);
  const pkg = JSON.parse(read(dir, 'package.json'));
  assert.match(pkg.devDependencies['@webship-js/diffy-steps'], /^\^2\.\d+\.0$/);
  assert.strictEqual(pkg.dependencies['webship-js'], '~2.0.0', 'nothing else moves');
  const src = read(dir, 'cucumber.js');
  const lines = src.split('\n');
  const core = lines.findIndex((l) => l.includes("'node_modules/webship-js/tests/step-definitions/**/*.js'"));
  assert.match(lines[core + 1], /^ {6}'node_modules\/@webship-js\/diffy-steps\/tests\/step-definitions\/\*\*\/\*\.js', \/\/ step pack: cmd-tools-testing\.sh --add-steps$/);
  assert.ok(lines[core + 2].includes("'tests/step-definitions/**/*.js'"), 'the project\'s own steps stay last');
  const rec = JSON.parse(read(dir, sp.RECORD));
  assert.deepStrictEqual(Object.keys(rec.packs), ['@webship-js/diffy-steps']);
  assert.ok(rec.packs['@webship-js/diffy-steps'].devDependency && rec.packs['@webship-js/diffy-steps'].require);
  assert.deepStrictEqual(loadConfig(dir).default.require[1], 'node_modules/@webship-js/diffy-steps/tests/step-definitions/**/*.js');
});

test('add is idempotent and never resets what a project already has', () => {
  const dir = project({ pkg: PACKAGE.replace('"webship-js": "~2.0.0"', '"webship-js": "~2.0.0",\n    "@webship-js/wordpress-steps": "2.2.1"') });
  sp.addPack(dir, pack('wordpress'));
  const once = [read(dir, 'package.json'), read(dir, 'cucumber.js')];
  assert.match(once[0], /"@webship-js\/wordpress-steps": "2\.2\.1"/, 'a range the project chose is kept');
  const r = sp.addPack(dir, pack('wordpress'));
  assert.deepStrictEqual(r.changed, []);
  assert.deepStrictEqual([read(dir, 'package.json'), read(dir, 'cucumber.js')], once, 'a second run changes nothing');
  const rec = JSON.parse(read(dir, sp.RECORD));
  assert.ok(!rec.packs['@webship-js/wordpress-steps'].devDependency, 'the dependency was not added here, so remove will not take it');
});

test('the glob comes from the pack\'s README when it names one, else the usual one', () => {
  const readme = "  require: [\n    'node_modules/@webship-js/astro-steps/tests/step-definitions/astro.steps.js',\n  ],";
  assert.strictEqual(sp.globFor('@webship-js/astro-steps', readme), 'node_modules/@webship-js/astro-steps/tests/step-definitions/astro.steps.js');
  assert.strictEqual(sp.globFor('@webship-js/astro-steps', ''), 'node_modules/@webship-js/astro-steps/tests/step-definitions/**/*.js');
  assert.strictEqual(sp.globFor('@webship-js/astro-steps', "'node_modules/@webship-js/astro-steps-extra/x.js'"),
    'node_modules/@webship-js/astro-steps/tests/step-definitions/**/*.js', 'another package\'s glob is not taken');
});

test('a second platform pack gets a profile of its own; any-site and an extension with its base share one', () => {
  const dir = project();
  const original = [read(dir, 'package.json'), read(dir, 'cucumber.js')];
  for (const short of ['wordpress', 'diffy', 'jira', 'drupal-cms', 'drupal-core']) {
    const r = sp.addPack(dir, pack(short));
    assert.ok(r.ok, `${short}: ${r.error}`);
  }
  const cfg = loadConfig(dir);
  assert.deepStrictEqual(Object.keys(cfg).sort(), ['default', 'drupal-core', 'jira']);
  const has = (profile, short) => cfg[profile].require.some((g) => g.includes(`/@webship-js/${short}-steps/`));
  assert.ok(has('default', 'wordpress') && has('default', 'diffy'), 'the first platform and the any-site pack share the default profile');
  assert.ok(!has('default', 'jira') && !has('default', 'drupal-core') && !has('default', 'drupal-cms'), 'no second platform in it');
  assert.ok(has('jira', 'jira') && !has('jira', 'wordpress'));
  assert.ok(has('drupal-core', 'drupal-cms') && has('drupal-core', 'drupal-core'), 'Drupal CMS goes with Drupal core');
  assert.strictEqual(cfg.jira.require[0], sp.CORE_GLOB, 'webship-js\'s own steps come first in a profile too');
  assert.deepStrictEqual(cfg.jira.paths, ['tests/features/jira-steps/**/*.feature']);
  assert.strictEqual(cfg.jira.worldParameters.launchUrl, 'https://jira.example', 'an address to fill in, not the default site\'s');
  assert.deepStrictEqual(cfg.jira.worldParameters.users, {}, 'no account invented');
  assert.strictEqual(cfg.jira.worldParameters.minWaitTime.page, 3000, 'the rest of the settings follow the default profile');
  // The default profile leaves the profiles' folders to them.
  assert.deepStrictEqual(cfg.default.paths[0], 'tests/features/*.feature');
  assert.match(cfg.default.paths[1], /^tests\/features\/!\((.+)\)\/\*\*\/\*\.feature$/);
  for (const f of ['jira-steps', 'drupal-core-steps', 'drupal-cms-steps']) assert.ok(cfg.default.paths[1].includes(f), f);
  // Which profile a feature runs in follows its folder.
  assert.strictEqual(sp.profileFor(dir, 'tests/features/jira-steps/board.feature'), 'jira');
  assert.strictEqual(sp.profileFor(dir, 'tests/features/drupal-cms-steps/canvas.feature'), 'drupal-core');
  assert.strictEqual(sp.profileFor(dir, 'tests/features/wordpress-steps/login.feature'), 'default');
  assert.strictEqual(sp.profileFor(dir, 'tests/features/site.feature'), 'default');

  // Removing every pack, in another order, gives back the files as they were, byte for byte.
  for (const short of ['drupal-core', 'jira', 'wordpress', 'drupal-cms', 'diffy']) sp.removePack(dir, sp.packName(short));
  assert.deepStrictEqual([read(dir, 'package.json'), read(dir, 'cucumber.js')], original);
  assert.ok(!fs.existsSync(path.join(dir, sp.RECORD)), 'the record goes with the last pack');
});

test('the default profile excludes a profile\'s folder in the glob cucumber-js expands', (t) => {
  // cucumber-js 13 expands paths with Node's own fs.glob, cucumber-js 12 with the glob package (13): in both
  // `!(…)` is an extglob, not a negation. Node 20 had no fs.glob; every Node.js the base accepts now has it.
  const glob = typeof fs.globSync === 'function' ? fs.globSync : null;
  if (!glob) { t.skip('this Node.js has no fs.globSync (Node 22 or later)'); return; }
  const dir = project();
  for (const f of ['site.feature', 'wordpress-steps/login.feature', 'jira-steps/board.feature', 'mine/deep/a.feature']) {
    fs.mkdirSync(path.dirname(path.join(dir, 'tests', 'features', f)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'features', f), 'Feature: x\n');
  }
  sp.addPack(dir, pack('wordpress'));
  sp.addPack(dir, pack('jira'));
  const cfg = loadConfig(dir);
  const run = (paths) => paths.flatMap((p) => glob(p, { cwd: dir })).map((f) => f.split(path.sep).join('/')).sort();
  assert.deepStrictEqual(run(cfg.default.paths), ['tests/features/mine/deep/a.feature', 'tests/features/site.feature', 'tests/features/wordpress-steps/login.feature']);
  assert.deepStrictEqual(run(cfg.jira.paths), ['tests/features/jira-steps/board.feature']);
});

test('remove takes out exactly what add put in, and nothing a plugin or a person added', () => {
  // The WordPress plugin's hook writes the same line without the mark.
  const dir = project({
    cucumber: SCAFFOLD.replace("      'tests/step-definitions/**/*.js',", "      'node_modules/@webship-js/wordpress-steps/tests/step-definitions/**/*.js',\n      'tests/step-definitions/**/*.js',"),
    pkg: PACKAGE.replace('"webship-js": "~2.0.0"', '"webship-js": "~2.0.0"').replace('}\n}', '},\n  "devDependencies": {\n    "@webship-js/wordpress-steps": "^2.2.0"\n  }\n}'),
  });
  const before = [read(dir, 'package.json'), read(dir, 'cucumber.js')];
  const r = sp.removePack(dir, '@webship-js/wordpress-steps');
  assert.deepStrictEqual(r.changed, []);
  assert.match(r.notes.join(' '), /did not add/);
  assert.deepStrictEqual([read(dir, 'package.json'), read(dir, 'cucumber.js')], before);
  // A pack added here beside it is taken out, and the plugin's stays.
  sp.addPack(dir, pack('diffy'));
  sp.removePack(dir, '@webship-js/diffy-steps');
  assert.deepStrictEqual([read(dir, 'package.json'), read(dir, 'cucumber.js')], before);
  // Not there at all.
  assert.match(sp.removePack(dir, '@webship-js/ghost-steps').notes.join(' '), /not in this project/);
});

test('examples: copied into tests/features/<pack>/, never over a file, and left behind on remove with the reason', () => {
  const dir = project();
  sp.addPack(dir, pack('diffy'));
  assert.strictEqual(sp.copyExamples(dir, '@webship-js/diffy-steps').code, 4, 'not installed: said so, nothing copied');
  install(dir, '@webship-js/diffy-steps', { features: { '01-demo.feature': 'Feature: demo\n', 'more/02-all.feature': 'Feature: all\n' } });
  fs.mkdirSync(path.join(dir, 'tests', 'features', 'diffy-steps'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'features', 'diffy-steps', '01-demo.feature'), 'Feature: mine\n');
  const r = sp.copyExamples(dir, '@webship-js/diffy-steps');
  assert.deepStrictEqual(r.copied, ['more/02-all.feature']);
  assert.deepStrictEqual(r.kept, ['01-demo.feature']);
  assert.strictEqual(read(dir, 'tests/features/diffy-steps/01-demo.feature'), 'Feature: mine\n', 'a file that is there is never overwritten');
  assert.strictEqual(read(dir, 'tests/features/diffy-steps/more/02-all.feature'), 'Feature: all\n');
  const again = sp.copyExamples(dir, '@webship-js/diffy-steps');
  assert.deepStrictEqual(again.copied, [], 'a second run copies nothing');
  const gone = sp.removePack(dir, '@webship-js/diffy-steps');
  assert.match(gone.left.join(' '), /tests\/features\/diffy-steps\/ \(2 features\) stays/);
  assert.ok(fs.existsSync(path.join(dir, 'tests', 'features', 'diffy-steps', 'more', '02-all.feature')), 'features are the person\'s: remove leaves them');
});

test('examples bring the files their features use into tests/assets and tests/fixtures, never over one', () => {
  // wordpress-steps ships tests/assets/ (found by name there), the other packs tests/fixtures/ (named from the root).
  const dir = project();
  sp.addPack(dir, pack('wordpress'));
  install(dir, '@webship-js/wordpress-steps', { features: { 'media.feature': 'Feature: media\n' } });
  const at = path.join(dir, 'node_modules', '@webship-js', 'wordpress-steps');
  fs.mkdirSync(path.join(at, 'tests', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(at, 'tests', 'assets', 'webshipco.png'), 'png');
  fs.mkdirSync(path.join(at, 'tests', 'fixtures', 'images'), { recursive: true });
  fs.writeFileSync(path.join(at, 'tests', 'fixtures', 'pixel.png'), 'pack pixel');
  fs.writeFileSync(path.join(at, 'tests', 'fixtures', 'images', 'b.png'), 'b');
  fs.mkdirSync(path.join(dir, 'tests', 'fixtures'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'fixtures', 'pixel.png'), 'mine');
  const r = sp.copyExamples(dir, '@webship-js/wordpress-steps');
  assert.deepStrictEqual(r.copied, ['media.feature']);
  assert.deepStrictEqual(r.files, ['tests/assets/webshipco.png', 'tests/fixtures/images/b.png']);
  assert.deepStrictEqual(r.keptFiles, ['tests/fixtures/pixel.png']);
  assert.strictEqual(read(dir, 'tests/fixtures/pixel.png'), 'mine', 'a file that is there is never overwritten');
  assert.strictEqual(read(dir, 'tests/assets/webshipco.png'), 'png');
  const rec = JSON.parse(read(dir, sp.RECORD)).packs['@webship-js/wordpress-steps'];
  assert.ok(rec.examples.includes('tests/assets/webshipco.png') && !rec.examples.includes('tests/fixtures/pixel.png'), 'only what was copied is written down');
  // Removing the pack names them in what it leaves behind, and deletes none of them.
  const gone = sp.removePack(dir, '@webship-js/wordpress-steps');
  assert.match(gone.left.join(' '), /tests\/assets\/webshipco\.png, tests\/fixtures\/images\/b\.png \(the files its examples use\) stay as well/);
  assert.ok(fs.existsSync(path.join(dir, 'tests', 'assets', 'webshipco.png')));
});

test('settings a pack reads are named for the person to fill in, never invented', () => {
  const readme = "```js\nworldParameters: {\n  launchUrl: process.env.LAUNCH_URL,\n  minWaitTime: { page: 3000 },\n  users: {\n    admin: { username: 'admin', password: process.env.ADMIN_PASS },\n    'content editor': { username: 'editor' },\n  },\n  diffy: { projectId: 0, breakpoints: '640,1200' }, // or DIFFY_*\n  formTimeLimit: 5,\n}\n```";
  const dir = project();
  const r = sp.addPack(dir, pack('drupal-core'), { readme });
  const fill = Object.fromEntries(r.fill.map((f) => [f.key, f]));
  assert.deepStrictEqual(Object.keys(fill).sort(), ['diffy', 'formTimeLimit', 'users'], 'webship-js\'s own settings are not asked for');
  assert.deepStrictEqual(fill.users.missingUsers, ['admin', 'content editor']);
  assert.deepStrictEqual(fill.diffy.nested, ['projectId', 'breakpoints']);
  assert.ok(!/users\s*:/.test(read(dir, 'cucumber.js')), 'no account was written');
  // A project that sets them is not asked again.
  const set = project({ cucumber: SCAFFOLD.replace("      launchUrl:", "      users: { admin: {}, 'content editor': {} },\n      diffy: {},\n      formTimeLimit: 5,\n      launchUrl:") });
  assert.deepStrictEqual(sp.addPack(set, pack('drupal-core'), { readme }).fill, []);
});

test('the settings in the cucumber.js an installed pack ships count too', () => {
  const dir = project();
  install(dir, '@webship-js/joomla-steps', { version: '2.2.3', readme: 'No settings block in this README.' });
  fs.writeFileSync(path.join(dir, 'node_modules', '@webship-js', 'joomla-steps', 'cucumber.js'),
    "module.exports = { default: { worldParameters: { launchUrl: 'x', adminPath: '/administrator', users: { admin: {} } } } };\n");
  const r = sp.addPack(dir, pack('joomla'), { readme: 'No settings block in this README.' });
  assert.deepStrictEqual(r.fill.map((f) => f.key).sort(), ['adminPath', 'users']);
  assert.deepStrictEqual(r.fill.find((f) => f.key === 'users').missingUsers, ['admin']);
});

test('a cucumber.js that cannot take a pack stops with what to do, and changes nothing', () => {
  // One line of step files: nothing to insert a line into.
  const oneLine = project({ cucumber: "module.exports = { default: { require: ['node_modules/webship-js/tests/step-definitions/**/*.js'], paths: [] } };\n" });
  const r = sp.addPack(oneLine, pack('diffy'));
  assert.strictEqual(r.code, 3);
  assert.match(r.error, /Add this line to the require list of its default profile yourself/);
  assert.ok(!/diffy/.test(read(oneLine, 'package.json')), 'package.json is left alone too');
  // A second platform on a config with no default profile to build one on.
  const noDefault = project({ cucumber: "const p = {\n  require: [\n    'node_modules/@webship-js/wordpress-steps/tests/step-definitions/**/*.js',\n  ],\n};\nexport default p;\n" });
  const r2 = sp.addPack(noDefault, pack('jira'));
  assert.strictEqual(r2.code, 3);
  assert.match(r2.error, /needs a profile of its own/);
  assert.match(r2.error, /module\.exports\['jira'\]/, 'it shows the profile to write');
  // No stack at all.
  assert.match(sp.addPack(project({ cucumber: null }), pack('diffy')).error, /set testing up first/);
});

test('a suggestion: what the front page shows, the packs that fit, and nothing installed', async () => {
  const all = [...known.values()].map((m) => sp.describePack({ name: m.name }, known));
  const hits = (html, headers = {}) => sp.detectPacks({ html, headers }, all).map((h) => h.pack.short);
  assert.deepStrictEqual(hits('<meta name="generator" content="WordPress 6.8.3" />'), ['wordpress']);
  assert.deepStrictEqual(hits('<meta content="Drupal 11 (https://www.drupal.org)" name="Generator">'), ['drupal-core']);
  // ASP.NET Core: the account pages of Razor Pages, or the script of a Blazor Web App (2026-11-21).
  assert.deepStrictEqual(hits('<a class="nav-link text-dark" href="/Identity/Account/Login">Login</a>'), ['aspnet-core']);
  assert.deepStrictEqual(hits('<script src="_framework/blazor.web.4x7a2m.js"></script>'), ['aspnet-core']);
  // Wagtail: an image rendition's address, or a new project's welcome page (2026-11-21).
  assert.deepStrictEqual(hits('<img src="/media/images/bread.2e16d0ba.fill-1920x600.jpg" alt="">'), ['wagtail']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/static/css/welcome_page.css">'), ['wagtail']);
  // bbPress: the plugin's assets, or the forums' wrapper; WordPress is found beside it (2026-11-22).
  assert.ok(hits('<link rel="stylesheet" href="/wp-content/plugins/bbpress/templates/default/css/bbpress.min.css?ver=2.6.22">').includes('bbpress'));
  assert.ok(hits('<div id="bbpress-forums" class="bbpress-wrapper">').includes('bbpress'));
  // LearnPress: the plugin's assets, or the page data it prints on every page; WordPress is found beside it (2026-11-24).
  assert.ok(hits("<link rel='stylesheet' id='learnpress-block-css' href='/wp-content/plugins/learnpress/assets/css/learnpress-block.min.css?ver=4.5.0' media='all' />").includes('learnpress'));
  assert.ok(hits('<script id="lp-global-js-extra">\nvar lpData = {"site_url":"https:\\/\\/example.com"};\n</script>').includes('learnpress'));
  assert.ok(!hits('<p>Read the lpDataset notes.</p>').includes('learnpress'), 'a word that only starts like it is not the plugin');
  // OpenCart: the storefront's own stylesheet of OpenCart 4, or the toggles its forms carry (2026-11-25); not the
  // stylesheet of OpenCart 3, whose storefront the pack does not test.
  assert.deepStrictEqual(hits('<link href="catalog/view/stylesheet/stylesheet.css" type="text/css" rel="stylesheet"/>'), ['opencart']);
  assert.deepStrictEqual(hits('<form id="form-currency" action="https://shop.example.com/index.php?route=common/currency.save&amp;language=en-gb" method="post" data-oc-toggle="ajax">'), ['opencart']);
  assert.ok(!hits('<link href="catalog/view/theme/default/stylesheet/stylesheet.css" rel="stylesheet" />').includes('opencart'), 'OpenCart 3 is not the one the pack tests');
  // Gitea and Forgejo, one pack: the keywords meta each puts on every page, and the author meta of their front pages
  // (2026-11-25); not a page that only links to either.
  assert.deepStrictEqual(hits('<meta name="keywords" content="go,git,self-hosted,gitea">'), ['gitea']);
  assert.deepStrictEqual(hits('<meta name="keywords" content="git,forge,forgejo">'), ['gitea']);
  assert.deepStrictEqual(hits('<meta name="author" content="Forgejo – Beyond coding. We forge.">'), ['gitea']);
  assert.ok(!hits('<a href="https://gitea.com">Gitea</a> and <a href="https://forgejo.org">Forgejo</a>').includes('gitea'), 'a link to either is not the site');
  // Plane: the application-name and app-title metas its web app puts on every page (2026-11-25, read on the plugin's
  // own Plane v1.5.1 site); not a page that only links to plane.so, nor another app's application-name.
  assert.deepStrictEqual(hits('<meta name="application-name" content="Plane"/>'), ['plane']);
  assert.deepStrictEqual(hits('<meta name="apple-mobile-web-app-title" content="Plane | Simple, extensible, open-source project management tool."/>'), ['plane']);
  assert.ok(!hits('<a href="https://plane.so">Plane</a>').includes('plane'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="application-name" content="Planet"/>').includes('plane'), 'another app\'s name that starts like it');
  // Leantime: the version meta its layout gives every page, the login form a visitor gets included (2026-11-26, read on
  // the plugin's own Leantime 3.17.0 site); not a page that only links to leantime.io, nor the word in a description.
  assert.deepStrictEqual(hits('<meta name="leantime-version" content="3.17.0">'), ['leantime']);
  assert.ok(!hits('<a href="https://leantime.io">Leantime</a>').includes('leantime'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="description" content="Leantime">').includes('leantime'), 'its site name, which a site may change, is not enough');
  // Kanboard: the layout of every page gives its body the address of Kanboard's status check, the login form a visitor
  // gets included (2026-11-26, read on the plugin's own Kanboard 1.2.58 site); not a page that only links to
  // kanboard.org, the word in a description, nor another app's status address.
  assert.deepStrictEqual(hits('<body data-status-url="/?controller=UserAjaxController&amp;action=status"\n      data-login-url="/login">'), ['kanboard']);
  assert.ok(!hits('<a href="https://kanboard.org">Kanboard</a>').includes('kanboard'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="description" content="Kanboard">').includes('kanboard'), 'the word in a description is not enough');
  assert.ok(!hits('<body data-status-url="/api/status">').includes('kanboard'), 'another app\'s status address');
  // MantisBT: the stylesheet of its own skin, which its layout loads on every page, or the first of its two login forms,
  // which posts the username to login_password_page.php, on the login page the front page sends a visitor to
  // (2026-11-28, read on the plugin's own MantisBT 2.29.0 site); not a page that only links to mantisbt.org, the admin
  // template it is built on, nor another app's login form.
  assert.deepStrictEqual(hits('<link rel="stylesheet" type="text/css" href="https://mantisbt.test/css/ace-mantis.css?cache_key=c0eaba46">'), ['mantisbt']);
  assert.deepStrictEqual(hits('<form id="login-form" method="post" action="login_password_page.php">'), ['mantisbt']);
  assert.ok(!hits('<a href="https://www.mantisbt.org">MantisBT</a>').includes('mantisbt'), 'a link to it is not the site');
  assert.ok(!hits('<link rel="stylesheet" href="/css/ace.min.css">').includes('mantisbt'), 'the admin template it is built on is not enough');
  assert.ok(!hits('<form id="login-form" method="post" action="/login">').includes('mantisbt'), 'another app\'s login form');
  // Phorge: the stylesheet package every page of it loads (its login form too), or the wordmark of its main menu
  // (2026-11-28, read on the plugin's own Phorge 2026.27 site); not a page that only links to Phorge, nor another app's
  // /res/ stylesheet.
  assert.deepStrictEqual(hits('<link rel="stylesheet" type="text/css" href="https://phorge.test/res/defaultX/phabricator/0e210e30/core.pkg.css" />'), ['phorge']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/res/phabricator/0e210e30/core.pkg.css">'), ['phorge']);
  assert.deepStrictEqual(hits('<a class="phabricator-main-menu-brand" href="/"><span class="phabricator-wordmark">Phorge</span></a>'), ['phorge']);
  assert.ok(!hits('<a href="https://we.phorge.it">Phorge</a>').includes('phorge'), 'a link to it is not the site');
  assert.ok(!hits('<link rel="stylesheet" href="/res/app/core.css">').includes('phorge'), 'another app\'s /res/ stylesheet');
  // Vaultwarden: its web vault's page loads Vaultwarden's own stylesheet, css/vaultwarden.css (2026-12-04, read on the
  // pack's own 1.37.5 and 1.36.0 demos); not a page that only links to it, nor the upstream web vault without it.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="css/vaultwarden.css"/>'), ['vaultwarden']);
  assert.ok(!hits('<a href="https://github.com/dani-garcia/vaultwarden">Vaultwarden</a>').includes('vaultwarden'), 'a link to it is not the site');
  assert.ok(!hits('<html class="theme_light"><body class="layout_frontend"><app-root></app-root>').includes('vaultwarden'), 'the upstream web vault without its stylesheet');
  // osTicket: the portal's pages load css/osticket.css, and the staff panel's login shows the osticket-logo image
  // (2026-12-04, read on the plugin's own v1.18.5 site); not a page that only links to osticket.com.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/css/osticket.css?c0cb19a" media="screen"/>'), ['osticket']);
  assert.deepStrictEqual(hits('<img alt="osTicket" src="images/osticket-grey.png" class="osticket-logo">'), ['osticket']);
  assert.ok(!hits('<a id="poweredBy" href="https://osticket.com">Helpdesk software - powered by osTicket</a>').includes('osticket'), 'a link to it is not the site');
  // FreeScout: its front page sends a visitor to its login page, whose footer carries the hidden in-app-switcher link and
  // the copyright line to freescout.net (2026-12-04, read on the plugin's own 1.8.253 site); not a page that only links to it.
  assert.deepStrictEqual(hits('<a href="#" class="hidden in-app-switcher"><br/>Switch Helpdesk URL</a>'), ['freescout']);
  assert.deepStrictEqual(hits('&copy; 2018-2026 <a href="https://freescout.net" target="blank">FreeScout</a>'), ['freescout']);
  assert.ok(!hits('<a href="https://freescout.net">FreeScout</a>').includes('freescout'), 'a link to it is not the site');
  // EspoCRM: every page it serves, its login page too, loads client/css/espo/espo.css and client/lib/espo.js in its head
  // (2026-12-04, read on the plugin's own EspoCRM 10.1.5 site); not a page that only links to it.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="client/css/espo/espo.css?r=1796365307" id=\'main-stylesheet\'>'), ['espocrm']);
  assert.deepStrictEqual(hits('<script src="client/lib/espo.js?r=1796362663" data-base-path=""></script>'), ['espocrm']);
  assert.ok(!hits('<a href="https://www.espocrm.com">EspoCRM</a>').includes('espocrm'), 'a link to it is not the site');
  // SuiteCRM 8: every page it serves, its login page too, links the suite8 theme's favicon from dist/themes/suite8/
  // (2026-12-04, read on the plugin's own SuiteCRM 8.10.2 site); not a page that only links to it.
  assert.deepStrictEqual(hits('<link rel="icon" type="image/x-icon" href="dist/themes/suite8/images/favicon.ico">'), ['suitecrm']);
  assert.ok(!hits('<a href="https://suitecrm.com">SuiteCRM</a>').includes('suitecrm'), 'a link to it is not the site');
  assert.ok(!hits('<img src="dist/themes/suite8/images/favicon.ico">').includes('suitecrm'), 'an image, not the page icon');
  // Request Tracker: every page loads its squished stylesheet from /NoAuth/css/<theme>/, and sets RT.CurrentUser for its
  // scripts (2026-12-04, read on the plugin's own RT 6.0.4 site, its login page too); not a page that only links to it,
  // nor another app's /NoAuth/ path or RT variable.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/NoAuth/css/elevator/squished-b69dad65a3c96f73ad0e4ccad3400d0b.css" type="text/css" media="all" />'), ['request-tracker']);
  assert.deepStrictEqual(hits('<script>\nRT.CurrentUser = {};\n</script>'), ['request-tracker']);
  assert.ok(!hits('<a href="https://bestpractical.com/request-tracker">Request Tracker</a>').includes('request-tracker'), 'a link to it is not the site');
  assert.ok(!hits('<link rel="stylesheet" href="/NoAuth/css/site.css">').includes('request-tracker'), 'another app\'s /NoAuth/ stylesheet');
  // Flask: the tutorial app (Flaskr) the pack tests, whose every page is titled "<page> - Flaskr" (2026-12-03, read in its
  // base template at 3.1.3 and 2.3.3); a Flask app of its own makes no mark of the framework in its pages, so it is not
  // suggested. Not a page that only names Flaskr, nor another app's title.
  assert.deepStrictEqual(hits('<!doctype html>\n<title>Posts - Flaskr</title>\n<link rel="stylesheet" href="/static/style.css">'), ['flask']);
  assert.ok(!hits('<p>Read the Flaskr tutorial.</p>').includes('flask'), 'a page that only names it');
  assert.ok(!hits('<title>Posts - My blog</title>').includes('flask'), 'another app\'s title');
  // Bugzilla: every page sets its BUGZILLA object for its scripts, and has the common actions of its header (2026-12-03,
  // read on the plugin's own Bugzilla 5.2 site); not a page that only links to Bugzilla, nor another app's link list.
  assert.deepStrictEqual(hits('<script type="text/javascript">\n        var BUGZILLA = {\n          param: {'), ['bugzilla']);
  assert.deepStrictEqual(hits('<ul class="links">\n<li><a href="./">Home</a></li>\n<li class="bz_common_actions"><a href="enter_bug.cgi">New</a>'), ['bugzilla']);
  assert.ok(!hits('<a href="https://www.bugzilla.org">Bugzilla</a>').includes('bugzilla'), 'a link to it is not the site');
  assert.ok(!hits('<ul class="links"><li><a href="/">Home</a></li></ul>').includes('bugzilla'), 'another app\'s link list');
  // Apache Superset: every page is its single-page app, a /static/assets/ stylesheet or manifest in the head and then
  // the app's root with its bootstrap data (2026-12-03, read in its templates at 6.1.0 and 5.0.0, and on the plugin's own
  // 6.1.0 site); not a page that only links to Superset, nor another app's root without Superset's assets.
  assert.deepStrictEqual(hits('<link rel="manifest" href="/static/assets/pwa-manifest.json?v=4"></head><body><div id="app" data-bootstrap="{&#34;common&#34;: {}}">'), ['superset']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/static/assets/theme.abc123.entry.css">\n<div id="app" data-bootstrap="{}">'), ['superset']);
  assert.ok(!hits('<a href="https://superset.apache.org">Apache Superset</a>').includes('superset'), 'a link to it is not the site');
  assert.ok(!hits('<div id="app" data-bootstrap="{}"></div>').includes('superset'), 'another app\'s root without its assets');
  // Wekan: every page loads the stylesheets of Wekan's own Meteor packages, the sign-in form a visitor gets included
  // (2026-11-26, read on the plugin's own Wekan 13.33 site); not a page that only links to wekan.fi, the word in a
  // description, nor another Meteor app's packages.
  assert.deepStrictEqual(hits('<link rel="stylesheet" type="text/css" class="__meteor-css__" href="/packages/wekan-accounts-saml/saml_login_button.css?hash=b337bc47d874f2fd0bd77d49a195c08210c071a0">'), ['wekan']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" type="text/css" class="__meteor-css__" href="/boards/packages/wekan-fontawesome/fontawesome-free/css/all.css?hash=1">'), ['wekan'], 'a site under a path');
  assert.ok(!hits('<a href="https://wekan.fi">Wekan</a>').includes('wekan'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="description" content="Wekan">').includes('wekan'), 'the word in a description is not enough');
  assert.ok(!hits('<link rel="stylesheet" type="text/css" class="__meteor-css__" href="/packages/accounts-ui/login_buttons.css">').includes('wekan'), 'another Meteor app\'s packages');
  // Taiga: every page is the front end's one page, which sets window.TAIGA_VERSION in its head, at the root or under a
  // path (2026-11-26, read on the plugin's own Taiga 6.10 site); not a page that only links to taiga.io, nor the words of
  // its description, nor another app's own version variable.
  assert.deepStrictEqual(hits("<script type=\"text/javascript\">\n      window.prerenderReady = false;\n      window.TAIGA_VERSION = 'v-1778767629306';\n</script>"), ['taiga']);
  assert.deepStrictEqual(hits("<base href=\"/taiga/\"><link rel=\"stylesheet\" href=\"v-1778767629306/styles/theme-taiga.css\"><script>window.TAIGA_VERSION = 'v-1778767629306';</script>"), ['taiga'], 'a site under a path');
  assert.ok(!hits('<a href="https://taiga.io">Taiga</a>').includes('taiga'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="description" content="Taiga is a project management platform for startups and agile developers">').includes('taiga'), 'the words of its description are not enough');
  assert.ok(!hits("<script>window.APP_VERSION = 'v-1778767629306';</script>").includes('taiga'), 'another app\'s version variable');
  // Vikunja: the page of its web app, the same at every address, sets window.CUSTOM_LOGO_URL and tells a browser without
  // JavaScript that Vikunja needs it (2026-11-26, read on the plugin's own Vikunja 2.8.0 site); not a page that only links
  // to vikunja.io, nor the word in a description.
  assert.deepStrictEqual(hits("<script>\n\twindow.SENTRY_ENABLED = false\n\twindow.CUSTOM_LOGO_URL = ''\n\twindow.CUSTOM_LOGO_URL_DARK = ''\n</script>"), ['vikunja']);
  assert.deepStrictEqual(hits("<noscript>\n\t<strong>We're sorry but Vikunja doesn't work properly without JavaScript enabled. Please enable it to continue.</strong>\n</noscript>"), ['vikunja']);
  assert.ok(!hits('<a href="https://vikunja.io">Vikunja</a>').includes('vikunja'), 'a link to it is not the site');
  assert.ok(!hits('<meta name="description" content="Vikunja (/vɪˈkuːnjə/) - The to-do app to organize your life.">').includes('vikunja'), 'the word in a description is not enough');
  assert.ok(!hits("<script>window.CUSTOM_LOGO_URL_DARK = ''</script>").includes('vikunja'), 'only the light logo\'s own setting');
  // Redmine: the meta tags its layout gives every page, its description and its keywords (2026-11-25); not the word in a
  // page that only links to it.
  assert.deepStrictEqual(hits('<meta name="description" content="Redmine" />\n<meta name="keywords" content="issue,bug,tracker" />'), ['redmine']);
  assert.deepStrictEqual(hits('<meta name="keywords" content="issue,bug,tracker" />'), ['redmine']);
  assert.ok(!hits('<a href="https://www.redmine.org">Redmine</a>').includes('redmine'), 'a link to it is not the site');
  // OpenProject: the meta tag its layout gives every page, or its header, on the login page the front page leads to
  // (2026-11-25); not the word in a page that only links to it.
  assert.deepStrictEqual(hits('<meta name="app_title" content="Sign in | OpenProject">\n<meta name="app_base_path" content="">'), ['openproject']);
  assert.deepStrictEqual(hits('<header class="op-app-header">'), ['openproject']);
  assert.ok(!hits('<a href="https://www.openproject.org">OpenProject</a>').includes('openproject'), 'a link to it is not the site');
  // Roundcube: the webmail's own script on its login page (served at static.php/ by 1.7), or the object that script
  // starts (2026-11-25); not a script whose name only starts like it.
  assert.deepStrictEqual(hits('<script src="static.php/program/js/app.min.js?s=1795431776"></script>'), ['roundcube']);
  assert.deepStrictEqual(hits('<script>\nvar rcmail = new rcube_webmail();\nrcmail.set_env({"task":"login"});\n</script>'), ['roundcube']);
  assert.ok(!hits('<script src="/assets/program/js/application.js"></script>').includes('roundcube'), 'another program\'s application.js is not the webmail');
  // Mautic: the variables of its pages, on the login page the front page leads to (2026-11-24); not the tracking
  // script, which a site that only uses Mautic loads too.
  assert.deepStrictEqual(hits('<script>\n    var mauticBasePath    = \'\';\n    var mauticAjaxUrl     = "/s/ajax";\n</script>'), ['mautic']);
  assert.deepStrictEqual(hits('<script src="https://marketing.example.com/mtc.js"></script>'), []);
  // phpBB: the body's id (2026-11-22).
  assert.deepStrictEqual(hits('<body id="phpbb" class="nojs notouch section-index ltr">'), ['phpbb']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/vendor/bootstrap/css/bootstrap.min.css">'), ['bootstrap']);
  assert.deepStrictEqual(hits('<script src="/js/bootstrap.bundle.min.js?v=5"></script>'), ['bootstrap']);
  // A file whose name starts with bootstrap after a slash, a dot or a dash (2026-11-25): a theme's own copy of Bootstrap's
  // files still is, a Flutter app's loader (flutter_bootstrap.js) is not.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/themes/site/css/theme-bootstrap.min.css">'), ['bootstrap']);
  assert.deepStrictEqual(hits('<script src="/js/vendor.bootstrap.bundle.js"></script>'), ['bootstrap']);
  assert.ok(!hits('<script src="flutter_bootstrap.js" async></script>').includes('bootstrap'), 'a Flutter app\'s loader is not Bootstrap\'s script');
  assert.ok(!hits('<script src="/js/notbootstrap.js"></script>').includes('bootstrap'));
  // UIkit (2026-11-25): its script or style sheet, from a theme's own folder or a CDN; else the uk- attributes of a page
  // whose theme bundles the script into a file of its own. Not its icons alone, and not a name that only ends like it.
  assert.deepStrictEqual(hits('<script src="https://cdn.jsdelivr.net/npm/uikit@3.25.22/dist/js/uikit.min.js"></script>'), ['uikit']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/templates/yootheme/vendor/assets/uikit/dist/css/uikit.min.css?ver=4.5">'), ['uikit']);
  assert.deepStrictEqual(hits('<nav class="uk-navbar-container" uk-navbar="mode: hover">'), ['uikit']);
  assert.deepStrictEqual(hits('<div data-uk-slideshow>'), ['uikit']);
  assert.deepStrictEqual(hits('<script src="/js/uikit-icons.min.js"></script>'), []);
  assert.deepStrictEqual(hits('<script src="/js/nuikit.js"></script>'), []);
  assert.deepStrictEqual(hits('<div uk-grid class="uk-child-width-1-2">'), ['uikit']);
  assert.deepStrictEqual(hits('<div class="uk-grid uk-light">'), [], 'a class is not an attribute that sets a component up');
  assert.deepStrictEqual(hits('<p class="uk-text-lead">A class name alone is a style sheet, not the components.</p>'), []);
  // AdminLTE (2026-12-05, read on the plugin's own demo dashboard at 4.10.4 and 3.2.0): its style sheet or script,
  // with or without .min and .rtl; else the toggles of its sidebar and tree menu, for a theme that bundles it. Its
  // style sheet bundles Bootstrap's, so an AdminLTE page is offered the Bootstrap pack beside it, even when Bootstrap's
  // script is bundled into a file of the site's own.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="vendor/admin-lte-4.10.4/css/adminlte.min.css">\n<script src="vendor/bootstrap-5.3.9/js/bootstrap.bundle.min.js"></script>').sort(), ['adminlte', 'bootstrap']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="vendor/admin-lte-3.2.0/css/adminlte.min.css">\n<script src="vendor/jquery-3.6.4/jquery.min.js"></script>\n<script src="vendor/bootstrap-4.6.2/js/bootstrap.bundle.min.js"></script>').sort(), ['adminlte', 'bootstrap']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/dist/css/adminlte.rtl.min.css"><script src="/js/app.js"></script>').sort(), ['adminlte', 'bootstrap'], 'its style sheet alone brings Bootstrap\'s');
  assert.ok(hits('<a class="nav-link" data-lte-toggle="sidebar" href="#" role="button">Menu</a>').includes('adminlte'), 'a theme that bundles it: its sidebar toggle');
  assert.ok(hits('<a class="nav-link" data-widget="pushmenu" href="#" role="button">Menu</a>').includes('adminlte'), 'the same on 3.2');
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/css/notadminlte.css">'), []);
  assert.deepStrictEqual(hits('<p>AdminLTE is a dashboard theme.</p>'), [], 'a page that names it');
  // daisyUI (2026-12-06, read on the plugin's own demo site at 5.8.3 and 4.12.24): its built style sheet, by name on 5
  // (daisyui.css) and by its folder on 4 (dist/full.css of the daisyui package, or a CDN's daisyui@4 path); else the
  // classes only its components have, for a Tailwind build that bundles it. Not a look-alike name, not Bulma's
  // .dropdown-content, and not a page that only names it.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="vendor/daisyui-5.8.3/daisyui.css">'), ['daisyui']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="vendor/daisyui-4.12.24/full.css">'), ['daisyui']);
  assert.deepStrictEqual(hits('<link href="https://cdn.jsdelivr.net/npm/daisyui@4.12.24/dist/full.min.css" rel="stylesheet">'), ['daisyui']);
  assert.ok(hits('<dialog id="m" class="modal"><div class="modal-box"><h3>Hi</h3></div></dialog>').includes('daisyui'), 'a bundled build: its modal box');
  assert.ok(hits('<input type="radio" name="t" class="btn theme-controller" value="dark">').includes('daisyui'), 'a bundled build: its theme controller');
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/css/notdaisyui.css">'), []);
  assert.ok(!hits('<div class="dropdown-content"><a class="dropdown-item">One</a></div>').includes('daisyui'), 'Bulma\'s drop-down menu is not daisyUI');
  assert.deepStrictEqual(hits('<p>daisyUI is a component library.</p>'), [], 'a page that names it');
  // Umami (2026-12-06, read on a project of its plugin at 3.5.1): its pages are titled "Umami" or "<page> | Umami" and
  // load its own web manifest; Next.js is detected beside it (an Umami app is a Next.js app; once its pack is in, no
  // other platform pack is offered, #526). Not a site that only carries Umami's tracker, nor a page that names it.
  const umami = '<title>Login | Umami</title><meta name="next-size-adjust" content=""/><link rel="icon" href="/favicon.ico"/><link rel="manifest" href="/site.webmanifest" crossorigin="use-credentials"/><script src="/_next/static/chunks/main.js"></script>';
  assert.deepStrictEqual(hits(umami).sort(), ['nextjs', 'umami']);
  assert.ok(hits('<title>Umami</title><link rel="manifest" href="/site.webmanifest"/>').includes('umami'), 'its front page');
  assert.ok(!hits('<title>Garden Club</title><script defer src="https://stats.example/script.js" data-website-id="0f2a"></script>').includes('umami'), 'a site it counts');
  assert.ok(!hits('<title>Umami recipes</title><link rel="manifest" href="/site.webmanifest"/>').includes('umami'), 'another title');
  assert.deepStrictEqual(hits('<p>Umami is web analytics.</p>'), [], 'a page that names it');
  // Metabase (2026-12-07, read in its index template at v0.65.8 and v0.64.10, the two lines its plugin builds): its title is
  // the instance's own application name, which an admin may change, so the rule is its bootstrap JSON, on every page of
  // the app. Not a site that embeds a Metabase question in an iframe, nor a page that names it.
  const metabase = '<link rel="manifest" crossorigin="use-credentials" href="app/assets/img/site.webmanifest"><title>Metabase</title><base href="/" /><script type="application/json" id="_metabaseBootstrap">{"version":{"tag":"v0.65.8"}}</script>';
  assert.deepStrictEqual(hits(metabase), ['metabase']);
  assert.ok(hits('<title>Allotment BI</title><script type="application/json" id="_metabaseBootstrap">{}</script>').includes('metabase'), 'its own application name');
  assert.ok(!hits('<title>Garden Club</title><iframe src="https://bi.example/embed/question/eyJhbGciOi"></iframe>').includes('metabase'), 'a site that embeds it');
  assert.deepStrictEqual(hits('<p>Metabase is business intelligence.</p>'), [], 'a page that names it');
  // 2026-12-14, read in each platform's own page templates: the generator meta tag DokuWiki (inc/template.php), Matomo
  // (Morpheus layout.twig) and Contao (5.7 and 6.0 page layouts) always write, and Hugo's when the theme prints
  // hugo.Generator (Ananke, the quick start's theme, does); the X-Powered-By header Statamic sends by default; the script
  // of Shopware's storefront layout; the page script of Appsmith's index. Not a page that only names them.
  assert.deepStrictEqual(hits('<meta name="generator" content="DokuWiki"/>'), ['dokuwiki']);
  assert.deepStrictEqual(hits('<meta name="generator" content="Hugo 0.171.2">'), ['hugo']);
  assert.deepStrictEqual(hits('<meta name="generator" content="Matomo - free/libre analytics platform"/>'), ['matomo']);
  assert.deepStrictEqual(hits('<meta name="generator" content="Contao Open Source CMS">'), ['contao']);
  assert.deepStrictEqual(hits('<html></html>', { 'x-powered-by': 'Statamic' }), ['statamic']);
  assert.deepStrictEqual(hits("<script>window.activeNavigationId = '0191a2b3c4d5e6f7';</script>"), ['shopware']);
  assert.deepStrictEqual(hits('<script>window.__APPSMITH_CHUNKS_TO_PRELOAD = {};</script>'), ['appsmith']);
  assert.deepStrictEqual(hits('<html></html>', { 'x-powered-by': 'Statamic Pro Plus' }), [], 'another header');
  assert.deepStrictEqual(hits('<meta name="generator" content="WikiHugo 1.0">'), [], 'another generator');
  assert.deepStrictEqual(hits('<p>We moved from DokuWiki to Hugo, track visits with Matomo and sell with Shopware, Contao and Appsmith.</p>'), [], 'a page that names them');
  // Paperless-ngx (2026-12-06, read on a project of its plugin at 3.5.1): an anonymous visit is sent to its sign-in page,
  // whose author meta names the project; Bootstrap 5.3 (its /static/bootstrap.min.css) is offered beside it, as for any
  // site that loads it. Not a page that only names it.
  const pngx = '<meta charset="utf-8">\n        <meta name="author" content="Paperless-ngx project and contributors">\n        <link href="/static/bootstrap.min.css" rel="stylesheet">';
  assert.deepStrictEqual(hits(pngx).sort(), ['bootstrap', 'paperless-ngx']);
  assert.deepStrictEqual(hits('<p>Paperless-ngx project and contributors</p>'), [], 'a page that names it');
  assert.deepStrictEqual(hits('<meta name="description" content="Paperless-ngx project and contributors">'), [], 'not another meta');
  // Bulma (2026-12-05, read on the plugin's own demo site at 1.0.4 and 0.9.4): its style sheet, from a theme's own folder
  // or a CDN, with or without .min and -rtl; not an extension's style sheet, and not a name that only ends like it.
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="vendor/bulma-1.0.4/css/bulma.min.css">'), ['bulma']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bulma@1.0.4/css/bulma.min.css">'), ['bulma']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/themes/site/css/bulma-rtl.css?v=2">'), ['bulma']);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/css/bulma-extensions.min.css">'), []);
  assert.deepStrictEqual(hits('<link rel="stylesheet" href="/css/notbulma.css">'), []);
  assert.deepStrictEqual(hits('<p class="title">Bulma is a CSS framework.</p>'), [], 'a page that names it');
  // Flutter (2026-11-25): the loader of a web build, flutter_bootstrap.js (3.22 and later), flutter.js before it, or the
  // compiled app itself; not a file whose name only ends like one, and not a link to the project.
  assert.deepStrictEqual(hits('<script src="flutter_bootstrap.js" async></script>'), ['flutter']);
  assert.deepStrictEqual(hits('<script src="/app/flutter_bootstrap.js?v=3501"></script>'), ['flutter']);
  assert.deepStrictEqual(hits('<script src="flutter.js" defer></script>'), ['flutter']);
  assert.deepStrictEqual(hits('<script src="main.dart.js" type="application/javascript"></script>'), ['flutter']);
  assert.deepStrictEqual(hits('<script src="/js/my_flutter_bootstrap.js.map"></script>'), []);
  assert.deepStrictEqual(hits('<script src="/js/notflutter.js"></script>'), []);
  assert.ok(!hits('<a href="https://flutter.dev">Flutter</a>').includes('flutter'), 'a link to the project is not an app');
  // Svelte (2026-11-26, read on the demo of the create tool, SvelteKit 3.4): the start script of a page the app takes
  // over (absolute or relative, as the app's paths say), the global the app starts from, or the preloading attribute
  // of the app's template, which a page built without client-side code keeps too; not a folder whose name only ends
  // like the app's, and not a link to the project.
  assert.deepStrictEqual(hits('<link href="/_app/immutable/entry/start.BxV0i3Qe.js" rel="modulepreload">'), ['svelte']);
  assert.deepStrictEqual(hits('<link href="../_app/immutable/entry/start.BxV0i3Qe.js" rel="modulepreload">'), ['svelte']);
  assert.deepStrictEqual(hits('<script>{ __sveltekit_1ab2cd3 = { base: new URL(".", location).pathname.slice(0, -1) }; }</script>'), ['svelte']);
  assert.deepStrictEqual(hits('<body data-sveltekit-preload-data="hover"><div style="display: contents"><h1>About this app</h1></div></body>'), ['svelte']);
  assert.deepStrictEqual(hits('<script src="/js/my_app/immutable/entry/start.js"></script>'), []);
  assert.ok(!hits('<a href="https://svelte.dev/docs/kit">svelte.dev/docs/kit</a>').includes('svelte'), 'a link to the project is not an app');
  // Vue (2026-11-26, read on Nuxt 4.7.0's official starter, the pack's demo and the Nuxt Hacker News app): the payload
  // Nuxt writes into every page it serves, a page drawn in the browser only too, or a script of its build folder with
  // the build's own file name; not a folder whose name only looks like it, and not a link to the project.
  assert.deepStrictEqual(hits('<script type="application/json" data-nuxt-data="nuxt-app" data-ssr="true" id="__NUXT_DATA__">[]</script>'), ['vue']);
  assert.deepStrictEqual(hits('<script type="application/json" data-nuxt-data="nuxt-app" data-ssr="false" id="__NUXT_DATA__">[]</script>'), ['vue']);
  assert.deepStrictEqual(hits('<script type="module" src="/_nuxt/foO3jVOy.js" crossorigin></script>'), ['vue']);
  assert.deepStrictEqual(hits('<link rel="modulepreload" as="script" crossorigin href="/app/_nuxt/DWbU_yTX.js">'), ['vue']);
  assert.deepStrictEqual(hits('<script src="/js/my_nuxt/app.js"></script><div id="__NUXT_DATA__x"></div>'), []);
  assert.ok(!hits('<a href="https://nuxt.com/docs">nuxt.com/docs</a>').includes('vue'), 'a link to the project is not an app');
  // Angular (2026-11-26, read on Angular 22.3's starter with server rendering, the pack's demo, and an app of Angular
  // 20.3 without server rendering): the root a page drawn by Angular's server carries (ng-version), the transfer state
  // it writes (the ng-state script), or the root element of the CLI's own index.html (app-root) followed by the CLI's
  // own bundle (main or polyfills: esbuild's main-HASH.js, webpack's main.hash.js, or main.js of a build without
  // hashing, as the Jira clone's is): a page drawn in the browser alone
  // keeps that root, empty or with a placeholder until the app starts (the Jira clone's spinner). Not Stencil's or
  // Ionic's app-root with a bundle of their own, not a bare app-root, not an element whose id only looks like it, and
  // not a link to the project.
  assert.deepStrictEqual(hits('<app-root ng-version="22.3.0" ngh="0" ng-server-context="ssr"><h1>Welcome</h1></app-root>'), ['angular']);
  assert.deepStrictEqual(hits('<script id="ng-state" type="application/json">{}</script>'), ['angular']);
  assert.deepStrictEqual(hits('<body ngcm=""><app-root></app-root><script src="main-N4AWNZHU.js" type="module"></script></body>'), ['angular']);
  assert.deepStrictEqual(hits('<body><app-root></app-root><script src="polyfills-FFHMD2TL.js" type="module"></script><script src="main-N4AWNZHU.js" type="module"></script></body>'), ['angular']);
  assert.deepStrictEqual(hits('<body><app-root>\n    <div class="pre-bootstrapping-container"></div>\n  </app-root>\n<script src="polyfills-FFHMD2TL.js" type="module"></script><script src="main-QBX6RXAE.js" type="module"></script></body>'), ['angular']);
  assert.deepStrictEqual(hits('<body><app-root></app-root><script src="runtime.0a1b2c3d4e5f.js" defer></script><script src="main.9f8e7d6c5b4a.js" defer></script></body>'), ['angular']);
  assert.deepStrictEqual(hits('<body><app-root>\n    <div class="pre-bootstrapping-container"></div>\n  </app-root>\n<script src="polyfills.js" type="module"></script><script src="scripts.js" defer></script><script src="main.js" type="module"></script></body>'), ['angular'], 'a build without hashing');
  assert.deepStrictEqual(hits('<body><app-root></app-root><script type="module" src="/build/app.esm.js"></script></body>'), [], 'Stencil\'s app-root, with its own bundle');
  assert.deepStrictEqual(hits('<body><app-root></app-root></body>'), [], 'a bare app-root');
  assert.deepStrictEqual(hits('<div id="app-root"></div><script src="/js/domain-1234abcd.js"></script><p>ng-version is a word here</p>'), []);
  assert.ok(!hits('<a href="https://angular.dev">angular.dev</a>').includes('angular'), 'a link to the project is not an app');
  // FastAPI (2026-11-26, read on the full-stack template 0.12.0, FastAPI 0.141): its front page is the app's own, so the
  // one sign is a page of FastAPI's own docs (Swagger UI or ReDoc, as FastAPI writes them), whose icon is FastAPI's;
  // not another framework's Swagger UI, and not a link to the project or its icon in a page's text.
  assert.deepStrictEqual(hits('<link type="text/css" rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">\n<link rel="shortcut icon" href="https://fastapi.tiangolo.com/img/favicon.png">\n<title>Full Stack FastAPI Project - Swagger UI</title>'), ['fastapi']);
  assert.deepStrictEqual(hits('<title>Full Stack FastAPI Project - ReDoc</title>\n<link rel="shortcut icon" href="https://fastapi.tiangolo.com/img/favicon.png">'), ['fastapi']);
  assert.deepStrictEqual(hits('<link rel="shortcut icon" href="/favicon.ico"><div id="swagger-ui"></div><script>SwaggerUIBundle({ url: "/openapi.json" })</script>'), []);
  assert.deepStrictEqual(hits('<a href="https://fastapi.tiangolo.com/">FastAPI</a><img src="https://fastapi.tiangolo.com/img/favicon.png">'), []);
  // Immich (2026-11-27, read on Immich v3.4.2): its front page is the web app's own, the same to everyone. Its two
  // signs are its own: the sentence it shows without JavaScript, and the key its theme is kept under. The web app is a
  // SvelteKit app, so its page fits the Svelte pack too, as a Payload app's fits the Next.js pack: once a project has
  // the Immich pack, it is offered no other platform pack (#526). A page that only names Immich or links to it is none.
  const immichPage = '<link rel="icon" type="image/svg+xml" sizes="any" href="/icon.svg" />\n<link href="/_app/immutable/entry/start.CARQQY7C.js" rel="modulepreload">\n<script>\n  try {\n    const preference = JSON.parse(localStorage.getItem(\'immich-ui-theme\'));\n  } catch {}\n</script>\n<noscript style="position: absolute; top: 0px; z-index: 1000; color: black; background-color: white">\n    To use Immich, you must enable JavaScript or use a JavaScript compatible browser.\n  </noscript>';
  assert.deepStrictEqual(hits(immichPage), ['immich', 'svelte']);
  assert.match(sp.detectPacks({ html: immichPage, headers: {} }, all).find((h) => h.pack.short === 'immich').evidence, /carries "To use Immich, you must enable JavaScript"/, 'the sentence is the evidence');
  assert.deepStrictEqual(hits('<noscript>To use Immich, you must enable JavaScript or use a JavaScript compatible browser.</noscript>'), ['immich'], 'the sentence alone');
  assert.deepStrictEqual(hits('<script>const p = localStorage.getItem("immich-ui-theme");</script>'), ['immich'], 'the theme key alone');
  assert.deepStrictEqual(hits('<p>We keep our photos in Immich.</p><a href="https://immich.app/">immich.app</a><img src="https://immich.app/img/immich-logo.svg">'), [], 'a page that names Immich or links to it');
  assert.deepStrictEqual(hits('<p>Its page says: To use Immich, you must enable JavaScript.</p>'), [], 'the sentence quoted in a page, not in its noscript');
  assert.deepStrictEqual(hits('<noscript>To use this app, you must enable JavaScript.</noscript>'), [], 'another app\'s noscript');
  // Material UI (2026-11-27, read on mui.com, a Next.js app drawn on the server with Material UI): the class names
  // Material UI gives its components (MuiTypography-root, MuiLink-root …) in the page the server sends. It is a pack
  // for any site, loaded beside the platform's (here Next.js). An app drawn in the browser only (a Vite app: an empty
  // root and its scripts) shows nothing of it to a page fetch, and a page that only names a class is none.
  const muiPage = '<a class="MuiTypography-root MuiTypography-inherit MuiLink-root MuiLink-underlineNone css-1e5p5tt" href="/">MUI</a>';
  assert.deepStrictEqual(hits(muiPage), ['material-ui']);
  assert.match(sp.detectPacks({ html: muiPage, headers: {} }, all).find((h) => h.pack.short === 'material-ui').evidence, /carries "class="MuiTypography-root/, 'the class is the evidence');
  assert.deepStrictEqual(hits(`<script src="/_next/static/chunks/main-app.js" async=""></script>${muiPage}`).sort(), ['material-ui', 'nextjs'], 'beside the platform\'s pack');
  assert.deepStrictEqual(hits('<div id="root"></div>\n<script type="module" crossorigin src="/assets/index-BH1gq0bK.js"></script>'), [], 'an app drawn in the browser only');
  assert.deepStrictEqual(hits('<p>Style it like the MuiButton-root class.</p><code>.MuiTypography-root</code>'), [], 'a page that names a class outside a class attribute');
  assert.deepStrictEqual(hits('<button class="mui-btn mui-btn--primary">Go</button>'), [], 'another library\'s mui- classes');
  // Headless UI (2026-11-27, read on headlessui.com, a Next.js app drawn on the server with Headless UI): the attribute
  // both of its lines give every component for its state (data-headlessui-state), in the page the server sends. It is a
  // pack for any site, loaded beside the platform's (here Next.js). An app drawn in the browser only (a Vite app, React
  // or Vue: an empty root and its scripts) shows nothing of it to a page fetch, and a page that only names the attribute
  // in its text or a code sample is none.
  const huiPage = '<button class="flex items-center gap-0.5" aria-label="Select version of library" id="headlessui-menu-button-:R1sjm:" type="button" aria-haspopup="menu" aria-expanded="false" data-headlessui-state="">v2.1</button>';
  assert.deepStrictEqual(hits(huiPage), ['headless-ui']);
  assert.match(sp.detectPacks({ html: huiPage, headers: {} }, all).find((h) => h.pack.short === 'headless-ui').evidence, /carries "data-headlessui-state=""/, 'the attribute is the evidence');
  assert.deepStrictEqual(hits(`<script src="/_next/static/chunks/main-app.js" async=""></script>${huiPage}`).sort(), ['headless-ui', 'nextjs'], 'beside the platform\'s pack');
  assert.deepStrictEqual(hits('<div id="app"></div>\n<script type="module" crossorigin src="/assets/index-D4kq2xVc.js"></script>'), [], 'a Vue app drawn in the browser only');
  assert.deepStrictEqual(hits('<p>Style it with <code>data-headlessui-state="open"</code>, or with ui-open:.</p>'), [], 'a page that names the attribute in its text');
  assert.deepStrictEqual(hits('<pre>&lt;div data-headlessui-state="open"&gt;</pre>'), [], 'the attribute in a code sample');
  // Uptime Kuma (2026-11-28, read on 2.5.12 and 1.23.17, the page both lines serve at /dashboard, where their front page
  // sends): the description the app's page carries, the same on both lines. A page drawn in the browser, so the rest of
  // it is an empty root and its scripts. A page that names the app in its text, or the meta in a code sample, is none.
  const ukPage = '<link rel="manifest" href="/manifest.json" />\n    <meta name="theme-color" id="theme-color" content="" />\n    <meta name="description" content="Uptime Kuma monitoring tool" />\n    <title>Uptime Kuma</title>';
  assert.deepStrictEqual(hits(ukPage), ['uptime-kuma']);
  assert.match(sp.detectPacks({ html: ukPage, headers: {} }, all).find((h) => h.pack.short === 'uptime-kuma').evidence, /carries "<meta name="description" content="Uptime Kuma monitoring/, 'the description is the evidence');
  assert.deepStrictEqual(hits('<p>We watch our shop with Uptime Kuma, the monitoring tool.</p>'), [], 'a page that names the app in its text');
  assert.deepStrictEqual(hits('<pre>&lt;meta name="description" content="Uptime Kuma monitoring tool" /&gt;</pre>'), [], 'the meta in a code sample');
  // Home Assistant (2026-11-28, read on 2026.11.3 and 2026.5.4): the front page of an app that has had its onboarding
  // is the frontend's own page, the same on both lines, which names the app as a web app (application-name) and holds
  // its launch screen; a new app sends its front page to its onboarding page, drawn by <ha-onboarding>. Both are drawn in
  // the browser. A page that names the app in its text, or the meta in a code sample, is none.
  const haPage = '<meta name="apple-mobile-web-app-title" content="Home Assistant">\n<meta name="application-name" content="Home Assistant">\n<meta name="referrer" content="same-origin">';
  assert.deepStrictEqual(hits(haPage), ['home-assistant']);
  assert.match(sp.detectPacks({ html: haPage, headers: {} }, all).find((h) => h.pack.short === 'home-assistant').evidence, /carries "<meta name="application-name" content="Home Assistant"/, 'the application name is the evidence');
  assert.deepStrictEqual(hits('<title>Home Assistant</title></head><body><ha-onboarding></ha-onboarding>'), ['home-assistant'], 'a new app\'s onboarding page');
  assert.deepStrictEqual(hits('<p>Our lights run on Home Assistant, the home automation platform.</p>'), [], 'a page that names the app in its text');
  assert.deepStrictEqual(hits('<pre>&lt;meta name="application-name" content="Home Assistant"&gt;</pre>'), [], 'the meta in a code sample');
  // Grafana (2026-11-28, read on 13.3.2 and 12.4.16): every page its server draws, the login page a signed-out visitor
  // is sent to first, boots the app from a script that sets window.grafanaBootData, the same on both lines. A page that
  // names the app in its text, or the line in a code sample, is none.
  const gfPage = '<div id="reactRoot"></div>\n\n    <script nonce="">\n      window.grafanaBootData = {\n        user: {"isSignedIn":false},';
  assert.deepStrictEqual(hits(gfPage), ['grafana']);
  assert.match(sp.detectPacks({ html: gfPage, headers: {} }, all).find((h) => h.pack.short === 'grafana').evidence, /window\.grafanaBootData =/, 'the boot data is the evidence');
  assert.deepStrictEqual(hits('<p>Our dashboards run on Grafana, the observability platform.</p>'), [], 'a page that names the app in its text');
  assert.deepStrictEqual(hits('<pre>window.grafanaBootData = { user: {} };</pre>'), [], 'the line in a code sample');
  // NestJS (2026-11-28, read on 12.6.3 and 11.2.12, on Express and on Fastify): a front page no route has is Nest's
  // own 404, in JSON, and nothing else. Express's own page for a path outside a global prefix (NestJS 12) says the
  // same words in HTML, and is Express's, not Nest's; a page that quotes the answer, or another 404, is none.
  const nestRoot = '{"message":"Cannot GET /","error":"Not Found","statusCode":404}';
  assert.deepStrictEqual(hits(nestRoot), ['nestjs']);
  assert.match(sp.detectPacks({ html: nestRoot, headers: {} }, all).find((h) => h.pack.short === 'nestjs').evidence, /Cannot GET \//, 'the 404 is the evidence');
  assert.deepStrictEqual(hits('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>Cannot GET /</pre>\n</body>\n</html>\n'), [], 'Express\'s own page');
  assert.deepStrictEqual(hits('<pre>{"message":"Cannot GET /","error":"Not Found","statusCode":404}</pre>'), [], 'the answer quoted in a page');
  assert.deepStrictEqual(hits('{"message":"Route GET:/ not found","error":"Not Found","statusCode":404}'), [], 'Fastify\'s own 404, which a Nest app never answers');
  assert.deepStrictEqual(hits(nestRoot.replace('Cannot GET /', 'Product 99 not found')), [], 'a 404 of an app\'s own');
  assert.deepStrictEqual(hits('<html></html>', { 'x-powered-by': 'Craft CMS' }), ['craft-cms']);
  // Express (2026-12-04, read on the plugin's own demo on Express 5.3.0 and 4.22.3): the X-Powered-By header Express
  // sends by default, and only that header; a page that names Express, or another header, is none. A NestJS app on
  // Express sends the same header, and Express's steps apply to it too.
  assert.deepStrictEqual(hits('<html></html>', { 'x-powered-by': 'Express' }), ['express']);
  // Jekyll (2026-12-05, read on the plugin's own 4.4.1 site): jekyll-seo-tag writes <meta name="generator" content="Jekyll
  // v4.4.1">; another generator, or a page that names Jekyll, is none.
  assert.deepStrictEqual(hits('<meta name="generator" content="Jekyll v4.4.1" />'), ['jekyll']);
  assert.deepStrictEqual(hits('<meta name="generator" content="Hugo 0.140.0">').includes('jekyll'), false);
  assert.deepStrictEqual(hits('<p>Built with Jekyll.</p>'), [], 'a page that names it');
  // Huginn (2026-12-05, read on the plugin's own v2026.11.30 project, its front page and its sign-in page): every page of
  // its layout carries its navbar brand <a class="navbar-brand" href="/">Huginn</a>. It is a Rails app, so the Rails pack
  // is offered beside it; a page that names Huginn, or another app's brand, is none.
  assert.deepStrictEqual(hits('<meta name="csrf-param" content="authenticity_token" />\n<a class="navbar-brand" href="/">Huginn</a>').sort(), ['huginn', 'rails']);
  assert.deepStrictEqual(hits('<a class="navbar-brand" href="/">Huginn</a>'), ['huginn']);
  assert.deepStrictEqual(hits('<a class="navbar-brand" href="/">Webship Notes</a>'), [], 'another app\'s brand');
  assert.deepStrictEqual(hits('<p>Huginn monitors the world.</p>'), [], 'a page that names it');
  // Jellyfin (2026-12-04, read on the plugin's own 12.4 site): its front page sends a visitor to /web/, whose page names
  // the application in <meta name="application-name" content="Jellyfin">; a page that names it in its text is none.
  assert.deepStrictEqual(hits('<meta name="application-name" content="Jellyfin">'), ['jellyfin']);
  assert.deepStrictEqual(hits('<p>Stream your films with Jellyfin.</p>'), [], 'a page that names it');
  // Ruby on Rails (2026-12-04, read on the plugin's own Rails 8.1 and 8.0 apps): the application layout Rails generates
  // carries <meta name="csrf-param" content="authenticity_token"> (csrf_meta_tags); Laravel's csrf-token meta alone, or
  // a page that names Rails, is none.
  assert.deepStrictEqual(hits('<meta name="csrf-param" content="authenticity_token" />\n<meta name="csrf-token" content="x" />'), ['rails']);
  assert.deepStrictEqual(hits('<meta name="csrf-token" content="x">'), [], 'a csrf-token meta alone');
  assert.deepStrictEqual(hits('<p>Built with Ruby on Rails.</p>'), [], 'a page that names it');
  // Meilisearch (2026-12-04, read on the plugin's own v1.59.0 site in development mode): its front page is the engine's
  // own dashboard, titled "Mini-dashboard | Meilisearch". In production mode the engine serves no dashboard, so such a
  // site is not recognised; a page that names the engine is none.
  assert.deepStrictEqual(hits('<title>Mini-dashboard | Meilisearch</title>'), ['meilisearch']);
  assert.deepStrictEqual(hits('<title>Search with Meilisearch</title>'), [], 'a page that names it');
  assert.deepStrictEqual(hits('<p>Built with Express</p>'), [], 'a page that names it');
  assert.deepStrictEqual(hits('<html></html>', { 'x-powered-by': 'Express Checkout' }), [], 'another product\'s header');
  assert.deepStrictEqual(hits(nestRoot, { 'x-powered-by': 'Express' }).sort(), ['express', 'nestjs']);
  assert.deepStrictEqual(hits('<html><body>Hello</body></html>'), []);

  const dir = project();
  const before = [read(dir, 'package.json'), read(dir, 'cucumber.js')];
  const list = all.filter((p) => p.short !== 'bootstrap');   // a pack missing from the list (not on npm) is never offered
  let asked = '';
  const s = await sp.suggestFor(dir, { list, fetchPage: async (u) => { asked = u; return { status: 200, headers: {}, html: '<meta name="generator" content="WordPress 6.8"><link href="/bootstrap.min.css" rel="stylesheet">' }; } });
  assert.strictEqual(asked, 'https://stepsdemo.ddev.site/');
  assert.deepStrictEqual(s.hits.map((h) => h.pack.short), ['wordpress']);
  assert.match(s.hits[0].evidence, /generator meta tag says "WordPress 6\.8"/);
  assert.deepStrictEqual([read(dir, 'package.json'), read(dir, 'cucumber.js')], before, 'a suggestion changes nothing');
  // A pack the project has is not suggested again; a site that cannot be reached suggests nothing.
  sp.addPack(dir, pack('wordpress'));
  assert.deepStrictEqual((await sp.suggestFor(dir, { list, fetchPage: async () => ({ status: 200, headers: {}, html: '<meta name="generator" content="WordPress 6.8">' }) })).hits, []);
  assert.deepStrictEqual((await sp.suggestFor(dir, { list, fetchPage: async () => { throw new Error('ECONNREFUSED'); } })).hits, []);
});

test('a project with its platform pack is offered no other platform pack, but extensions and any-site packs still (#526)', async () => {
  const all = [...known.values()].map((m) => sp.describePack({ name: m.name }, known));
  const shorts = (s) => s.hits.map((h) => h.pack.short).sort();
  const nextApp = async () => ({ status: 200, headers: {}, html: '<script src="/_next/static/chunks/main.js"></script><link href="/bootstrap.min.css" rel="stylesheet">' });
  // A Next.js app with no pack yet: the Next.js pack and Bootstrap fit.
  assert.deepStrictEqual(shorts(await sp.suggestFor(project(), { list: all, fetchPage: nextApp })), ['bootstrap', 'nextjs']);
  // An app built on Next.js whose platform plugin added its own pack from a tarball, before the pack is listed.
  const app = project({ pkg: PACKAGE.replace('"webship-js": "~2.0.0"', '"webship-js": "~2.0.0",\n    "@webship-js/payload-steps": "file:tests/step-packs/webship-js-payload-steps-2.0.0-1a2b3c.tgz"') });
  assert.deepStrictEqual(shorts(await sp.suggestFor(app, { list: all, fetchPage: nextApp })), ['bootstrap']);
  // A WordPress project with its pack: WooCommerce, an extension of WordPress, is still offered.
  const wp = project(); sp.addPack(wp, pack('wordpress'));
  const shop = async () => ({ status: 200, headers: {}, html: '<meta name="generator" content="WordPress 6.8"><body class="woocommerce-page">' });
  assert.deepStrictEqual(shorts(await sp.suggestFor(wp, { list: all, fetchPage: shop })), ['woocommerce']);
});

test('the project state the panel and --list-steps read', () => {
  const dir = project();
  sp.addPack(dir, pack('wordpress'));
  sp.addPack(dir, pack('jira'));
  install(dir, '@webship-js/wordpress-steps', { version: '2.2.4' });
  const st = sp.projectState(dir);
  assert.strictEqual(st.stack, 'webship-js');
  assert.strictEqual(st.packs['@webship-js/wordpress-steps'].installed, '2.2.4');
  assert.strictEqual(st.packs['@webship-js/wordpress-steps'].profile, 'default');
  assert.strictEqual(st.packs['@webship-js/jira-steps'].profile, 'jira');
  assert.strictEqual(st.packs['@webship-js/jira-steps'].installed, '');
  assert.ok(st.packs['@webship-js/jira-steps'].ours);
  assert.deepStrictEqual(st.profiles.map((p) => p.name), ['jira']);
  assert.deepStrictEqual(sp.notInstalled(dir), ['@webship-js/jira-steps']);
  assert.strictEqual(sp.projectState(project({ cucumber: null, pkg: null })).stack, 'none');
});

test('cmd-tools-testing.sh: the options, and the verbs they reach', () => {
  const args = fs.readFileSync(path.join(REPO, 'core/scripts/args/arg-testing.sh'), 'utf8');
  for (const o of ["'--list-steps'", "'--add-steps'", "'--remove-steps'", "'--examples'", "'--profile'"]) assert.ok(args.includes(o), o);
  const fun = fs.readFileSync(path.join(REPO, 'core/scripts/functions/fun-testing.sh'), 'utf8');
  for (const verb of ['list', 'add', 'remove', 'examples', 'suggest', 'missing', 'profile-for', 'profiles']) {
    assert.match(fun, new RegExp(`node "\\$\\{TESTING_STEP_PACKS_JS\\}" ${verb} `), verb);
  }
  // npm install runs in the project's container, never on this machine.
  assert.match(fun, /ddev \$\{runner\} install ;/);
  assert.ok(!/^\s*npm install/m.test(fun), 'no npm install on the host');
  // A step verb alone does not set the stack up again.
  assert.match(fun, /\[ "\$\{steps\}" == 'no' \]/);
});

// #919: the suggestion asks the project's own address (rt_url, its row's), over its own scheme.
test('a page is asked through DDEV\'s router for a DDEV site, and directly at any other address, with a TLS name only for a name (#919)', () => {
  const req = (url) => sp.siteRequest(new URL(url), 'ddev-router', 5000);
  let r = req('https://stepsdemo.ddev.site/about?x=1');
  assert.deepStrictEqual([r.secure, r.options.host, r.options.port, r.options.servername, r.options.path, r.options.headers.Host], [true, 'ddev-router', 443, 'stepsdemo.ddev.site', '/about?x=1', 'stepsdemo.ddev.site']);
  r = req('http://127.0.0.1:54233/');
  assert.deepStrictEqual([r.secure, r.options.host, r.options.port, r.options.headers.Host], [false, '127.0.0.1', 54233, '127.0.0.1:54233']);
  assert.ok(!('servername' in r.options) && !('rejectUnauthorized' in r.options), 'plain HTTP has no TLS options');
  r = req('https://172.24.0.2:30443/');
  assert.deepStrictEqual([r.secure, r.options.host, r.options.port], [true, '172.24.0.2', 30443]);
  assert.ok(!('servername' in r.options), 'TLS is never told an IP address as a server name');
  assert.strictEqual(req('https://[::1]:8443/').options.host, '::1');
  assert.ok(!('servername' in req('https://[::1]:8443/').options));
  r = req('http://shop.docksal.site/');
  assert.deepStrictEqual([r.secure, r.options.host, r.options.port], [false, 'shop.docksal.site', 80]);
  assert.strictEqual(req('https://app.example.com/').options.servername, 'app.example.com', 'a name keeps its server name');
});

test('a page of a site on a port of this machine is read over plain HTTP, a same-host redirect followed (#919)', async () => {
  const http = require('http');
  const server = http.createServer((q, s) => {
    if (q.url === '/') { s.writeHead(302, { location: '/home' }); s.end(); return; }
    s.writeHead(200, { 'content-type': 'text/html' });
    s.end(`<link href="./_app/immutable/entry/start.Ab12.js" rel="modulepreload"><p>${q.headers.host}</p>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const page = await sp.fetchSitePage(`http://127.0.0.1:${port}/`);
    assert.strictEqual(page.status, 200);
    assert.match(page.html, /start\.Ab12\.js/);
    assert.match(page.html, new RegExp(`<p>127\\.0\\.0\\.1:${port}</p>`), 'the Host header is the address with its port');
  } finally {
    server.close();
  }
});

test('the suggestion asks the address it is given (--url), else the DDEV one, and says when it has none (#919)', async () => {
  const known = sp.knownPacks();
  const all = [...known.values()].map((m) => sp.describePack({ name: m.name }, known));
  const site = async (u) => { asked = u; return { status: 200, headers: {}, html: '<meta name="generator" content="WordPress 6.8">' }; };
  let asked = '';
  // A project of Docker Compose: no .ddev/, its address from its runtime.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-steps-'));
  fs.writeFileSync(path.join(dir, 'package.json'), PACKAGE);
  let s = await sp.suggestFor(dir, { list: all, fetchPage: site, url: 'http://127.0.0.1:54233' });
  assert.strictEqual(asked, 'http://127.0.0.1:54233/');
  assert.strictEqual(s.host, '127.0.0.1:54233');
  assert.deepStrictEqual(s.hits.map((h) => h.pack.short), ['wordpress']);
  // The address given wins over a .ddev/ the project template may ship.
  s = await sp.suggestFor(project(), { list: all, fetchPage: site, url: 'http://172.24.0.2:30080/x' });
  assert.strictEqual(asked, 'http://172.24.0.2:30080/');
  // Without it, a DDEV site keeps its own address; with neither, nothing is fetched and the reason is said.
  await sp.suggestFor(project(), { list: all, fetchPage: site });
  assert.strictEqual(asked, 'https://stepsdemo.ddev.site/');
  asked = '';
  s = await sp.suggestFor(dir, { list: all, fetchPage: site });
  assert.strictEqual(asked, '');
  assert.deepStrictEqual(s.hits, []);
  assert.match(s.error, /no address for the project/);
});

test('the testing setup hands the suggestion the address its runtime gives the project (#919)', () => {
  const fun = fs.readFileSync(path.join(ROOT, 'core', 'scripts', 'functions', 'fun-testing.sh'), 'utf8');
  const body = fun.slice(fun.indexOf('function testing_steps_suggest()'), fun.indexOf('\n}\n', fun.indexOf('function testing_steps_suggest()')));
  assert.match(body, /declare -f rt_url > \/dev\/null && url="\$\(cd "\$\{project_path\}" && rt_url 2>\/dev\/null\)"/);
  assert.match(body, /suggest "\$\{project_path\}" \$\{url:\+"--url=\$\{url\}"\}/);
});
