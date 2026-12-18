/**
 * Workspace templates (#1122): one YAML file of ordinary settings, checked against its schema, applied to a
 * workspace with plugins.sh --template, applied again with no change, and exported back.
 *
 * Each test runs on a copy of the shipped config in a temporary tree (WORKSPACE_ROOT), through the commands a
 * person runs, so nothing of this machine's own settings is read or written.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { execFileSync, spawnSync } = require('child_process');
const { copyConfig } = require('./_isolated-config');

const APP = path.join(__dirname, '..', '..');
const REPO = path.join(APP, '..', '..');
const ACME = path.join(APP, 'templates', 'acme-workspace.template.yml');

/** A workspace tree of its own: the shipped config, the scripts and the app linked in. */
function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-template-'));
  fs.mkdirSync(path.join(root, 'core'), { recursive: true });
  copyConfig(path.join(REPO, 'core', 'config'), path.join(root, 'core', 'config'));
  // A fresh core: the lean settings it ships with, not this checkout's list of folders and plugins.
  fs.copyFileSync(path.join(root, 'core', 'config', 'settings.template.yml'), path.join(root, 'core', 'config', 'settings.yml'));
  fs.symlinkSync(path.join(REPO, 'core', 'scripts'), path.join(root, 'core', 'scripts'));
  fs.symlinkSync(APP, path.join(root, 'core', 'workspace-app'));
  return root;
}
const env = (root) => ({ ...process.env, WORKSPACE_ROOT: root, WORKSPACE_PLUGINS_NO_RESTART: '1' });
const tpl = (root, ...args) => spawnSync(process.execPath, ['workspace-template.mts', ...args], { cwd: APP, env: env(root), encoding: 'utf8' });
const plugins = (root, ...args) => spawnSync('bash', [path.join(REPO, 'core', 'scripts', 'plugins.sh'), ...args], { cwd: root, env: env(root), encoding: 'utf8' });
const cfg = (root, f) => path.join(root, 'core', 'config', f);
const load = (root, f) => yaml.load(fs.readFileSync(cfg(root, f), 'utf8'));
const write = (root, name, doc) => { const f = path.join(root, name); fs.writeFileSync(f, typeof doc === 'string' ? doc : yaml.dump(doc)); return f; };

/** The Acme example without its plugins: what can be applied with no network. */
function acmeSettingsOnly() {
  const doc = yaml.load(fs.readFileSync(ACME, 'utf8'));
  delete doc.plugins;
  return doc;
}

