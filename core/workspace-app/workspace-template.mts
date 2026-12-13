/**
 * Workspace templates (#1122): one YAML file that builds a whole workspace from the core and its plugins.
 *
 * A template is only a bundle of ordinary settings. Every key in it lands in a file that already is a setting of
 * the core or of a plugin, and that a person could have edited by hand or on the Settings screen:
 *
 *   brand            settings.yml brand: (per language), brand-tokens.json tokens and fonts
 *   languages        settings.yml language: and languages:
 *   plugins          plugins.sh --require / --activate / --install, each plugin's own settings file,
 *                    settings.yml plugins.<name>.workspaces
 *   workspaces       settings.yml workspaces: (the folders and their order), each workspace.<key>.settings.yml
 *   ui               navigation.defaults.yml, row-actions.defaults.yml, build-order.defaults.yml: the shipped
 *                    layouts under what a person saves (layout-defaults.mts, row-layout.js)
 *   labels           settings.labels.local.yml, over settings.labels.yml
 *   themes, style    style.yml, theme.<name>.yml
 *   norms            norms.yml
 *   trackers         a tracker plugin's settings file (the same as plugins.settings.<name>)
 *   ai               settings.yml assistant:, ai-items.sh sources and installs
 *   settings         any other key of settings.yml, style.yml, workspace.*, plugin.*, theme.*
 *
 * Applying is plugins.sh --template: it fetches the file, asks this module to check it and to say what would
 * change, runs the plugin steps that are not done yet, asks this module to write the settings, then runs the
 * AI item steps. Every write compares first, so applying the same template again changes nothing. What was
 * applied is recorded in core/config/template.applied.yml. A template never carries a secret: a token, a key or
 * a password is refused, and an export leaves them out.
 *
 * Also a command, for plugins.sh:
 *
 *   node workspace-template.mts check <file>             the errors, one per line; exit 1 when there are any
 *   node workspace-template.mts plan <file>              what would change, for a person to read
 *   node workspace-template.mts steps <file>             the plugin steps still to run: require|activate|install <arg>
 *   node workspace-template.mts apply <file> [source]    write the settings, record the template; prints what changed
 *   node workspace-template.mts ai-steps <file>          the AI item steps still to run, as ai-items.sh arguments
 *   node workspace-template.mts export                   this workspace as a template, YAML on stdout
 *   node workspace-template.mts list                     the templates core/config/templates.yml offers: name, source
 *   node workspace-template.mts resolve <name|source>    a catalog name's source; anything else as it is
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const settingsFile = require('./settings-file');
const { CONFIG_DIR } = require('./workspaces');

type Tree = Record<string, any>;
const isMap = (v: unknown): v is Tree => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const SCHEMA_FILE = path.join(import.meta.dirname, 'workspace-template.schema.json');
export const RECORD_FILE = 'template.applied.yml';
export const LABELS_FILE = 'settings.labels.local.yml';
/** The templates this workspace offers, by name: one YAML file (core/config/templates.yml). */
export const CATALOG_FILE = 'templates.yml';
export const UI_FILES: Record<string, string> = {
  navigation: 'navigation.defaults.yml',
  buttons: 'row-actions.defaults.yml',
  command_order: 'build-order.defaults.yml',
};

/* ------------------------------------------------------------------ *
 * Reading and checking
 * ------------------------------------------------------------------ */

/** The template in a file, or the reason it is not one. */
export function readTemplate(file: string): { doc: Tree | null; text: string; error: string } {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (err: any) { return { doc: null, text, error: `cannot read ${file}: ${err.code || err.message}` }; }
  return parseTemplate(text);
}

/** The template in a text (a paste on the Settings screen), or the reason it is not one. */
export function parseTemplate(text: string): { doc: Tree | null; text: string; error: string } {
  if (Buffer.byteLength(text) > 512 * 1024) return { doc: null, text, error: 'it is larger than 512 KB, which no template needs' };
  let doc: unknown;
  try { doc = yaml.load(text); } catch (err: any) { return { doc: null, text, error: `it is not YAML: ${String(err.message).split('\n')[0]}` }; }
  if (!isMap(doc)) return { doc: null, text, error: 'it is not a map of settings' };
  return { doc, text, error: '' };
}

let _schema: Tree | null = null;
export const schema = (): Tree => (_schema ||= JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')));

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array'
  : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);

/**
 * The part of JSON Schema the template's schema uses: type, const, enum, pattern, minLength, maxLength,
 * required, properties, additionalProperties, propertyNames, items, oneOf and local $ref. No dependency for it:
 * the core installs nothing to read its own settings.
 */
