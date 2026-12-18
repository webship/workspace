/**
 * A settings text in each language (#1121).
 *
 * A text the owner may change (the product's name, a workspace's label, a tracker's noun) may be one
 * string or one per language, `{ en: Acme Workspace, ar: … }` (i18n.mts reads both). The settings
 * form shows one input per language the dashboard speaks, English first and required, and writes
 * back one string when only English is filled, else the map on the key's own line.
 */
import { load as loadYaml } from 'js-yaml';
import { UI_LANGUAGES, DEFAULT_LANGUAGE, isPerLanguage } from './i18n.mts';

export interface LanguageInput { code: string; english: string; native: string; dir: string; value: string }

/** A row's value as a { code: text } map, or null when it is neither a plain text nor one per language. */
export function languageValues(value: string): Record<string, string> | null {
  const v = String(value ?? '').trim();
  if (!/^\{.*\}$/.test(v)) {
    if (/^\[/.test(v)) return null;
    let s: unknown = v;
    try { s = v === '' ? '' : loadYaml(v); } catch (_) { /* written as it is */ }
    return { [DEFAULT_LANGUAGE]: typeof s === 'string' ? s : v };
  }
  let m: unknown;
  try { m = loadYaml(v); } catch (_) { return null; }
  if (!isPerLanguage(m)) return null;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(m as Record<string, unknown>)) out[k] = String(x ?? '');
  return out;
}

/** The inputs of a row: one per language, or null when the row is not a text in each language. */
export function perLanguageRow(row: { value: string; list?: boolean; secret?: boolean }, marked: boolean, offered: readonly { code: string }[] = UI_LANGUAGES): LanguageInput[] | null {
  if (row.list || row.secret) return null;
  const v = String(row.value ?? '').trim();
  // Marked in the labels, or already written per language.
  if (!marked && !/^\{.*\}$/.test(v)) return null;
  const values = languageValues(v);
  if (!values) return null;
  // The languages the Workspace writes its names in (settings.yml `languages:`), and any a value already has.
  const own = offered.some((l) => l.code === DEFAULT_LANGUAGE) ? offered : [{ code: DEFAULT_LANGUAGE }, ...offered];
  const codes = [...own.map((l) => l.code), ...Object.keys(values).filter((c) => !own.some((l) => l.code === c))];
  return codes.map((code) => {
    const l = UI_LANGUAGES.find((x) => x.code === code);
    return { code, english: l ? l.name : code, native: l ? l.native : code, dir: l ? l.dir : 'auto', value: values[code] ?? '' };
  });
}

const CODE_RE = /^[a-z]{2,3}$/;

/** What the inputs of a row write: { raw: false, value } for one string, { raw: true, value } for a map as YAML. */
export function perLanguageValue(form: Record<string, unknown>, line: number, english: string): { raw: boolean; value: string } {
  const one = (x: unknown) => String((Array.isArray(x) ? x[x.length - 1] : x) ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const others: [string, string][] = [];
  const prefix = `lang_${line}_`;
  for (const [k, x] of Object.entries(form)) {
    if (!k.startsWith(prefix)) continue;
    const code = k.slice(prefix.length);
    const text = one(x);
    if (CODE_RE.test(code) && code !== DEFAULT_LANGUAGE && text) others.push([code, text]);
  }
  const en = one(english);
  if (!others.length) return { raw: false, value: en };
  others.sort(([a], [b]) => a.localeCompare(b));
  const pairs = [[DEFAULT_LANGUAGE, en], ...others].map(([c, t]) => `${c}: ${JSON.stringify(t)}`);
  return { raw: true, value: `{ ${pairs.join(', ')} }` };
}