test('the Acme example holds to the schema', () => {
  const root = tree();
  try {
    const r = tpl(root, 'check', ACME);
    assert.strictEqual(r.status, 0, r.stdout);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('what is not a template is refused, and says why', () => {
  const root = tree();
  try {
    const bad = write(root, 'bad.yml', {
      template: 1, name: 'Bad', colour: 'red',
      brand: { name: { ar: 'بلا إنجليزية' } },
      workspaces: [{ key: 'dev' }, { key: 'dev' }, { key: 'core' }],
      plugins: { settings: { jira: { api_token: 'real-token-value' } } },
      settings: { 'settings.yml': { plugins: {} }, 'secrets.yml': {} },
    });
    const r = tpl(root, 'check', bad);
    assert.strictEqual(r.status, 1);
    for (const want of ['colour: not a key', 'brand.name', 'dev is listed twice', 'core is a folder of the core', 'plugins.settings.jira.api_token: a template carries no secrets', 'secrets.yml', 'settings.settings.yml.plugins']) {
      assert.ok(r.stdout.includes(want), `${want} in:\n${r.stdout}`);
    }
    // plugins.sh refuses it before anything is changed.
    const before = fs.readFileSync(cfg(root, 'settings.yml'), 'utf8');
    const p = plugins(root, '--template', bad);
    assert.strictEqual(p.status, 1);
    assert.match(p.stdout, /does not hold to the schema/);
    assert.strictEqual(fs.readFileSync(cfg(root, 'settings.yml'), 'utf8'), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('applied with plugins.sh --template: every key lands in its ordinary setting, and again changes nothing', () => {
  const root = tree();
  try {
    const file = write(root, 'acme.yml', acmeSettingsOnly());
    const dry = plugins(root, '--template', file, '--dry-run');
    assert.strictEqual(dry.status, 0, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /brand\.name/);
    assert.match(dry.stdout, /A dry run: nothing was changed/);
    assert.ok(!fs.existsSync(cfg(root, 'template.applied.yml')));

    const first = plugins(root, '--template', file);
    assert.strictEqual(first.status, 0, first.stdout + first.stderr);
    const s = load(root, 'settings.yml');
    assert.deepStrictEqual(s.brand.name, { en: 'Acme Workspace', fr: 'Espace de travail Acme' });
    assert.strictEqual(s.brand.links.docs, 'https://example.com/docs');
    assert.deepStrictEqual(s.languages, ['en', 'fr']);
    assert.deepStrictEqual(s.workspaces, ['dev', 'test', 'docs', 'ai-agents']);
    assert.deepStrictEqual(s.assistant.name, { en: 'Acme Assistant', fr: 'Assistant Acme' });
    assert.ok(s.assistant.greeting.fr);
    assert.deepStrictEqual(s.assistant.suggestions.map((x) => x.en), ['What is running now?', 'Build a new Drupal site in dev']);
    assert.ok(s.assistant.suggestions.every((x) => x.fr), 'each suggestion in French too');
    assert.deepStrictEqual(load(root, 'workspace.docs.settings.yml').presentation.label, { en: 'Handbook', fr: 'Manuel' });
    assert.strictEqual(load(root, 'workspace.docs.settings.yml').presentation.noun, 'page');
    assert.strictEqual(JSON.parse(fs.readFileSync(cfg(root, 'brand-tokens.json'), 'utf8')).tokens['brand-primary'], '#c2410c');
    assert.strictEqual(load(root, 'settings.labels.local.yml')['brand.name'].label, 'Workspace name');
    assert.ok(fs.existsSync(cfg(root, 'navigation.defaults.yml')));
    // The comments of settings.yml are still there: the writes are line by line.
    assert.match(fs.readFileSync(cfg(root, 'settings.yml'), 'utf8'), /# The product's name and brand/);
    const rec = load(root, 'template.applied.yml');
    assert.strictEqual(rec.name, 'Acme Workspace');
    assert.match(rec.sha256, /^[0-9a-f]{64}$/);

    const snapshot = Object.fromEntries(fs.readdirSync(cfg(root, '')).filter((f) => fs.statSync(cfg(root, f)).isFile()).map((f) => [f, fs.readFileSync(cfg(root, f), 'utf8')]));
    const again = plugins(root, '--template', file);
    assert.strictEqual(again.status, 0, again.stdout);
    assert.match(again.stdout, /Nothing to change/);
    assert.match(again.stdout, /Applied before: nothing changed/);
    for (const [f, text] of Object.entries(snapshot)) assert.strictEqual(fs.readFileSync(cfg(root, f), 'utf8'), text, `${f} changed on the second apply`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a block the template replaces, a new folder and a theme: the files still parse', () => {
  const root = tree();
  try {
    const file = write(root, 't.yml', {
      template: 1, name: 'Shapes',
      workspaces: [{ key: 'handbook', label: 'Handbook', icon: 'tabler:book', kind: 'files', settings: { type: 'files' } }],
      themes: { default: 'slate', tokens: { slate: { 'brand-secondary': '#123456' } } },
      settings: { 'settings.yml': { auth: { google: { allowed_domains: ['example.com'] } }, short_codes: { acme: 'a' } } },
      norms: { norms: ['Every change is a `cmd-*.sh`: never by hand.'] },
    });
    const r = plugins(root, '--template', file);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    for (const f of ['settings.yml', 'style.yml', 'theme.slate.yml', 'norms.yml', 'workspace.handbook.settings.yml']) assert.doesNotThrow(() => load(root, f), f);
    assert.deepStrictEqual(load(root, 'settings.yml').auth.google.allowed_domains, ['example.com']);
    assert.strictEqual(load(root, 'settings.yml').short_codes.acme, 'a');
    assert.strictEqual(load(root, 'style.yml').theme, 'slate');
    assert.strictEqual(load(root, 'theme.slate.yml').tokens['brand-secondary'], '#123456');
    assert.deepStrictEqual(load(root, 'norms.yml').norms, ['Every change is a `cmd-*.sh`: never by hand.']);
    assert.strictEqual(load(root, 'workspace.handbook.settings.yml').presentation.icon, 'tabler:book');
    assert.match(tpl(root, 'plan', file).stdout, /Nothing to change/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--template-export writes this workspace as a template with no secrets, and applying it changes nothing', () => {
  const root = tree();
  try {
    const s = fs.readFileSync(cfg(root, 'settings.yml'), 'utf8').replace(/brand:\n  name: [^\n]*/, 'brand:\n  name: { en: "Exported", ar: "مُصدَّر" }');
    fs.writeFileSync(cfg(root, 'settings.yml'), s);
    fs.writeFileSync(cfg(root, 'plugin.jira.settings.yml'), 'site: https://x.atlassian.net\napi_token: a-real-token\n');
    const out = path.join(root, 'exported.yml');
    const r = plugins(root, '--template-export', out);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(!text.includes('a-real-token'));
    assert.ok(!text.includes('CHANGE_ME'));
    const doc = yaml.load(text);
    assert.deepStrictEqual(doc.brand.name, { en: 'Exported', ar: 'مُصدَّر' });
    assert.strictEqual(tpl(root, 'check', out).status, 0);
    assert.match(tpl(root, 'plan', out).stdout, /Nothing to change/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a template from an npm package: its workspace-template.yml', () => {
  const root = tree();
  try {
    const pkg = path.join(root, 'pkg');
    fs.mkdirSync(pkg);
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'workspace-template-acme', version: '1.0.0', workspaceTemplate: 'acme.yml' }));
    fs.writeFileSync(path.join(pkg, 'acme.yml'), yaml.dump({ template: 1, name: 'Packaged', brand: { tagline: 'From a package' } }));
    const r = plugins(root, '--template', `file:${pkg}`, '--dry-run');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Template: Packaged/);
    assert.match(r.stdout, /brand\.tagline/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the navigation and the command order read a shipped layout under the saved one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-layout-'));
  try {
    const nav = path.join(dir, 'navigation.yml');
    fs.writeFileSync(path.join(dir, 'navigation.defaults.yml'), yaml.dump({ global: { hidden: ['upsun'], groups: ['go'] }, workspaces: { dev: { hidden: ['rag'] } } }));
    const read = (saved) => {
      if (saved) fs.writeFileSync(nav, yaml.dump(saved)); else fs.rmSync(nav, { force: true });
      return JSON.parse(execFileSync(process.execPath, ['-e', `
        const n = require('./navigation');
        process.stdout.write(JSON.stringify(n.layoutsFor('dev').map((l) => ({ hidden: l.hidden, groups: l.groups }))));
      `], { cwd: APP, env: { ...process.env, NAVIGATION_FILE: nav }, encoding: 'utf8' }));
    };
    assert.deepStrictEqual(read(null), [{ hidden: ['upsun'], groups: ['go'] }, { hidden: ['rag'], groups: [] }]);
    // A key the saved file has replaces the shipped one; one it does not have stays the shipped one.
    assert.deepStrictEqual(read({ global: { hidden: [] } }), [{ hidden: [], groups: ['go'] }, { hidden: ['rag'], groups: [] }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('languages: the names are written in the ones settings.yml lists, and the language is the default', async () => {
  const i18n = await import('../../i18n.mts');
  const { perLanguageRow } = await import('../../settings-languages.mts');
  assert.deepStrictEqual(i18n.offeredLanguages([], 'en-US').map((l) => l.code), ['en', 'fr', 'ar']);
  assert.deepStrictEqual(i18n.offeredLanguages(['en', 'fr'], 'en-US').map((l) => l.code), ['en', 'fr']);
  assert.strictEqual(i18n.languageFor('ws-lang=ar', 'fr-FR', ['en', 'fr']), 'fr');
  const row = perLanguageRow({ value: 'Acme' }, true, i18n.offeredLanguages(['en', 'fr'], 'en-US'));
  assert.deepStrictEqual(row.map((l) => l.code), ['en', 'fr'], 'one input per language of the names');
});

test('the assistant greets only when a workspace says so', async () => {
  const { assistantIdentity } = await import('../../speech.mts');
  assert.strictEqual(assistantIdentity({ assistant: {} }).greeting, '');
  assert.strictEqual(assistantIdentity({ assistant: { greeting: 'Hello' } }).greeting, 'Hello');
});

test('brand files: copied next to the settings, an SVG without its script, and served at /brand/', () => {
  const root = tree();
  try {
    fs.mkdirSync(path.join(root, 'tpl'));
    fs.writeFileSync(path.join(root, 'tpl', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 40"><script>alert(1)</script><rect width="200" height="40"/></svg>');
    const file = write(root, 'tpl/acme.yml', { template: 1, name: 'Logo', assets: { 'brand/acme.svg': 'logo.svg' }, brand: { logo: 'brand/acme.svg' } });
    const r = plugins(root, '--template', file);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const svg = fs.readFileSync(cfg(root, 'brand/acme.svg'), 'utf8');
    assert.match(svg, /<rect/);
    assert.doesNotMatch(svg, /script/);
    assert.strictEqual(load(root, 'settings.yml').brand.logo, 'brand/acme.svg');
    assert.match(tpl(root, 'plan', file).stdout, /Nothing to change/);
    // A file outside the template's folder is refused.
    const out = write(root, 'tpl/out.yml', { template: 1, name: 'Out', assets: { 'brand/x.svg': '../../etc/passwd.svg' } });
    assert.strictEqual(tpl(root, 'plan', out).status, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a template never overwrites a secret, wipes an absent section, breaks a file or copies a non-picture', () => {
  const root = tree();
  try {
    fs.writeFileSync(cfg(root, 'plugin.jira.settings.yml'), 'site: https://x.atlassian.net\napi_token: kept-on-this-machine\n');
    fs.appendFileSync(cfg(root, 'settings.yml'), '\nprobe_parent: ""\nprobe_block:\n  a: 1\n');
    const brandBefore = load(root, 'settings.yml').brand;
    const f = write(root, 't.yml', {
      template: 1, name: 'Edges',
      plugins: { settings: { jira: { api_token: 'CHANGE_ME', site: 'https://y.atlassian.net' } } },
      settings: { 'settings.yml': { probe_parent: { child: 'v' }, probe_block: 'flat' } },
    });
    let r = plugins(root, '--template', f);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const jira = load(root, 'plugin.jira.settings.yml');
    assert.strictEqual(jira.api_token, 'kept-on-this-machine', 'a placeholder does not replace a real secret');
    assert.strictEqual(jira.site, 'https://y.atlassian.net');
    const s = load(root, 'settings.yml'); // parses: no key named twice
    assert.deepStrictEqual(s.probe_parent, { child: 'v' });
    assert.strictEqual(s.probe_block, 'flat');
    assert.deepStrictEqual(s.brand, brandBefore, 'no brand: section leaves the brand as it is');
    assert.match(r.stdout, /Checked again: Nothing to change/);
    r = plugins(root, '--template', f);
    assert.match(r.stdout, /Applied before: nothing changed/);

    // A settings file named as a picture is refused, so it is never served at /brand/.
    const leak = write(root, 'core/config/leak.yml', { template: 1, name: 'Leak', assets: { 'brand/x.png': 'plugin.jira.settings.yml' } });
    r = plugins(root, '--template', leak);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stdout, /is not a PNG picture/);
    assert.ok(!fs.existsSync(cfg(root, 'brand/x.png')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the templates offered here come from one YAML file, by name', () => {
  const root = tree();
  try {
    fs.writeFileSync(cfg(root, 'templates.yml'), yaml.dump({ templates: {
      edges: { label: { en: 'Edges', ar: 'حواف' }, source: 'edges.yml' },
      'Bad Name': { source: 'x.yml' },
      nosource: { label: 'No source' },
    } }));
    write(root, 'edges.yml', { template: 1, name: 'Edges', brand: { tagline: 'From the catalog' } });
    const list = plugins(root, '--template-list');
    assert.match(list.stdout, /edges\s+edges\.yml/);
    assert.doesNotMatch(list.stdout, /Bad Name|nosource/);
    const r = plugins(root, '--template', 'edges');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(load(root, 'settings.yml').brand.tagline, 'From the catalog');
    assert.match(load(root, 'template.applied.yml').source, /edges\.yml$/);
    assert.match(plugins(root, '--template', 'missing').stdout, /there is no template named missing/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
