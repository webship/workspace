/**
 * Every string a person reads in the dashboard, found in its sources: the English catalog.
 *
 * The pages are template literals of HTML, in server.js and its modules and in the browser scripts.
 * This reads them the way a person reads the page: the text between the tags, and the attributes a
 * person reads (title, aria-label, placeholder, alt, the confirm dialog's words). It also takes the
 * plain strings handed to what a person reads: `t('…')`, `wsT('…')`, a `label:`/`title:`/`info:` …
 * property, `.textContent = '…'`, `setAttribute('title', '…')`.
 *
 * Two kinds come out:
 *   - **static**: a whole text with no value in it. It goes into i18n/en.json, the list a translator
 *     works from; the page swaps it for its translation as it is sent (i18n.mts localizeHtml).
 *   - **composed**: words and a value in one text node (`${count} projects`). No catalog entry can
 *     match it whole, so it must be written with t('{count} projects', { count }). The ones that are
 *     still written the old way are listed in i18n/composed-baseline.json; the unit test fails on a
 *     new one, so nothing new slips in.
 *
 * Usage (from core/workspace-app):
 *   node i18n-extract.mts            write i18n/en.json from the sources
 *   node i18n-extract.mts --check    exit 1 when en.json is not what the sources say
 *   node i18n-extract.mts --report [lang]   what a language still needs, and its share covered
 *   node i18n-extract.mts --baseline  rewrite i18n/composed-baseline.json (only to shrink it)
 *   node i18n-extract.mts --dir <plugin folder> [--out <file>]   a plugin's own English catalog
 */

import fs from 'node:fs';
import path from 'node:path';

const APP = import.meta.dirname;

/** A string literal or template literal in a source, its `${…}` as \u0001, and the tokens before it. */
export interface StrToken { value: string; line: number; before: string[]; template: boolean }

const MARKUP_EXPR = /Html\b|Html\(|icon|_MARK|\.join\(|<[a-z]|`|svg|Menu|Button|button|Chip|chip|badge|Badge|label\(|Label\(|block|Block|card|Card|row|Row|tab|Tab|link|Link|section|Section|Field|field/;
const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);

/**
 * The string tokens of a JavaScript or TypeScript source. A lexer, not a parser: comments, strings,
 * template literals (with code in their `${}`, nested), regular expressions, and the rest as words and
 * punctuation — enough to know what is text and what precedes it.
 */
export function lexStrings(src: string): StrToken[] {
  const out: StrToken[] = [];
  const recent: string[] = [];   // the last significant tokens, strings as "str:<value>"
  const push = (tok: string) => { recent.push(tok); if (recent.length > 6) recent.shift(); };
  let line = 1;
  let i = 0;
  const n = src.length;

  const readQuoted = (q: string): string => {
    let v = '';
    i++;
    while (i < n && src[i] !== q) {
      if (src[i] === '\\') { v += unescapeAt(src, i); i += escapeLength(src, i); continue; }
      if (src[i] === '\n') { line++; break; }
      v += src[i++];
    }
    i++;
    return v;
  };

  // A template literal from its opening backtick; code inside ${} is lexed in place (its own strings are tokens too).
  const readTemplate = (): string => {
    let v = '';
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { v += unescapeAt(src, i); i += escapeLength(src, i); continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        const from = i;
        lexCode(1);
        // A value (`${count}`) is part of the text; markup (`${iconHtml(…)}`, `${AI_MARK}`, a list joined)
        // is an element between texts, as the page has it.
        v += MARKUP_EXPR.test(src.slice(from, i - 1)) ? '\u0002' : '\u0001';
        continue;
      }
      if (src[i] === '\n') line++;
      v += src[i++];
    }
    i++;
    return v;
  };

  // Code until the brace depth falls to 0 (inside a ${}), or to the end.
  const lexCode = (depth: number): void => {
    while (i < n) {
      const c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        const stop = end < 0 ? n : end + 2;
        for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
        i = stop;
        continue;
      }
      if (c === '"' || c === "'") {
        const start = line;
        const before = recent.slice();
        const v = readQuoted(c);
        out.push({ value: v, line: start, before, template: false });
        push(`str:${v}`);
        continue;
      }
      if (c === '`') {
        const start = line;
        const before = recent.slice();
        const v = readTemplate();
        out.push({ value: v, line: start, before, template: true });
        push(`str:${v}`);
        continue;
      }
      if (c === '/') {
        const prev = recent[recent.length - 1];
        const regex = prev === undefined || (!prev.startsWith('str:') && (/^[(,=:[!&|?{};+\-*%<>~^]$|^=>$/.test(prev) || KEYWORDS_BEFORE_REGEX.has(prev)));
        if (regex) {
          i++;
          let cls = false;
          while (i < n) {
            const d = src[i];
            if (d === '\\') { i += 2; continue; }
            if (d === '\n') break;
            if (d === '[') cls = true;
            else if (d === ']') cls = false;
            else if (d === '/' && !cls) { i++; break; }
            i++;
          }
          while (i < n && /[a-z]/i.test(src[i])) i++;
          push('regex');
          continue;
        }
      }
      if (c === '{') { depth++; push('{'); i++; continue; }
      if (c === '}') {
        depth--;
        i++;
        if (depth === 0) return;
        push('}');
        continue;
      }
      if (c === '=' && src[i + 1] === '>') { push('=>'); i += 2; continue; }
      const word = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 80));
      if (word) { push(word[0]); i += word[0].length; continue; }
      const num = /^\d[\w.]*/.exec(src.slice(i, i + 40));
      if (num) { push('num'); i += num[0].length; continue; }
      push(c);
      i++;
    }
  };
  lexCode(Infinity);
  return out;
}