export function validate(value: unknown, node: Tree = schema(), at = '', root: Tree = schema()): string[] {
  if (node.$ref) {
    const target = String(node.$ref).replace(/^#\//, '').split('/').reduce((o: any, k: string) => (o ? o[k] : undefined), root);
    return target ? validate(value, target, at, root) : [`${at || '/'}: unknown $ref ${node.$ref}`];
  }
  const where = at || 'the template';
  const errs: string[] = [];
  if (node.oneOf) {
    const fits = (node.oneOf as Tree[]).map((n) => validate(value, n, at, root));
    const ok = fits.filter((e) => !e.length).length;
    if (ok === 1) return [];
    // The closest branch's own errors say more than "matches none".
    return ok ? [`${where}: matches more than one form`] : fits.sort((a, b) => a.length - b.length)[0];
  }
  if ('const' in node && value !== node.const) return [`${where}: must be ${JSON.stringify(node.const)}`];
  if (node.enum && !(node.enum as unknown[]).includes(value)) return [`${where}: must be one of ${(node.enum as unknown[]).join(', ')}`];
  if (node.type) {
    const types: string[] = Array.isArray(node.type) ? node.type : [node.type];
    const t = typeOf(value);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) return [`${where}: must be ${types.join(' or ')}, not ${t}`];
  }
  if (typeof value === 'string') {
    if (node.pattern && !new RegExp(node.pattern).test(value)) errs.push(`${where}: "${value.slice(0, 60)}" is not in the expected form`);
    if (node.minLength !== undefined && value.length < node.minLength) errs.push(`${where}: is empty`);
    if (node.maxLength !== undefined && value.length > node.maxLength) errs.push(`${where}: longer than ${node.maxLength} characters`);
  }
  if (Array.isArray(value) && node.items) value.forEach((v, i) => errs.push(...validate(v, node.items, `${at}[${i}]`, root)));
  if (isMap(value)) {
    for (const r of node.required || []) if (!(r in value)) errs.push(`${where}: ${r} is required`);
    for (const [k, v] of Object.entries(value)) {
      const sub = at ? `${at}.${k}` : k;
      if (node.propertyNames && node.propertyNames.pattern && !new RegExp(node.propertyNames.pattern).test(k)) {
        errs.push(`${sub}: "${k}" is not a name this takes`);
        continue;
      }
      if (node.properties && k in node.properties) errs.push(...validate(v, node.properties[k], sub, root));
      else if (node.additionalProperties === false) errs.push(`${sub}: not a key of a template here`);
      else if (isMap(node.additionalProperties)) errs.push(...validate(v, node.additionalProperties, sub, root));
    }
  }
  return errs;
}

const PLACEHOLDER = /^(|CHANGE_ME|sk-change-this|change[-_ ]?me)$|CHANGE_ME/i;

/** The secrets a template carries: a key that is a secret (settings-file.js) with a value that is not a placeholder. */
export function secretsIn(value: unknown, at = ''): string[] {
  const out: string[] = [];
  const walk = (v: unknown, p: string) => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${p}[${i}]`)); return; }
    if (!isMap(v)) return;
    for (const [k, x] of Object.entries(v)) {
      const sub = p ? `${p}.${k}` : k;
      // A palette's `tokens:` are colours, not credentials.
      if (/^(brand\.tokens|themes\.(tokens|dark))(\.|$)/.test(sub)) continue;
      if (settingsFile.isSecretKey(k, sub) && (isMap(x) ? Object.values(x).some((y) => !PLACEHOLDER.test(String(y ?? ''))) : !PLACEHOLDER.test(String(x ?? '')))) out.push(sub);
      else walk(x, sub);
    }
  };
  walk(value, at);
  return out;
}

/** Everything wrong with a template, or [] when it can be applied. */
export function check(doc: Tree | null): string[] {
  if (!doc) return ['not a template'];
  const errs = validate(doc);
  for (const s of secretsIn(doc)) errs.push(`${s}: a template carries no secrets; set it on the machine (Settings), not in the template`);
  const keys = (Array.isArray(doc.workspaces) ? doc.workspaces : []).map((w: Tree) => w && w.key);
  const dup = keys.filter((k: string, i: number) => k && keys.indexOf(k) !== i);
  for (const k of new Set(dup)) errs.push(`workspaces: ${k} is listed twice`);
  for (const k of keys) if (['core', 'backups', 'commands', 'node_modules'].includes(k)) errs.push(`workspaces: ${k} is a folder of the core, not a workspace`);
  const sb = isMap(doc.settings) && isMap(doc.settings['settings.yml']) ? doc.settings['settings.yml'] : {};
  for (const k of ['plugins', 'workspaces', 'brand', 'language', 'languages']) {
    if (k in sb) errs.push(`settings.settings.yml.${k}: set it in the template's own ${k === 'language' ? 'languages' : k} section`);
  }
  return errs;
}

/* ------------------------------------------------------------------ *
 * The catalog: the templates offered here, by name
 * ------------------------------------------------------------------ */

export interface CatalogEntry { name: string; label: unknown; description: unknown; source: string }

