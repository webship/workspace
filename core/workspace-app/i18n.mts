/**
 * The dashboard's languages: which one a page is drawn in, and the words for it.
 *
 * English is the source. A string is looked up by its English text, so every string that has no
 * translation yet still reads, in English, rather than as a key nobody can read. One catalog per
 * other language, `i18n/<lang>.json`: `{ "English text": "translation" }`. A `{name}` in the text is
 * filled after the lookup, so the catalog holds one entry for every value of it.
 *
 * Which language: settings.yml `language:` (the one the AI Assistant answers in, `ar-JO` → `ar`), and
 * a person may choose another for their own browser (the `ws-lang` cookie, set from the toolbar). Each
 * request is answered inside its own language (withLanguage, around the server's handler), so `t()`
 * knows it without being handed it.
 *
 * Two ways a page is translated:
 *   - `t()` where the code builds a string with a value in it ("Ask the {name}");
 *   - `localizeHtml()` over a whole HTML answer: a text node, or a title / aria-label / placeholder /
 *     alt attribute, whose whole text is a catalog entry is swapped. That is how the strings of the
 *     8,000 lines of pages and every plugin's fragments are reached without a call at each one. Text in
 *     <code>, <pre>, <kbd>, <script>, <style>, <textarea> and under translate="no" is never touched:
 *     command output, paths and names stay as they are.
 *
 * Plugins add their own strings (api.addTranslations). The core's entry wins over a plugin's for the
 * same text, so a plugin cannot change what a core control says.
 */

import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { esc } from './html.mts';

/** A language the dashboard can be drawn in. */
export interface UiLanguage { code: string; name: string; native: string; dir: 'ltr' | 'rtl' }

/** The languages there is a catalog for, English first: it is the source and the fallback. */
export const UI_LANGUAGES: readonly UiLanguage[] = Object.freeze([
  { code: 'en', name: 'English', native: 'English', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', native: 'العربية', dir: 'rtl' },
]);
export const DEFAULT_LANGUAGE = 'en';
/** The cookie a person's own choice is kept in, on the hub domain like the theme's. */
export const LANG_COOKIE = 'ws-lang';

const CATALOG_DIR = path.join(import.meta.dirname, 'i18n');
const LANG_RE = /^[a-z]{2,3}$/;

type Catalog = Record<string, string>;
const core: Record<string, Catalog> = {};
const plugins: Record<string, Catalog> = {};
let loaded = false;

/** The core's catalogs, read once from i18n/<lang>.json. A file that does not parse is an empty catalog. */
function loadCore(): void {
  if (loaded) return;
  loaded = true;
  for (const l of UI_LANGUAGES) {
    if (l.code === DEFAULT_LANGUAGE) continue;
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, `${l.code}.json`), 'utf8'));
      core[l.code] = cleanCatalog(raw);
    } catch (_) {
      core[l.code] = {};
    }
  }
}

/** Only string → non-empty string entries; anything else in a catalog is dropped. */
function cleanCatalog(raw: unknown): Catalog {
  const out: Catalog = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k.startsWith('//')) continue;   // a comment entry
    if (typeof v === 'string' && v.trim() && k.trim()) out[k] = v;
  }
  return out;
}

/** Is there a catalog for this code? */
export const isUiLanguage = (code: unknown): boolean => UI_LANGUAGES.some((l) => l.code === code);

/** The language the dashboard is drawn in for a settings.yml `language:` value: its first subtag, when there is a catalog for it. */
export function uiLanguageOf(settingsLanguage: unknown): string {
  const primary = String(settingsLanguage || '').trim().toLowerCase().split(/[-_]/)[0];
  return isUiLanguage(primary) ? primary : DEFAULT_LANGUAGE;
}

/**
 * The languages a person may choose from the toolbar: settings.yml `languages:` (#1122), the codes a workspace
 * offers, else every one there is a catalog for. The Workspace's own language is always among them.
 */
export function offeredLanguages(enabled: unknown, settingsLanguage: unknown = ''): readonly UiLanguage[] {
  const codes = (Array.isArray(enabled) ? enabled : []).map((c) => String(c).trim().toLowerCase());
  if (!codes.length) return UI_LANGUAGES;
  const own = uiLanguageOf(settingsLanguage);
  return UI_LANGUAGES.filter((l) => codes.includes(l.code) || l.code === own);
}