function escapeLength(s: string, i: number): number {
  const c = s[i + 1];
  if (c === 'u' && s[i + 2] === '{') return s.indexOf('}', i) - i + 1;
  if (c === 'u') return 6;
  if (c === 'x') return 4;
  return 2;
}
function unescapeAt(s: string, i: number): string {
  const c = s[i + 1];
  const map: Record<string, string> = { n: '\n', t: '\t', r: '', '\n': '', b: '', f: '', v: '', 0: '' };
  if (c in map) return map[c];
  if (c === 'u') {
    const hex = s[i + 2] === '{' ? s.slice(i + 3, s.indexOf('}', i)) : s.slice(i + 2, i + 6);
    const cp = parseInt(hex, 16);
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
  }
  if (c === 'x') { const cp = parseInt(s.slice(i + 2, i + 4), 16); return Number.isFinite(cp) ? String.fromCharCode(cp) : ''; }
  return c ?? '';
}

// ---------------------------------------------------------------------------------------------------

const DECODE: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ', '&middot;': '·', '&mdash;': '—', '&hellip;': '…', '&times;': '×', '&rarr;': '→', '&larr;': '←' };
const decode = (s: string): string => s.replace(/&[a-z#0-9]+;/gi, (m) => DECODE[m.toLowerCase()] ?? m);
const RAW = new Set(['script', 'style', 'code', 'pre', 'kbd', 'samp', 'textarea', 'svg', 'math', 'template']);
const READ_ATTRS = /\s(title|aria-label|placeholder|alt|data-confirm|data-confirm-title|data-label)=("([^"]*)"|'([^']*)')/g;
// The keys whose plain string value a person reads.
const LABEL_KEYS = new Set(['label', 'title', 'info', 'description', 'placeholder', 'summary', 'about', 'button', 'heading', 'hint', 'note', 'confirm', 'empty', 'caption', 'tooltip', 'ariaLabel', 'subtitle', 'help', 'question', 'message', 'what', 'why', 'noun', 'plural', 'nounPlural']);

/** Is this text words a person reads, rather than code, a path or a number? */
export function isWords(text: string): boolean {
  const t = text.replace(/[\u0001\u0002]/g, '').replace(/\{[a-zA-Z0-9_]+\}/g, 'X').trim();
  if (!/[A-Za-z]{2,}/.test(t)) return false;
  if (/^[\w$.\/:@~#-]+$/.test(t) && /[-_./:@~#$]/.test(t)) return false;   // a file, a path, an id, a URL
  if (/^(?:https?:|mailto:|\/|\.\/|~\/|usage:)/.test(t)) return false;
  if (/^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/.test(t)) return false;           // camelCase: code
  if (/^[\[{(].*[\]})]$/.test(t) && !/\s/.test(t)) return false;
  if (/^(?:true|false|null|undefined|none|auto|ltr|rtl|utf-8|GET|POST)$/i.test(t)) return false;
  if (/[{};]\s*$/.test(t) && /[:;{]/.test(t) && !/[.?!]$/.test(t)) return false;       // CSS or code
  if (/^[a-z-]+:\s*[^ ]+;?$/.test(t)) return false;                         // one CSS declaration
  if (/\bfunction\b|=>|\(\)\s*\{|document\.|window\./.test(t)) return false;
  return true;
}

/** Text normalised the way the page localizer matches it: decoded, spaces collapsed, trimmed. */
export const norm = (s: string): string => decode(s).replace(/\s+/g, ' ').trim();

export interface Found { text: string; file: string; line: number; composed: boolean }

/** The texts of an HTML fragment (one string token). */
export function htmlTexts(value: string): { text: string; composed: boolean }[] {
  const out: { text: string; composed: boolean }[] = [];
  let v = value.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
  const firstLt = v.indexOf('<');
  const firstGt = v.indexOf('>');
  // A fragment that starts inside a tag (`" class="x">Text</a>`): its text starts after that tag.
  if (firstGt >= 0 && (firstLt < 0 || firstGt < firstLt)) {
    const head = v.slice(0, firstGt);
    if (/^[^<]*=\s*["']?[^<]*$/.test(head) || /^\s*["']?\s*\/?$/.test(head) || /\u0001/.test(head)) {
      collectAttrs(` ${head}`, out);
      v = v.slice(firstGt + 1);
    }
  }
  const raw: string[] = [];
  let i = 0;
  while (i < v.length) {
    const lt = v.indexOf('<', i);
    const text = v.slice(i, lt < 0 ? v.length : lt);
    if (!raw.length) addText(text, out);
    if (lt < 0) break;
    const gt = tagEnd(v, lt + 1);
    if (gt < 0) { collectAttrs(v.slice(lt), out); break; }
    const tag = v.slice(lt, gt + 1);
    const m = /^<(\/?)([a-zA-Z][\w-]*)/.exec(tag);
    if (m) {
      const name = m[2].toLowerCase();
      if (m[1]) { if (raw.length && raw[raw.length - 1] === name) raw.pop(); }
      else {
        if (!raw.length && !/\stranslate=["']?no/.test(tag)) collectAttrs(tag, out);
        if ((RAW.has(name) || /\stranslate=["']?no/.test(tag)) && !tag.endsWith('/>')) raw.push(name);
      }
    }
    i = gt + 1;
  }
  return out;
}

function addText(whole: string, out: { text: string; composed: boolean }[]): void {
  for (const text of whole.split('\u0002')) addOne(text, out);
}
function addOne(text: string, out: { text: string; composed: boolean }[]): void {
  // A value in the text makes it composed: `${n} projects` is never a whole catalog entry on the page.
  const parts = text.split('\u0001');
  const words = parts.map(norm).filter((p) => p && isWords(p));
  if (!words.length) return;
  const inner = norm(text);
  if (!inner.includes('\u0001')) { if (isWords(inner)) out.push({ text: inner, composed: false }); return; }
  out.push({ text: inner.replace(/\u0001/g, '{…}'), composed: true });
}

function collectAttrs(tag: string, out: { text: string; composed: boolean }[]): void {
  for (const m of tag.replace(/\u0002/g, '\u0001').matchAll(READ_ATTRS)) {
    const v = m[3] !== undefined ? m[3] : (m[4] ?? '');
    if (!v.includes('\u0001')) { const t = norm(v); if (isWords(t)) out.push({ text: t, composed: false }); continue; }
    const stripped = norm(v.replace(/^[\s\u0001]+|[\s\u0001]+$/g, ''));
    if (!stripped.includes('\u0001')) { if (isWords(stripped)) out.push({ text: stripped, composed: false }); continue; }
    if (v.split('\u0001').some((p) => isWords(norm(p)))) out.push({ text: stripped.replace(/\u0001/g, '{…}'), composed: true });
  }
}

function tagEnd(s: string, from: number): number {
  let q = '';
  for (let k = from; k < s.length; k++) {
    const c = s[k];
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '>') return k;
  }
  return -1;
}

const looksLikeHtml = (v: string): boolean => /<\/?[a-zA-Z][\w-]*[\s>/\u0001\u0002]|<!--/.test(v) || /^[^<]*["']\s*>[^<]*</.test(v);

/** The texts of one source file. */
export function textsOf(src: string, file: string): Found[] {
  const out: Found[] = [];
  for (const tok of lexStrings(src)) {
    const b = tok.before;
    const last = b[b.length - 1];
    const prev2 = b[b.length - 2];
    if (looksLikeHtml(tok.value)) {
      for (const f of htmlTexts(tok.value)) out.push({ ...f, file, line: tok.line });
      continue;
    }
    // A plain string handed to what a person reads.
    const call = (name: string) => last === '(' && prev2 === name;
    const handed = call('t') || call('wsT') || (last === ':' && LABEL_KEYS.has(String(prev2)))
      || (last === '=' && /^(textContent|title|placeholder|ariaLabel|innerText|alt)$/.test(String(prev2)))
      || (last === ',' && /^str:(title|aria-label|placeholder|alt)$/.test(String(prev2)) && b[b.length - 3] === '(');
    if (!handed) continue;
    tok.value = tok.value.replace(/\u0002/g, '\u0001');
    if (tok.value.includes('\u0001')) {
      const parts = tok.value.split('\u0001').map(norm);
      if (parts.some((p) => isWords(p))) out.push({ text: norm(tok.value).replace(/\u0001/g, '{…}'), composed: !(call('t') || call('wsT')), file, line: tok.line });
      continue;
    }
    const t = norm(tok.value);
    if (isWords(t)) out.push({ text: t, composed: false, file, line: tok.line });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', 'tests', 'public', 'plugins', 'logs', 'docs', 'i18n', '.ddev', '.memory', 'scripts']);
/** The sources of the core dashboard: its modules and its browser scripts, not its tests or the vendored libraries. */
export function coreSources(root = APP): string[] {
  const files: string[] = [];
  const walk = (dir: string, top: boolean) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!(top && SKIP_DIRS.has(e.name)) && e.name !== 'node_modules') walk(full, false); continue; }
      if (!/\.(m?[jt]s)$/.test(e.name) || /\.d\.ts$|\.test\./.test(e.name)) continue;
      if (top && /^(i18n-extract|playwright\.config|cucumber)\./.test(e.name)) continue;
      files.push(full);
    }
  };
  walk(root, true);
  return files.sort();
}

/** Every text of a set of sources: the static ones (sorted, once each) and the composed ones with where they are. */
export function extract(files: string[], root = APP): { strings: string[]; composed: Found[] } {
  const set = new Set<string>();
  const composed: Found[] = [];
  for (const f of files) {
    const rel = path.relative(root, f);
    for (const x of textsOf(fs.readFileSync(f, 'utf8'), rel)) {
      if (x.composed) composed.push(x);
      else set.add(x.text);
    }
  }
  return { strings: [...set].sort((a, b) => a.localeCompare(b, 'en')), composed };
}

/** The composed texts as the baseline keeps them: file → texts, sorted. */
export function composedKey(found: Found[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of found) (out[f.file] ||= []).push(f.text);
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])].sort();
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** What a language's catalog lacks of the English one, and the share it covers. */
export function report(en: string[], catalog: Record<string, string>): { missing: string[]; covered: number; total: number; share: number } {
  const missing = en.filter((s) => !Object.hasOwn(catalog, s));
  const covered = en.length - missing.length;
  return { missing, covered, total: en.length, share: en.length ? covered / en.length : 1 };
}

const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => { const k = argv.indexOf(name); return k >= 0 ? argv[k + 1] : undefined; };
  const dir = opt('--dir');
  const root = dir ? path.resolve(dir) : APP;
  const files = dir ? (() => { const fl: string[] = []; const w = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.') || e.name === 'tests') continue; const f = path.join(d, e.name); if (e.isDirectory()) w(f); else if (/\.(m?[jt]s)$/.test(e.name) && !/\.d\.ts$|\.test\./.test(e.name)) fl.push(f); } }; w(root); return fl.sort(); })() : coreSources();
  const { strings, composed } = extract(files, root);
  const enFile = opt('--out') || path.join(dir ? path.join(root, 'i18n') : path.join(APP, 'i18n'), 'en.json');
  const body = `${JSON.stringify(strings, null, 2)}\n`;
  if (argv.includes('--check')) {
    const now = fs.existsSync(enFile) ? fs.readFileSync(enFile, 'utf8') : '';
    if (now !== body) {
      const had = new Set(readJson(enFile) || []);
      const added = strings.filter((s) => !had.has(s));
      console.error(`${path.relative(process.cwd(), enFile)} is not what the sources say: run node i18n-extract.mts.${added.length ? `\nNew strings:\n  ${added.slice(0, 40).join('\n  ')}` : ''}`);
      process.exit(1);
    }
    console.log(`${strings.length} strings, en.json up to date.`);
  } else if (argv.includes('--report')) {
    const k = argv.indexOf('--report');
    const langs = argv[k + 1] && !argv[k + 1].startsWith('--') ? [argv[k + 1]] : fs.readdirSync(path.dirname(enFile)).filter((f) => /^[a-z]{2,3}\.json$/.test(f) && f !== 'en.json').map((f) => f.slice(0, -5));
    const en = readJson(enFile) || strings;
    for (const lang of langs) {
      const r = report(en, readJson(path.join(path.dirname(enFile), `${lang}.json`)) || {});
      console.log(`${lang}: ${r.covered} of ${r.total} strings (${(r.share * 100).toFixed(1)} %), ${r.missing.length} missing`);
      if (argv.includes('--missing')) for (const s of r.missing) console.log(`  ${s}`);
    }
    console.log(`composed strings still to move to t(): ${composed.length}`);
  } else if (argv.includes('--baseline')) {
    const bf = path.join(path.dirname(enFile), 'composed-baseline.json');
    fs.writeFileSync(bf, `${JSON.stringify(composedKey(composed), null, 2)}\n`);
    console.log(`${composed.length} composed strings in ${path.relative(process.cwd(), bf)}`);
  } else {
    fs.mkdirSync(path.dirname(enFile), { recursive: true });
    fs.writeFileSync(enFile, body);
    console.log(`${strings.length} strings in ${path.relative(process.cwd(), enFile)}; ${composed.length} composed (to move to t()).`);
  }
}
