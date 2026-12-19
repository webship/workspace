/**
 * The dashboard's languages (#1118): which language a request is drawn in, the lookup, the page
 * translated on its way out, names written per language in a settings file, the mirrored stylesheet,
 * and the check that keeps every string a person reads in the English catalog.
 */

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

import * as i18n from '../../i18n.mts';
import { flipCss, flipDeclaration } from '../../css-rtl.mts';
import * as ex from '../../i18n-extract.mts';

const APP = path.join(import.meta.dirname, '..', '..');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(APP, f), 'utf8'));

test('the language of every page is settings.yml language:, with no switch per page or browser', () => {
  assert.strictEqual(i18n.uiLanguageOf('en-US'), 'en');
  assert.strictEqual(i18n.uiLanguageOf('ar-JO'), 'ar');
  assert.strictEqual(i18n.uiLanguageOf('fr-FR'), 'fr');
  assert.strictEqual(i18n.uiLanguageOf('de-DE'), 'en', 'a language with no strings yet draws in English');
  assert.strictEqual(i18n.uiLanguageOf(undefined), 'en');
  assert.strictEqual(i18n.languageFor('a=1; ws-lang=ar', 'en-US'), 'en', 'a cookie from the old toolbar menu changes nothing');
  assert.strictEqual(i18n.languageFor('', 'ar-SA'), 'ar');
  assert.strictEqual(i18n.languageFor('ws-lang=en', 'fr-FR'), 'fr');
  assert.strictEqual(i18n.ownChoice('ws-lang=ar'), '');
  assert.strictEqual(i18n.dirOf('ar'), 'rtl');
  assert.strictEqual(i18n.dirOf('en'), 'ltr');
});

test('t() looks a text up in the request\'s language and fills its {names}; English is the text itself', () => {
  assert.strictEqual(i18n.t('Settings'), 'Settings', 'outside a request: English');
  i18n.withLanguage('ar', () => {
    assert.strictEqual(i18n.t('Settings'), 'الإعدادات');
    assert.strictEqual(i18n.t('Ask the {name}', { name: 'X' }), 'اسأل X');
    assert.strictEqual(i18n.t('No such string here {n}', { n: 3 }), 'No such string here 3', 'untranslated: English, filled');
    assert.strictEqual(i18n.currentLanguage(), 'ar');
  }, 'ar');
});

test('a page is translated on its way out: whole texts and the attributes a person reads, never code, scripts or translate="no"', () => {
  const html = '<p title="Settings"> Settings </p><code>Settings</code><pre>Help</pre><span translate="no">Help <b>Help</b></span>'
    + '<script>var x = "<b>Help</b>";</script><textarea>Help</textarea><a aria-label="Help">Help me</a><!-- Help -->';
  const out = i18n.localizeHtml(html, 'ar');
  assert.match(out, /<p title="الإعدادات"> الإعدادات <\/p>/, 'text and title, spaces kept');
  assert.match(out, /<code>Settings<\/code><pre>Help<\/pre>/);
  assert.match(out, /<span translate="no">Help <b>Help<\/b><\/span>/);
  assert.match(out, /<script>var x = "<b>Help<\/b>";<\/script><textarea>Help<\/textarea>/);
  assert.match(out, /aria-label="المساعدة">Help me</, 'only a whole text matches');
  assert.match(out, /<!-- Help -->/);
  assert.strictEqual(i18n.localizeHtml(html, 'en'), html, 'English is left alone');
});