/** The templates core/config/templates.yml offers, in its order; an entry without a source is left out. */
export function catalog(): CatalogEntry[] {
  let v: unknown;
  try { v = yaml.load(fs.readFileSync(path.join(CONFIG_DIR, CATALOG_FILE), 'utf8')); } catch (_) { return []; }
  const list = isMap(v) && isMap(v.templates) ? v.templates : {};
  return Object.entries(list)
    .filter(([name, e]) => /^[a-z0-9][a-z0-9_-]*$/.test(name) && isMap(e) && typeof e.source === 'string' && e.source.trim())
    .map(([name, e]) => ({ name, label: (e as Tree).label || name, description: (e as Tree).description || '', source: String((e as Tree).source).trim() }));
}

/** Where a template is: a catalog name becomes its source (a relative file from the workspace root); anything else stays. */
export function resolveSource(arg: string): string {
  const e = catalog().find((x) => x.name === arg);
  if (!e) return arg;
  if (/^https:\/\//.test(e.source) || path.isAbsolute(e.source)) return e.source;
  const file = path.resolve(path.dirname(path.dirname(CONFIG_DIR)), e.source);
  return fs.existsSync(file) ? file : e.source;
}

/* ------------------------------------------------------------------ *
 * What the template sets: a list of writes
 * ------------------------------------------------------------------ */

/** One setting: a dotted path in a line-edited settings file. */
interface ValueWrite { kind: 'value'; file: string; path: string[]; value: unknown }
/** A whole file the template owns (a layout's defaults, the local labels) or merges into (brand-tokens.json). */
interface FileWrite { kind: 'file'; file: string; value: Tree; merge: boolean; json?: boolean }
type Write = ValueWrite | FileWrite;

/** The settings file a plugin's settings go to: its manifest's, else plugin.<name>.settings.yml. */
export function pluginSettingsFile(name: string): string {
  try {
    const { pluginByName, settingsFilesOf } = require('./plugin-manifest.mts');
    const own = (settingsFilesOf(pluginByName(name)) as string[]).find((f) => !f.startsWith('workspace.'));
    if (own) return own;
  } catch (_) { /* not here yet: the install writes it under the usual name */ }
  return `plugin.${name}.settings.yml`;
}

/** The leaves of a tree as writes: a per-language text, a list and a scalar are each one value. */
function leaves(file: string, tree: unknown, at: string[] = []): ValueWrite[] {
  if (isMap(tree) && !isPerLanguageText(tree)) {
    // An empty map sets nothing: a template without a brand: section leaves the brand as it is.
    return Object.entries(tree).flatMap(([k, v]) => leaves(file, v, [...at, k]));
  }
  return at.length ? [{ kind: 'value', file, path: at, value: tree }] : [];
}

/** { en: …, ar: … }: a text written per language (i18n.mts reads both forms). */
function isPerLanguageText(v: unknown): boolean {
  return isMap(v) && 'en' in v && Object.entries(v).every(([k, x]) => /^[a-z]{2,3}$/.test(k) && (typeof x === 'string'));
}

const presentationKeys = ['label', 'subtitle', 'noun', 'plural', 'icon', 'kind'];

/** Every write a template asks for, in the order they are applied. */
export function writesOf(doc: Tree): Write[] {
  const w: Write[] = [];
  const brand = isMap(doc.brand) ? clone(doc.brand) : {};
  const { tokens, fonts, ...brandRest } = brand;
  w.push(...leaves('settings.yml', { brand: brandRest }));
  if (isMap(tokens) || isMap(fonts)) w.push({ kind: 'file', file: 'brand-tokens.json', json: true, merge: true, value: { ...(isMap(tokens) ? { tokens } : {}), ...(isMap(fonts) ? { fonts } : {}) } });

  const langs = isMap(doc.languages) ? doc.languages : {};
  if (langs.default) w.push({ kind: 'value', file: 'settings.yml', path: ['language'], value: langs.default });
  if (Array.isArray(langs.enabled)) w.push({ kind: 'value', file: 'settings.yml', path: ['languages'], value: langs.enabled });

  const plugins = isMap(doc.plugins) ? doc.plugins : {};
  const pluginSettings: Tree = { ...(isMap(plugins.settings) ? plugins.settings : {}) };
  for (const [name, s] of Object.entries(isMap(doc.trackers) ? doc.trackers : {})) pluginSettings[name] = { ...(pluginSettings[name] || {}), ...(s as Tree) };
  for (const [name, s] of Object.entries(pluginSettings)) w.push(...leaves(pluginSettingsFile(name), s));
  for (const [name, folders] of Object.entries(isMap(plugins.workspaces) ? plugins.workspaces : {})) {
    w.push({ kind: 'value', file: 'settings.yml', path: ['plugins', name, 'workspaces'], value: (folders as string[]).join(',') });
  }

  if (Array.isArray(doc.workspaces)) {
    w.push({ kind: 'value', file: 'settings.yml', path: ['workspaces'], value: doc.workspaces.map((x: Tree) => x.key) });
    for (const ws of doc.workspaces as Tree[]) {
      const file = `workspace.${ws.key}.settings.yml`;
      const presentation = Object.fromEntries(presentationKeys.filter((k) => ws[k] !== undefined).map((k) => [k, ws[k]]));
      if (Object.keys(presentation).length) w.push(...leaves(file, { presentation }));
      if (isMap(ws.settings)) w.push(...leaves(file, ws.settings));
    }
  }

  for (const [k, file] of Object.entries(UI_FILES)) {
    if (isMap(doc.ui) && isMap(doc.ui[k])) w.push({ kind: 'file', file, merge: false, value: doc.ui[k] });
  }
  if (isMap(doc.labels)) w.push({ kind: 'file', file: LABELS_FILE, merge: true, value: doc.labels });

  const themes = isMap(doc.themes) ? doc.themes : {};
  if (themes.default) w.push({ kind: 'value', file: 'style.yml', path: ['theme'], value: themes.default });
  if (themes.mode) w.push({ kind: 'value', file: 'style.yml', path: ['mode'], value: themes.mode });
  for (const half of ['tokens', 'dark']) {
    for (const [name, tokensOf] of Object.entries(isMap(themes[half]) ? themes[half] : {})) w.push(...leaves(`theme.${name}.yml`, { [half]: tokensOf }));
  }
  if (isMap(doc.style)) w.push(...leaves('style.yml', doc.style));
  if (isMap(doc.norms)) for (const [k, list] of Object.entries(doc.norms)) w.push({ kind: 'value', file: 'norms.yml', path: [k], value: list });

  const assistant = isMap(doc.ai) && isMap(doc.ai.assistant) ? doc.ai.assistant : null;
  if (assistant) w.push(...leaves('settings.yml', { assistant }));
  for (const [file, tree] of Object.entries(isMap(doc.settings) ? doc.settings : {})) w.push(...leaves(file, tree));
  return w;
}

/* ------------------------------------------------------------------ *
 * Comparing with what is there
 * ------------------------------------------------------------------ */

const full = (file: string): string => path.join(CONFIG_DIR, file);
const readTree = (file: string): Tree | null => {
  try {
    const text = fs.readFileSync(full(file), 'utf8');
    const v = file.endsWith('.json') ? JSON.parse(text) : yaml.load(text);
    return isMap(v) ? v : {};
  } catch (_) { return null; }
};
const at = (tree: Tree | null, p: string[]): unknown => p.reduce((o: any, k) => (isMap(o) ? o[k] : undefined), tree);

/** Equal as settings: the same scalars, lists and maps, a number and its text alike ("50" is 50 in a form). */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return false;
    const ka = Object.keys(a); const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) return true;
  return String(a) === String(b) && typeof a !== 'object' && typeof b !== 'object';
}

