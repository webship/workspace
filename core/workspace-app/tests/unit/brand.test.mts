// The product's name and brand as settings (#1120).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { brandOf, DEFAULT_NAME } from '../../brand.mts';
import * as i18n from '../../i18n.mts';

const APP = path.join(import.meta.dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(APP, f), 'utf8');

test('no brand: the defaults, and style.yml\'s workspace_name is still the short name', () => {
  const b = brandOf({}, { workspace_name: 'Lab' });
  assert.strictEqual(b.name, DEFAULT_NAME);
  assert.strictEqual(b.shortName, 'Lab');
  assert.deepStrictEqual(b.links, { help: '/help', docs: '' });
  assert.strictEqual(brandOf().shortName, 'Workspace');
});

test('a brand of its own, and what is refused', () => {
  const b = brandOf({ brand: {
    name: '  Acme   Workspace ', short_name: 'Acme', tagline: 'Build, test, ship', footer: 'Acme Inc.',
    logo: 'acme/logo.svg', logo_dark: '../etc/passwd', favicon: 'https://evil.example/x.png',
    links: { help: 'https://docs.acme.example/help', docs: 'javascript:alert(1)' },
  } }, { workspace_name: 'Lab' });
  assert.strictEqual(b.name, 'Acme Workspace');
  assert.strictEqual(b.shortName, 'Acme', 'brand.short_name wins over style.yml');
  assert.strictEqual(b.logo, 'acme/logo.svg');
  assert.strictEqual(b.logoDark, '', 'never a path out of public/');
  assert.strictEqual(b.favicon, '', 'never an address elsewhere');
  assert.strictEqual(b.links.help, 'https://docs.acme.example/help');
  assert.strictEqual(b.links.docs, '', 'only a path here or an http(s) address');
});

test('a name per language: English to every reader, the page\'s language on the page', () => {
  const flat = i18n.flattenLanguages({ brand: { name: { en: 'Acme Workspace', ar: 'مساحة أكمي' } } }, 'brand-test');
  const b = brandOf(flat, {});
  assert.strictEqual(b.name, 'Acme Workspace');
  assert.strictEqual(i18n.t(b.name, undefined, 'ar'), 'مساحة أكمي');
  assert.strictEqual(i18n.t(b.name, undefined, 'en'), 'Acme Workspace');
  i18n.flattenLanguages({}, 'brand-test');
});

test('every place that names the product reads the brand', () => {
  const server = read('server.js');
  assert.doesNotMatch(server, /· Webship Workspace`/, 'page titles');
  assert.doesNotMatch(server, /pageShell\('Webship Workspace'/, 'the home page');
  assert.match(server, /brand\(\)\.footer/, 'the footer');
  assert.match(server, /navLink\(brand\(\)\.links\.help/, 'the Help button');
  assert.match(read('assistant.js'), /You are the \$\{require\('\.\/brand\.mts'\)\.brand\(\)\.name\} AI Assistant/, "the assistant's prompt");
  assert.doesNotMatch(read('auth-google.js'), /<h1>Webship Workspace<\/h1>/, 'the sign-in page');
  assert.doesNotMatch(read('report-pdf.js'), /rendered by the Webship Workspace dashboard/, 'the test report');
  assert.match(fs.readFileSync(path.join(APP, '..', 'scripts', 'bootstrap.sh'), 'utf8'), /WORKSPACE_BRAND=/, 'the scripts');
});

test('settings.yml and its template carry the brand block, and Settings explains it', () => {
  for (const f of ['settings.yml', 'settings.template.yml']) assert.match(fs.readFileSync(path.join(APP, '..', 'config', f), 'utf8'), /\nbrand:\n  name: Webship Workspace\n/);
  const labels = fs.readFileSync(path.join(APP, '..', 'config', 'settings.labels.yml'), 'utf8');
  for (const k of ['name', 'short_name', 'tagline', 'footer', 'logo', 'logo_dark', 'favicon', 'links.help', 'links.docs']) assert.match(labels, new RegExp(`\\nbrand\\.${k.replace('.', '\\.')}:\\n  label: `));
});