test('localizeResponse translates an HTML answer sent whole, and leaves a stream, a fixed length and other types alone', () => {
  const fake = (type: string, extra: Record<string, string> = {}) => {
    const headers: Record<string, unknown> = {};
    const r = { body: '' as unknown, written: [] as unknown[],
      writeHead(_s: number, h: Record<string, string>) { Object.assign(headers, h); return r; },
      write(c: unknown) { r.written.push(c); return true; },
      end(b?: unknown) { r.body = b; return r; },
      getHeader(n: string) { return Object.entries(headers).find(([k]) => k.toLowerCase() === n)?.[1]; } };
    i18n.localizeResponse(r, 'ar');
    r.writeHead(200, { 'Content-Type': type, ...extra });
    return r;
  };
  const a = fake('text/html; charset=utf-8'); a.end('<b>Settings</b>');
  assert.strictEqual(a.body, '<b>الإعدادات</b>');
  const b = fake('application/json'); b.end('<b>Settings</b>');
  assert.strictEqual(b.body, '<b>Settings</b>');
  const c = fake('text/html', { 'Content-Length': '15' }); c.end('<b>Settings</b>');
  assert.strictEqual(c.body, '<b>Settings</b>');
  const d = fake('text/html'); d.write('<b>Settings</b>'); d.end('<b>Settings</b>');
  assert.strictEqual(d.body, '<b>Settings</b>', 'a streamed answer is command output');
});

test('a text setting may be written per language: read as English, the others translated, and they win over the catalogs', () => {
  const flat = i18n.flattenLanguages({ brand: { name: { en: 'Acme Workspace', ar: 'مساحة عمل أكمي' } }, list: [{ label: { en: 'Help', ar: 'عون' } }], git: { ui: 'x' } }, 'test.yml');
  assert.deepStrictEqual(flat, { brand: { name: 'Acme Workspace' }, list: [{ label: 'Help' }], git: { ui: 'x' } }, 'a map without en is not a per-language value');
  i18n.withLanguage('ar', () => {
    assert.strictEqual(i18n.t('Acme Workspace'), 'مساحة عمل أكمي');
    assert.strictEqual(i18n.t('Help'), 'عون', 'the owner\'s own words win over the core catalog');
  });
  i18n.flattenLanguages({}, 'test.yml');
  i18n.withLanguage('ar', () => assert.strictEqual(i18n.t('Help'), 'المساعدة', 'and go when the setting does'));
});

test('a plugin adds its strings; the core\'s entry wins over a plugin\'s for the same text', () => {
  i18n.addTranslations('acme', 'ar', { 'Acme work item': 'عنصر عمل أكمي', Settings: 'something else' });
  i18n.withLanguage('ar', () => {
    assert.strictEqual(i18n.t('Acme work item'), 'عنصر عمل أكمي');
    assert.strictEqual(i18n.t('Settings'), 'الإعدادات');
  });
  assert.ok(i18n.catalogFor('ar')['Acme work item'], 'and the browser gets it');
  assert.throws(() => i18n.addTranslations('acme', 'Arabic', {}), /language code/);
  i18n.dropTranslations('acme');
  i18n.withLanguage('ar', () => assert.strictEqual(i18n.t('Acme work item'), 'Acme work item'));
});

test('the stylesheet is mirrored for a right-to-left page: sides swap in declarations, never in selectors', () => {
  assert.deepStrictEqual(flipDeclaration('margin-left', ' 2rem'), ['margin-right', ' 2rem']);
  assert.deepStrictEqual(flipDeclaration('left', '0'), ['right', '0']);
  assert.deepStrictEqual(flipDeclaration('padding', '1px 2px 3px 4px'), ['padding', '1px 4px 3px 2px']);
  assert.deepStrictEqual(flipDeclaration('border-radius', '1px 2px 3px 4px'), ['border-radius', '2px 1px 4px 3px']);
  assert.deepStrictEqual(flipDeclaration('text-align', ' left !important'), ['text-align', ' right !important']);
  assert.deepStrictEqual(flipDeclaration('transform', 'translateX(-100%)'), ['transform', 'translateX(100%)']);
  assert.deepStrictEqual(flipDeclaration('--left-gap', '1px'), ['--left-gap', '1px']);
  const css = '.toolbar-nav-left { margin-left: 1rem; } @media (min-width: 1px) { .a { right: 0 } } .b { /* rtl:ignore */ left: 0 } .c { background: url(data:image/png;base64,AAA) }';
  const out = flipCss(css);
  assert.match(out, /\.toolbar-nav-left \{ margin-right: 1rem; \}/);
  assert.match(out, /\.a \{ left: 0 \}/);
  assert.match(out, /\.b \{ \/\* rtl:ignore \*\/ left: 0 \}/);
  assert.match(out, /url\(data:image\/png;base64,AAA\)/);
  assert.match(flipCss('.t {\n  top: 1px; /* clear */\n  left: 50%;\n}'), /\/\* clear \*\/\n  right: 50%;/, 'a declaration after a comment is mirrored too');
});