/** The language of one request: the person's own choice (the cookie) when it is one there is a catalog for and the Workspace offers, else the Workspace's. */
export function languageFor(cookieHeader: unknown, settingsLanguage: unknown, enabled: unknown = null): string {
  const own = readCookie(cookieHeader, LANG_COOKIE);
  return isUiLanguage(own) && offeredLanguages(enabled, settingsLanguage).some((l) => l.code === own) ? own : uiLanguageOf(settingsLanguage);
}

/** The person's own choice, '' when they follow the Workspace. */
export function ownChoice(cookieHeader: unknown): string {
  const own = readCookie(cookieHeader, LANG_COOKIE);
  return isUiLanguage(own) ? own : '';
}

function readCookie(header: unknown, name: string): string {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { return ''; }
  }
  return '';
}

/** 'ltr' or 'rtl'. */
export const dirOf = (code: string): 'ltr' | 'rtl' => (UI_LANGUAGES.find((l) => l.code === code) || UI_LANGUAGES[0]).dir;
export const nativeName = (code: string): string => (UI_LANGUAGES.find((l) => l.code === code) || UI_LANGUAGES[0]).native;
export const englishName = (code: string): string => (UI_LANGUAGES.find((l) => l.code === code) || UI_LANGUAGES[0]).name;

const current = new AsyncLocalStorage<{ lang: string; own: string }>();
/**
 * Run fn in a language: t() and localizeHtml() inside it draw in that one. `own` is the person's own
 * choice ('' when they follow the Workspace), for the toolbar's menu to tick.
 */
export const withLanguage = <T,>(code: string, fn: () => T, own = ''): T => current.run({
  lang: isUiLanguage(code) ? code : DEFAULT_LANGUAGE,
  own: isUiLanguage(own) ? own : '',
}, fn);
/** The language of the request being answered; English outside one (the command line, a test). */
export const currentLanguage = (): string => current.getStore()?.lang || DEFAULT_LANGUAGE;
/** The person's own choice in the request being answered, '' when they follow the Workspace. */
export const currentOwnChoice = (): string => current.getStore()?.own || '';

/**
 * A plugin's strings for one language. Called from api.addTranslations; the plugin's name is kept only
 * so a reload can replace its strings rather than pile them up.
 */
const byPlugin: Record<string, Record<string, Catalog>> = {};
export function addTranslations(plugin: string, lang: string, strings: unknown): void {
  const code = String(lang || '').toLowerCase();
  if (!LANG_RE.test(code)) throw new Error(`${plugin}: '${lang}' is not a language code (two or three lowercase letters)`);
  if (code === DEFAULT_LANGUAGE) return;   // English is the source: there is nothing to translate to
  const own = (byPlugin[plugin] ||= {});
  own[code] = { ...(own[code] || {}), ...cleanCatalog(strings) };
  rebuildPlugins();
}
/** Forget a plugin's strings (it was turned off). */
export function dropTranslations(plugin: string): void {
  delete byPlugin[plugin];
  rebuildPlugins();
}
// Names a person wrote per language in a settings file: they win over every catalog, the core's too.
const fromSettings: Record<string, Catalog> = {};
function rebuildPlugins(): void {
  for (const k of Object.keys(plugins)) delete plugins[k];
  for (const k of Object.keys(fromSettings)) delete fromSettings[k];
  for (const [owner, langs] of Object.entries(byPlugin)) {
    const into = owner.startsWith('settings:') ? fromSettings : plugins;
    for (const [code, cat] of Object.entries(langs)) into[code] = { ...(into[code] || {}), ...cat };
  }
}

/** The translation of one English text in a language, or undefined. The core's wins over a plugin's. */
function lookup(text: string, code: string): string | undefined {
  if (code === DEFAULT_LANGUAGE) return undefined;
  loadCore();
  const own = fromSettings[code];
  if (own && Object.hasOwn(own, text)) return own[text];
  const c = core[code];
  if (c && Object.hasOwn(c, text)) return c[text];
  const p = plugins[code];
  if (p && Object.hasOwn(p, text)) return p[text];
  return undefined;
}

/** Fill `{name}` from vars; a name with no value stays as it is written. */
const fill = (text: string, vars?: Record<string, unknown>): string => (vars
  ? text.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m))
  : text);

/**
 * The text in the current language (or `lang`), its `{name}`s filled. Plain text: escape it for HTML
 * where it goes into a page, like any other string.
 */