/** A deep merge: the template's maps into what is there, its lists and scalars replacing. */
function merged(base: unknown, over: unknown): unknown {
  if (!isMap(base) || !isMap(over)) return clone(over);
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = merged(base[k], v);
  return out;
}

export interface Change { file: string; key: string; from: unknown; to: unknown; create: boolean; write: Write }

/** What would change, write by write: only those whose value differs from the file's. */
export function changesOf(doc: Tree): Change[] {
  const out: Change[] = [];
  const trees = new Map<string, Tree | null>();
  const tree = (f: string) => { if (!trees.has(f)) trees.set(f, readTree(f)); return trees.get(f) as Tree | null; };
  for (const w of writesOf(doc)) {
    const now = tree(w.file);
    if (w.kind === 'file') {
      const to = w.merge ? merged(now || {}, w.value) : w.value;
      if (!now || !same(now, to)) out.push({ file: w.file, key: '', from: now, to, create: !now, write: w });
      continue;
    }
    const from = at(now, w.path);
    // A secret key passes check() only with a placeholder: it may fill an empty key, never replace a real value.
    // A theme's tokens are colours, not credentials.
    if (!w.file.startsWith('theme.') && settingsFile.isSecretKey(w.path[w.path.length - 1], w.path.join('.')) && !same(from, '')) continue;
    if (!now || !same(from, w.value)) out.push({ file: w.file, key: w.path.join('.'), from, to: w.value, create: !now, write: w });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Brand files: core/config/brand/, served at /brand/<file>
 * ------------------------------------------------------------------ */

const MAX_ASSET = 2 * 1024 * 1024;

/** The bytes of one asset: a file next to the template, or an https address. An SVG is sanitized (no script). */
function pictureKind(buf: Buffer): string {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x00000100) return 'ico';
  if (/^(\uFEFF)?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(buf.toString('utf8', 0, 4096))) return 'svg';
  return '';
}

async function assetBytes(to: string, from: string, base: string): Promise<Buffer> {
  let buf: Buffer;
  if (/^https:\/\//.test(from)) {
    const r = await fetch(from, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`${from} answered ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
  } else {
    const file = path.resolve(base, from);
    if (!file.startsWith(path.resolve(base) + path.sep)) throw new Error(`${from} is outside the template's folder`);
    buf = fs.readFileSync(file);
  }
  if (buf.length > MAX_ASSET) throw new Error(`${from} is larger than 2 MB`);
  const kind = pictureKind(buf);
  const want = (to.match(/\.([a-z]+)$/i) || ['', ''])[1].toLowerCase().replace('jpeg', 'jpg');
  // Only a picture is copied, and only as what it is: a settings file is never served as /brand/x.png.
  if (!kind || kind !== want) throw new Error(`${from} is not a ${want.toUpperCase()} picture`);
  if (kind === 'svg') {
    const { sanitizeSvg } = await import('./images-svg-sanitize.mts');
    const clean = sanitizeSvg(buf.toString('utf8')).svg;
    if (!clean) throw new Error(`${from} is not an SVG drawing`);
    buf = Buffer.from(clean);
  }
  return buf;
}

export interface AssetChange { to: string; from: string; bytes: Buffer; create: boolean }

/** The brand files that are not here yet, or differ. */
export async function assetChangesOf(doc: Tree, base: string): Promise<{ changes: AssetChange[]; errors: string[] }> {
  const changes: AssetChange[] = [];
  const errors: string[] = [];
  for (const [to, from] of Object.entries(isMap(doc.assets) ? doc.assets : {}) as [string, string][]) {
    try {
      const bytes = await assetBytes(to, from, base);
      const dest = path.join(CONFIG_DIR, to);
      const now = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
      if (!now || !now.equals(bytes)) changes.push({ to, from, bytes, create: !now });
    } catch (err: any) { errors.push(`assets.${to}: ${err.code === 'ENOENT' ? `${from} is not there` : err.message}`); }
  }
  return { changes, errors };
}

function writeAssets(changes: AssetChange[]): string[] {
  for (const a of changes) {
    fs.mkdirSync(path.dirname(path.join(CONFIG_DIR, a.to)), { recursive: true });
    fs.writeFileSync(path.join(CONFIG_DIR, a.to), a.bytes);
  }
  return changes.map((a) => a.to);
}

/* ------------------------------------------------------------------ *
 * Plugin and AI item steps
 * ------------------------------------------------------------------ */

const bareSpec = (spec: string): string => spec.replace(/^(@?[^@]+)@.*$/, '$1');

/** The plugin steps still to run, in order: every require, then activate, then install. */
export function stepsOf(doc: Tree): string[][] {
  const p = isMap(doc.plugins) ? doc.plugins : {};
  const manifest = require('./plugin-manifest.mts');
  const needs = require('./plugin-needs.mts');
  let record: Tree = {};
  try { record = require('./plugin-install').readRecord() || {}; } catch (_) { record = {}; }
  const st = needs.state();
  const steps: string[][] = [];
  for (const spec of (p.require || []) as string[]) {
    // A bare short name is @webship.co/workspace-<name>, as --require reads it.
    const pkg = /^[a-z0-9][a-z0-9-]*(@.*)?$/.test(spec) ? `@webship.co/workspace-${bareSpec(spec)}` : bareSpec(spec);
    if (!manifest.pluginOfPackage(pkg)) steps.push(['require', spec]);
  }
  const activate = (p.activate || []) as string[];
  const install = (Array.isArray(p.install) ? p.install : activate) as string[];
  for (const name of activate) if (!st.active || !st.active.has || !st.active.has(name)) steps.push(['activate', name]);
  for (const name of install) {
    const pl = manifest.pluginByName(name);
    if (pl && !manifest.placesSomething(pl.manifest) && !manifest.settingsFilesOf(pl).length) continue;
    if (!record[name]) steps.push(['install', name]);
  }
  return steps;
}

/** The AI item steps still to run, as ai-items.sh arguments. */
export function aiStepsOf(doc: Tree): string[][] {
  const ai = isMap(doc.ai) ? doc.ai : {};
  const steps: string[][] = [];
  let anycli: any = null;
  try { anycli = require('./ai-anycli'); } catch (_) { anycli = null; }
  for (const s of (ai.sources || []) as Tree[]) {
    let have = false;
    try {
      const want = anycli.parseSource(String(s.source));
      have = anycli.sourcesOf(s.kind).some((x: Tree) => (s.as ? x.id === s.as : x.url === want.url && (x.path || '') === (want.path || s.path || '')));
    } catch (_) { have = false; }
    if (!have) steps.push([s.kind, 'source-add', s.source, ...(s.as ? ['--as', s.as] : []), ...(s.ref ? ['--ref', s.ref] : []), ...(s.path ? ['--path', s.path] : [])]);
  }
  for (const i of (ai.install || []) as Tree[]) {
    const cli = i.cli || 'claude';
    let state = '';
    try { state = anycli.itemCliState(i.kind, i.name, anycli.cliById(cli)); } catch (_) { state = ''; }
    if (state !== 'installed') steps.push([i.kind, 'install', i.name, '--cli', cli]);
  }
  return steps;
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/** A scalar as YAML that reads back as the same value: bare when it can be, JSON-quoted when not. */
function scalarText(v: unknown): string {
  if (v === null || v === undefined) return '""';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  let back: unknown;
  try { back = yaml.load(s); } catch (_) { back = undefined; }
  return back === s && !/[:#{}[\],&*!|>'"%@`]|^\s|\s$|^-/.test(s) && s !== '' ? s : JSON.stringify(s);
}
/** A map or list on one line, as JSON (which YAML reads). */
const flowText = (v: unknown): string => (isPerLanguageText(v)
  ? `{ ${Object.entries(v as Tree).map(([k, x]) => `${k}: ${JSON.stringify(x)}`).join(', ')} }`
  : JSON.stringify(v));

const scalarList = (v: unknown): v is (string | number | boolean)[] => Array.isArray(v) && v.every((x) => ['string', 'number', 'boolean'].includes(typeof x));

const HEADERS: Record<string, string> = {
  'navigation.defaults.yml': '# The navigation this workspace ships, under navigation.yml (what a person saves). Written by a workspace template.\n',
  'row-actions.defaults.yml': '# The row buttons and actions this workspace ships, under row-actions.yml. Written by a workspace template.\n',
  'build-order.defaults.yml': '# The command order this workspace ships, under build-order.yml. Written by a workspace template.\n',
  [LABELS_FILE]: '# Labels and help lines over settings.labels.yml, one entry per dotted key, the same shape. Written by a\n# workspace template, or by hand: an update of the core never touches this file.\n',
};

/** A file the template creates: a workspace folder's settings, a plugin's settings before its install, a theme. */
function newFile(file: string): void {
  const head = file.startsWith('workspace.') ? `# The settings of the ${file.replace(/^workspace\.|\.settings\.yml$/g, '')} workspace folder. Written by a workspace template.\n`
    : `# ${file}. Written by a workspace template.\n`;
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(full(file), head, { mode: 0o600 });
}

/** Write one value into a line-edited settings file, keeping every other line and comment as it is. */
function writeValue(w: ValueWrite): void {
  if (!fs.existsSync(full(w.file))) newFile(w.file);
  const dotted = w.path.join('.');
  const now = at(readTree(w.file), w.path);
  // A block (a map or a list under the key) that is to become something else goes first, with its lines.
  const blockNow = isMap(now) || Array.isArray(now);
  // A key that holds a scalar (or a list) and is to hold a map: its line goes, or the file would name it twice.
  const tree = readTree(w.file);
  for (let i = 1; i < w.path.length; i += 1) {
    const up = at(tree, w.path.slice(0, i));
    if (up !== undefined && !isMap(up)) { settingsFile.removeSettingsKey(w.file, w.path.slice(0, i).join('.')); break; }
  }
  if (scalarList(w.value) && (Array.isArray(now) || now === undefined || now === null)) {
    settingsFile.upsertSettingsList(w.file, dotted, w.value.map(String));
    return;
  }
  if (blockNow) settingsFile.removeSettingsKey(w.file, dotted);
  const text = isMap(w.value) || Array.isArray(w.value) ? flowText(w.value) : scalarText(w.value);
  settingsFile.upsertSettingsValue(w.file, dotted, text, { raw: true });
}

/** Write a whole file the template owns or merges into. */
function writeFile(w: FileWrite, to: unknown): void {
  const body = w.json ? `${JSON.stringify(to, null, 2)}\n` : `${HEADERS[w.file] || ''}${yaml.dump(to, { lineWidth: 120 })}`;
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(full(w.file), body);
}

/** Write every change; the lines of what was written. */
export function applyChanges(changes: Change[]): string[] {
  const done: string[] = [];
  for (const c of changes) {
    if (c.write.kind === 'file') writeFile(c.write, c.to);
    else writeValue(c.write);
    done.push(c.key ? `${c.file} ${c.key}` : c.file);
  }
  return done;
}

/** The record of what was applied; rewritten only when it would say something else. */
export function record(doc: Tree, text: string, source: string, plugins: string[] = []): boolean {
  const sha256 = crypto.createHash('sha256').update(text).digest('hex');
  const prev = readTree(RECORD_FILE);
  const files = [...new Set([...writesOf(doc).map((w) => w.file), ...Object.keys(isMap(doc.assets) ? doc.assets : {})])].sort();
  const next: Tree = { name: doc.name, version: doc.version || '', source, sha256, files, plugins: [...new Set([...(isMap(doc.plugins) ? doc.plugins.activate || [] : []), ...plugins])] };
  if (prev && same({ ...prev, applied_at: undefined }, { ...next, applied_at: undefined })) return false;
  next.applied_at = new Date().toISOString();
  fs.writeFileSync(full(RECORD_FILE), `# The workspace template applied here last (plugins.sh --template). Written by it; read by Settings → Templates.\n${yaml.dump(next, { lineWidth: 120 })}`);
  return true;
}

/* ------------------------------------------------------------------ *
 * Saying it
 * ------------------------------------------------------------------ */

const shown = (v: unknown): string => {
  if (v === undefined || v === null || v === '') return '(none)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
};

/** What a template would do here, as lines for a terminal or a page. */
export function planLines(doc: Tree, assets: AssetChange[] = []): { lines: string[]; count: number } {
  const lines: string[] = [`Template: ${doc.name}${doc.version ? ` ${doc.version}` : ''}`];
  const steps = stepsOf(doc);
  const changes = changesOf(doc);
  const ai = aiStepsOf(doc);
  if (assets.length) {
    lines.push('Brand files:');
    for (const a of assets) lines.push(`  ${a.create ? '+' : '~'} ${a.to} ← ${a.from}`);
  }
  if (steps.length) {
    lines.push('Plugins:');
    for (const [verb, arg] of steps) lines.push(`  + ${verb} ${arg}`);
  }
  if (changes.length) {
    lines.push('Settings:');
    for (const c of changes) {
      if (c.write.kind === 'file') lines.push(`  ${c.create ? '+' : '~'} ${c.file}${c.create ? ' (new file)' : ' (rewritten)'}`);
      else lines.push(`  ${c.create ? '+' : '~'} ${c.file}  ${c.key}: ${shown(c.from)} → ${shown(c.to)}`);
    }
  }
  if (ai.length) {
    lines.push('AI items:');
    for (const s of ai) lines.push(`  + ai-items.sh ${s.join(' ')}`);
  }
  const count = steps.length + changes.length + ai.length + assets.length;
  lines.push(count ? `${count} change(s).` : 'Nothing to change: this workspace already is what the template says.');
  return { lines, count };
}

/* ------------------------------------------------------------------ *
 * Export
 * ------------------------------------------------------------------ */

/** A tree without its secrets and its placeholders. */
function scrub(v: unknown, p = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => scrub(x, p));
  if (!isMap(v)) return v;
  const out: Tree = {};
  for (const [k, x] of Object.entries(v)) {
    const sub = p ? `${p}.${k}` : k;
    if (settingsFile.isSecretKey(k, sub)) continue;
    if (typeof x === 'string' && /CHANGE_ME/.test(x)) continue;
    const y = scrub(x, sub);
    if (isMap(y) && !Object.keys(y).length) continue;
    out[k] = y;
  }
  return out;
}
const nonEmpty = (t: Tree): Tree => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== '' && v !== null && v !== undefined && !(isMap(v) && !Object.keys(v).length)));

/** This workspace as a template: what applying it to a fresh core would make again. */
export function exportTemplate(): Tree {
  const settings = readTree('settings.yml') || {};
  const style = readTree('style.yml') || {};
  const doc: Tree = { template: 1, name: '', version: '1.0.0' };
  const brand: Tree = nonEmpty(clone(isMap(settings.brand) ? settings.brand : {}));
  if (isMap(brand.links)) brand.links = nonEmpty(brand.links);
  const tokens = readTree('brand-tokens.json');
  if (tokens && isMap(tokens.tokens)) brand.tokens = tokens.tokens;
  if (tokens && isMap(tokens.fonts)) brand.fonts = tokens.fonts;
  doc.name = typeof brand.name === 'string' ? brand.name : isMap(brand.name) ? brand.name.en : 'Exported workspace';
  if (Object.keys(brand).length) doc.brand = brand;
  doc.languages = nonEmpty({ default: settings.language, enabled: Array.isArray(settings.languages) ? settings.languages : undefined });

  const manifest = require('./plugin-manifest.mts');
  let installed: Tree = {};
  try { installed = require('./plugin-install').readRecord() || {}; } catch (_) { installed = {}; }
  const plugins: Tree = { require: [], activate: [], install: [], settings: {}, workspaces: {} };
  for (const [name, cfg] of Object.entries(isMap(settings.plugins) ? settings.plugins : {}) as [string, Tree][]) {
    const pl = manifest.pluginByName(name);
    const module = (cfg && cfg.module) || (pl && pl.module) || '';
    if (module) plugins.require.push(pl && pl.version ? `${module}@^${pl.version}` : module);
    if (cfg && cfg.enabled) plugins.activate.push(name);
    if (installed[name]) plugins.install.push(name);
    if (cfg && typeof cfg.workspaces === 'string' && cfg.workspaces.trim()) plugins.workspaces[name] = cfg.workspaces.split(',').map((s: string) => s.trim()).filter(Boolean);
    const own = pluginSettingsFile(name);
    const tree = readTree(own);
    if (tree && Object.keys(tree).length) {
      const clean = scrub(tree) as Tree;
      if (Object.keys(clean).length) plugins.settings[name] = clean;
    }
  }
  if (same(plugins.install, plugins.activate)) delete plugins.install;
  doc.plugins = nonEmpty(plugins);
  for (const k of ['require', 'activate']) if (doc.plugins[k] && !doc.plugins[k].length) delete doc.plugins[k];

  doc.workspaces = (Array.isArray(settings.workspaces) ? settings.workspaces : []).map((key: string) => {
    const t = readTree(`workspace.${key}.settings.yml`) || {};
    const pres = isMap(t.presentation) ? t.presentation : {};
    const { presentation, doc: _doc, ...rest } = t;
    const entry: Tree = { key, ...nonEmpty(Object.fromEntries(presentationKeys.map((k) => [k, pres[k]]))) };
    const clean = scrub(rest) as Tree;
    if (Object.keys(clean).length) entry.settings = clean;
    return entry;
  });

  const ui: Tree = {};
  const layered = require('./layout-defaults.mts');
  for (const [k, file] of Object.entries(UI_FILES)) {
    const saved = readTree(file.replace('.defaults', '')) || {};
    const v = layered.layered(readTree(file) || {}, saved);
    if (Object.keys(v).length) ui[k] = v;
  }
  if (Object.keys(ui).length) doc.ui = ui;
  const labels = readTree(LABELS_FILE);
  if (labels && Object.keys(labels).length) doc.labels = labels;
  doc.themes = nonEmpty({ default: style.theme, mode: style.mode });
  const norms = readTree('norms.yml');
  if (norms && Object.keys(norms).length) doc.norms = norms;
  const a = isMap(settings.assistant) ? settings.assistant : {};
  const assistant = nonEmpty(Object.fromEntries(['name', 'greeting', 'placeholder', 'suggestions', 'avatar', 'avatars', 'agent'].map((k) => [k, a[k]])));
  if (Object.keys(assistant).length) doc.ai = { assistant };
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => !(isMap(v) && !Object.keys(v).length)));
}