test('the extractor reads the texts a person reads in a template, and calls a text with a value in it composed', () => {
  const src = 'const a = `<div title="Open the file" class="x">${icon} Save <code>npm i</code></div><p>${n} projects</p>`;\n'
    + "const b = { label: 'Run a tool', id: 'run-a-tool' }; el.textContent = 'Saved'; t('Ask the {name}', { name });\n"
    + "// <b>Not this</b>\nconst re = /<b>x<\\/b>/; const url = 'https://example.com/a';";
  const found = ex.textsOf(src, 'x.js');
  const statics = found.filter((f) => !f.composed).map((f) => f.text).sort();
  assert.deepStrictEqual(statics, ['Ask the {name}', 'Open the file', 'Run a tool', 'Save', 'Saved']);
  assert.deepStrictEqual(found.filter((f) => f.composed).map((f) => f.text), ['{…} projects']);
});

test('every string a person reads in the core is in i18n/en.json (node i18n-extract.mts writes it)', () => {
  const { strings } = ex.extract(ex.coreSources(), APP);
  const en = readJson('i18n/en.json');
  const missing = strings.filter((s) => !en.includes(s));
  assert.deepStrictEqual(missing, [], 'new strings: run `node i18n-extract.mts` in core/workspace-app so translators see them');
});

test('no new text with a value in it outside t(): composed strings may only shrink (i18n/composed-baseline.json)', () => {
  const { composed } = ex.extract(ex.coreSources(), APP);
  const baseline: Record<string, string[]> = readJson('i18n/composed-baseline.json');
  const fresh = composed.filter((f) => !(baseline[f.file] || []).includes(f.text));
  assert.deepStrictEqual(fresh.map((f) => `${f.file}:${f.line} ${f.text}`), [],
    "write it with t('… {name} …', { name }) and add the text to the catalogs");
});

test('every translation keeps the {names} of its English text (an article may go), and every catalog is strings only', () => {
  for (const l of i18n.UI_LANGUAGES) {
    if (l.code === 'en') continue;
    const cat: Record<string, string> = readJson(`i18n/${l.code}.json`);
    for (const [k, v] of Object.entries(cat)) {
      if (k.startsWith('//')) continue;
      assert.strictEqual(typeof v, 'string', `${l.code}: ${k}`);
      // Every value the translation names is one the English text fills; a language may leave one out
      // (Arabic has no "a"/"an": {a}), but never name one that is not there.
      const names = (s: string) => new Set(s.match(/\{[a-zA-Z0-9_]+\}/g) || []);
      for (const n of names(v)) assert.ok(names(k).has(n), `${l.code}: "${k}" → "${v}" names ${n}`);
      for (const n of names(k)) if (n !== '{a}') assert.ok(names(v).has(n), `${l.code}: "${k}" → "${v}" leaves out ${n}`);
    }
  }
});

test('the coverage report says what a language lacks', () => {
  const r = ex.report(['A', 'B', 'C', 'D'], { A: 'a', C: 'c' });
  assert.deepStrictEqual(r, { missing: ['B', 'D'], covered: 2, total: 4, share: 0.5 });
});

test('every catalog translates what another catalog translates: a page is never half in one language for want of a string', () => {
  const dir = path.join(APP, 'i18n');
  const cats = fs.readdirSync(dir).filter((f) => /^[a-z]{2}\.json$/.test(f) && f !== 'en.json')
    .map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))] as const);
  const all = new Set(cats.flatMap(([, c]) => Object.keys(c)));
  for (const [f, c] of cats) {
    const missing = [...all].filter((k) => !(k in c));
    assert.deepStrictEqual(missing, [], `${f} lacks ${missing.length} string(s) another catalog has`);
  }
});
