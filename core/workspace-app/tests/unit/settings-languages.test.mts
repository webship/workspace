// A settings text in each language: one input per language, one string or a map written back (#1121).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { languageValues, perLanguageRow, perLanguageValue } from '../../settings-languages.mts';

const APP = path.join(import.meta.dirname, '..', '..');

test('a plain text is the English one; a map is read; anything else is not a text in each language', () => {
  assert.deepStrictEqual(languageValues('Acme Workspace'), { en: 'Acme Workspace' });
  assert.deepStrictEqual(languageValues('"Acme: Workspace"'), { en: 'Acme: Workspace' });
  assert.deepStrictEqual(languageValues('{ en: Acme, ar: "أكمي" }'), { en: 'Acme', ar: 'أكمي' });
  assert.strictEqual(languageValues('{ a: 1 }'), null, 'a map without English is not one');
  assert.strictEqual(languageValues('[a, b]'), null);
});

test('the inputs: a marked key or a map already written per language, English first', () => {
  assert.strictEqual(perLanguageRow({ value: 'Acme' }, false), null, 'not marked: an ordinary field');
  const rows = perLanguageRow({ value: 'Acme' }, true)!;
  assert.deepStrictEqual(rows.map((r) => [r.code, r.value, r.dir]), [['en', 'Acme', 'ltr'], ['fr', '', 'ltr'], ['ar', '', 'rtl']]);
  const two = [{ code: 'en' }, { code: 'fr' }];
  const kept = perLanguageRow({ value: '{ en: Acme, fr: Acmé, de: Akme }' }, false, two)!;
  assert.deepStrictEqual(kept.map((r) => [r.code, r.value]), [['en', 'Acme'], ['fr', 'Acmé'], ['de', 'Akme']], 'the languages of the names, then one a value already has');
  assert.strictEqual(perLanguageRow({ value: 'x', secret: true }, true), null);
});

test('what is written: one string when only English is filled, else the map, every text JSON-quoted', () => {
  assert.deepStrictEqual(perLanguageValue({ lang_4_ar: '  ' }, 4, 'Acme'), { raw: false, value: 'Acme' });
  assert.deepStrictEqual(perLanguageValue({ lang_4_ar: 'أكمي', lang_4_fr: 'Acmé', lang_5_ar: 'other line' }, 4, 'Acme'),
    { raw: true, value: '{ en: "Acme", ar: "أكمي", fr: "Acmé" }' });
  assert.deepStrictEqual(perLanguageValue({ 'lang_4_../x': 'y', lang_4_ar: 'a: "b"\n#c' }, 4, 'A'),
    { raw: true, value: '{ en: "A", ar: "a: \\"b\\" #c" }' }, 'no odd code, no line break, quotes escaped');
});

test('the form and the save are wired, and the labels mark the texts an owner may write per language', () => {
  const server = fs.readFileSync(path.join(APP, 'server.js'), 'utf8');
  assert.match(server, /perLanguageRow\(r, meta\.languages\(r\.dotted\), i18n\.offeredLanguages\(/);
  assert.match(server, /name="langs_\$\{r\.line\}" value="1"/);
  assert.match(server, /perLanguageValue\(form, r\.line, value\)/);
  assert.match(fs.readFileSync(path.join(APP, 'settings-file.js'), 'utf8'), /const out = raw \? value :/);
  const labels = fs.readFileSync(path.join(APP, '..', 'config', 'settings.labels.yml'), 'utf8');
  for (const k of ['brand.name', 'presentation.label', 'presentation.noun', 'assistant.name']) {
    assert.match(labels, new RegExp(`\\n${k.replace('.', '\\.')}:\\n(?:  .*\\n)*?  languages: true\\n`), k);
  }
});