export function t(text: string, vars?: Record<string, unknown>, lang?: string): string {
  const s = String(text);
  return fill(lookup(s, lang || currentLanguage()) ?? s, vars);
}

/** Every string of a language (core and plugins), for the browser scripts' wsT(). Empty for English. */
export function catalogFor(code: string): Catalog {
  if (code === DEFAULT_LANGUAGE || !isUiLanguage(code)) return {};
  loadCore();
  return { ...(plugins[code] || {}), ...(core[code] || {}), ...(fromSettings[code] || {}) };
}

// ---------------------------------------------------------------------------------------------------
// A whole HTML answer.

const DECODE: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' };
const decode = (s: string): string => s.replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/g, (m) => DECODE[m] ?? m);
// Elements whose text is code, data or a script: never translated.
const RAW = new Set(['script', 'style', 'code', 'pre', 'kbd', 'samp', 'textarea', 'svg', 'math', 'template']);
const ATTRS = /(\s(?:title|aria-label|placeholder|alt|data-confirm|data-confirm-title|data-label)=)("([^"]*)"|'([^']*)')/g;

/** One text, translated when the whole of it (spaces aside) is a catalog entry; else as it was. */
function swap(raw: string, code: string, attr: boolean): string {
  const text = decode(raw);
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 400 || !/[A-Za-z]/.test(trimmed)) return raw;
  const tr = lookup(trimmed.replace(/\s+/g, ' '), code);
  if (tr === undefined) return raw;
  const lead = text.slice(0, text.indexOf(trimmed));
  const tail = text.slice(text.indexOf(trimmed) + trimmed.length);
  return attr ? esc(tr) : `${lead}${esc(tr)}${tail}`;
}

/**
 * Translate an HTML answer for a language: text nodes and the attributes a person reads (title,
 * aria-label, placeholder, alt, the confirm dialog's words) whose whole text is in the catalog. A
 * scanner over tags, not a parser: it keeps a stack of the RAW elements it is inside and of the
 * elements marked translate="no", and leaves everything in them alone.
 */
export function localizeHtml(html: string, code: string = currentLanguage()): string {
  if (code === DEFAULT_LANGUAGE || !isUiLanguage(code) || !html) return html;
  loadCore();
  let out = '';
  let i = 0;
  // Each open element: its name, and whether text inside it is left alone.
  const stack: { name: string; frozen: boolean }[] = [];
  const frozen = () => stack.length > 0 && stack[stack.length - 1].frozen;
  const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const textEnd = lt < 0 ? html.length : lt;
    if (textEnd > i) {
      const text = html.slice(i, textEnd);
      out += frozen() ? text : swap(text, code, false);
    }
    if (lt < 0) break;
    // A comment or a doctype: as it is.
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      const stop = end < 0 ? html.length : end + 3;
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }
    const gt = findTagEnd(html, lt + 1);
    if (gt < 0) { out += html.slice(lt); break; }
    let tag = html.slice(lt, gt + 1);
    const m = tag.match(/^<\/?([a-zA-Z][a-zA-Z0-9-]*)/);
    const name = m ? m[1].toLowerCase() : '';
    if (!m || tag.startsWith('<!')) { out += tag; i = gt + 1; continue; }
    if (tag.startsWith('</')) {
      // Close up to the matching element (an unclosed <li> or <p> above it closes with it).
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
      out += tag;
      i = gt + 1;
      continue;
    }
    const isRaw = RAW.has(name);
    const noTranslate = /\stranslate=["']?no\b/i.test(tag);
    const inFrozen = frozen();
    if (!inFrozen && !isRaw && !noTranslate) tag = tag.replace(ATTRS, (all, pre: string, _q: string, dq?: string, sq?: string) => {
      const v = dq !== undefined ? dq : (sq ?? '');
      const tr = swap(v, code, true);
      return tr === v ? all : `${pre}"${tr}"`;
    });
    out += tag;
    i = gt + 1;
    const selfClosing = tag.endsWith('/>') || VOID.test(name);
    if (selfClosing) continue;
    if (name === 'script' || name === 'style' || name === 'textarea') {
      // Their content is not HTML: copy it to the closing tag untouched.
      const close = html.toLowerCase().indexOf(`</${name}`, i);
      const stop = close < 0 ? html.length : close;
      out += html.slice(i, stop);
      i = stop;
      continue;
    }
    stack.push({ name, frozen: inFrozen || isRaw || noTranslate });
  }
  return out;
}