export const exportYaml = (): string => `# A workspace template: bash core/scripts/plugins.sh --template THIS_FILE. See core/workspace-app/TEMPLATES.md.\n# Secrets are left out: set tokens and keys on the machine.\n${yaml.dump(exportTemplate(), { lineWidth: 120, noRefs: true })}`;

/* ------------------------------------------------------------------ *
 * The command
 * ------------------------------------------------------------------ */

async function main(argv: string[]): Promise<number> {
  const [verb, file, source] = argv;
  if (verb === 'export') { process.stdout.write(exportYaml()); return 0; }
  if (verb === 'list') { for (const e of catalog()) console.log(`${e.name}\t${e.source}`); return 0; }
  if (verb === 'resolve') { if (file) console.log(resolveSource(file)); return file ? 0 : 2; }
  if (!verb || !file) { console.error('usage: node workspace-template.mts check|plan|steps|apply|ai-steps FILE, or export'); return 2; }
  const { doc, text, error } = readTemplate(file);
  if (error || !doc) { console.log(`Not a template: ${error}`); return 1; }
  const errs = check(doc);
  if (verb === 'check') {
    for (const e of errs) console.log(`  ${e}`);
    return errs.length ? 1 : 0;
  }
  if (errs.length) { console.log('The template has errors: nothing was changed.'); for (const e of errs) console.log(`  ${e}`); return 1; }
  if (verb === 'steps') { for (const s of stepsOf(doc)) console.log(s.join('\t')); return 0; }
  if (verb === 'ai-steps') { for (const s of aiStepsOf(doc)) console.log(s.join('\t')); return 0; }
  const base = path.dirname(path.resolve(file));
  const assets = await assetChangesOf(doc, base);
  if (assets.errors.length) { console.log('The template\'s brand files cannot be read: nothing was changed.'); for (const e of assets.errors) console.log(`  ${e}`); return 1; }
  if (verb === 'plan') { console.log(planLines(doc, assets.changes).lines.join('\n')); return 0; }
  if (verb === 'apply') {
    const done = [...writeAssets(assets.changes), ...applyChanges(changesOf(doc))];
    for (const d of done) console.log(`  set ${d}`);
    const recorded = record(doc, text, source || file);
    console.log(done.length ? `Settings: ${done.length} written.` : 'Settings: nothing to write, they already are the template\'s.');
    if (recorded) console.log(`Recorded in core/config/${RECORD_FILE}.`);
    return 0;
  }
  console.error(`unknown verb ${verb}`);
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