/** The '>' that ends a tag opened before `from`, skipping quoted attribute values. */
function findTagEnd(html: string, from: number): number {
  let q = '';
  for (let k = from; k < html.length; k++) {
    const c = html[k];
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '>') return k;
  }
  return -1;
}

/**
 * Translate every HTML answer of one response: wraps res.writeHead/res.end so a body handed to end()
 * in one piece, under a text/html content type, is localized. A streamed answer (res.write) is left as
 * it is — that is command output, which stays as it was.
 */
export function localizeResponse(res: { writeHead: (...a: any[]) => any; end: (...a: any[]) => any; write: (...a: any[]) => any; getHeader: (n: string) => unknown; setHeader?: (n: string, v: unknown) => any }, code: string): void {
  if (code === DEFAULT_LANGUAGE || !isUiLanguage(code)) return;
  let html = false;
  let streamed = false;
  const isHtml = (v: unknown) => /text\/html/i.test(String(v || ''));
  const writeHead = res.writeHead.bind(res);
  res.writeHead = (...a: any[]) => {
    for (const x of a) if (x && typeof x === 'object' && !Array.isArray(x)) for (const [k, v] of Object.entries(x)) {
      if (k.toLowerCase() === 'content-type' && isHtml(v)) html = true;
      // A length stated up front is a file served as it is: a different body would break it.
      if (k.toLowerCase() === 'content-length') streamed = true;
    }
    if (a.length >= 3 && Array.isArray(a[2])) for (let k = 0; k + 1 < a[2].length; k += 2) if (String(a[2][k]).toLowerCase() === 'content-type' && isHtml(a[2][k + 1])) html = true;
    return writeHead(...a);
  };
  const write = res.write.bind(res);
  res.write = (...a: any[]) => { streamed = true; return write(...a); };
  const end = res.end.bind(res);
  res.end = (...a: any[]) => {
    const body = a[0];
    if (!streamed && !res.getHeader('content-length') && (html || isHtml(res.getHeader('content-type'))) && (typeof body === 'string' || Buffer.isBuffer(body))) {
      const text = typeof body === 'string' ? body : body.toString('utf8');
      a[0] = localizeHtml(text, code);
    }
    return end(...a);
  };
}

/** `{ en: …, ar: … }`: an object with an `en`, whose keys are all language codes and whose values are strings. */
export function isPerLanguage(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length > 0 && Object.hasOwn(v, 'en') && entries.every(([k, x]) => LANG_RE.test(k) && typeof x === 'string');
}

/**
 * A whole settings file as the code reads it: every per-language value in it (`{ en: …, ar: … }`, `en`
 * required) becomes its English text, and the other languages go into the catalog under `source` —
 * so any text setting (the assistant's name, a workspace's description, the product's name) can be
 * written in several languages and every reader still gets a string. The file itself is never
 * rewritten from this: the Settings editor reads and writes the YAML as it is.
 */
const lastRegistered: Record<string, string> = {};
export function flattenLanguages<T>(tree: T, source: string): T {
  const byLang: Record<string, Catalog> = {};
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    if (isPerLanguage(v)) {
      const map = v as Record<string, string>;
      for (const [lang, text] of Object.entries(map)) if (lang !== 'en') (byLang[lang] ||= {})[map.en] = text;
      return map.en;
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = walk(x);
    return out;
  };
  const flat = walk(tree) as T;
  // Registered only when they changed: a settings file is read on every request.
  const key = JSON.stringify(byLang);
  if (lastRegistered[source] !== key) {
    lastRegistered[source] = key;
    dropTranslations(`settings:${source}`);
    for (const [lang, cat] of Object.entries(byLang)) if (LANG_RE.test(lang)) addTranslations(`settings:${source}`, lang, cat);
  }
  return flat;
}

/** A version of a language's strings for the browser's cache: changes with the catalog files and with what plugins and settings add. */
export function catalogVersion(code: string): string {
  let stamp = 0;
  try { stamp = Math.floor(fs.statSync(path.join(CATALOG_DIR, `${code}.json`)).mtimeMs); } catch (_) { /* none */ }
  const cat = catalogFor(code);
  let h = 0;
  for (const [k, v] of Object.entries(cat)) for (const x of [k, v]) for (let i = 0; i < x.length; i += 5) h = (h * 31 + x.charCodeAt(i)) | 0;
  return `${stamp}-${Object.keys(cat).length}-${(h >>> 0).toString(36)}`;
}
