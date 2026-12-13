/**
 * Settings → Templates (#1122): paste or upload a workspace template, see its errors or what it would change,
 * apply it, or export this workspace as one. Applying runs `plugins.sh --template` in a screen session, like
 * every plugin step on the Settings screen; the preview is the same plan the command prints.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { esc } from './html.mts';
import { iconHtml } from './icons.mts';
import { t, flattenLanguages } from './i18n.mts';

const require = createRequire(import.meta.url);
const tpl = require('./workspace-template.mts');
const { CONFIG_DIR } = require('./workspaces');

/** The pasted template is kept here while its screen applies it; the record says what was applied last. */
export const PENDING_FILE = 'template.pending.yml';
export const MAX_BYTES = 512 * 1024;

/** The record of the template applied last, or null. */
function lastApplied(): Record<string, any> | null {
  try {
    const v = require('js-yaml').load(fs.readFileSync(path.join(CONFIG_DIR, tpl.RECORD_FILE), 'utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch (_) { return null; }
}

/** The templates core/config/templates.yml offers, each with its preview and its apply. */
function catalogHtml(): string {
  const list = flattenLanguages(tpl.catalog() as Record<string, any>[], 'templates.yml');
  if (!list.length) return `<p class="uk-text-meta">${esc(t('No templates are offered here yet: list them in core/config/templates.yml.'))}</p>`;
  return `<ul class="uk-list uk-list-divider template-catalog">${list.map((e) => `<li>
      <div class="uk-flex uk-flex-between uk-flex-middle uk-flex-wrap">
        <div><strong>${esc(t(String(e.label)))}</strong> <code class="uk-text-meta">${esc(e.name)}</code>
          ${e.description ? `<div class="uk-text-meta">${esc(t(String(e.description)))}</div>` : ''}</div>
        <div class="template-actions">
          <button type="button" class="uk-button uk-button-default uk-button-small" hx-post="/actions/templates/preview" hx-vals='${esc(JSON.stringify({ template: e.name }))}' hx-target="#templates-result">${iconHtml('tabler:list-search', 0.8)} ${esc(t('Preview the changes'))}</button>
          <button type="button" class="uk-button uk-button-primary uk-button-small" hx-post="/actions/templates/apply" hx-vals='${esc(JSON.stringify({ template: e.name }))}' hx-target="#templates-result"
            hx-confirm="${esc(t('Apply this template to the workspace? It requires, activates and installs its plugins and writes its settings.'))}">${iconHtml('tabler:player-play', 0.8)} ${esc(t('Apply'))}</button>
        </div>
      </div></li>`).join('')}</ul>`;
}

/** The text of a catalog template, to preview it: its file, or its https address. An npm package is read on apply. */
export async function catalogText(name: string): Promise<{ text: string; error: string }> {
  const e = (tpl.catalog() as { name: string; source: string }[]).find((x) => x.name === name);
  if (!e) return { text: '', error: t('There is no template named {name} in core/config/templates.yml.', { name }) };
  const src: string = tpl.resolveSource(name);
  try {
    if (/^https:\/\//.test(src)) {
      const r = await fetch(src, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) return { text: '', error: `${src}: ${r.status}` };
      const text = await r.text();
      return Buffer.byteLength(text) > MAX_BYTES ? { text: '', error: t('That is larger than 512 KB, which no template needs.') } : { text, error: '' };
    }
    if (fs.existsSync(src)) return { text: fs.readFileSync(src, 'utf8'), error: '' };
  } catch (err: any) { return { text: '', error: `${src}: ${err.message}` }; }
  return { text: '', error: t('{source} is an npm package: preview it with plugins.sh --template {name} --dry-run, or apply it here.', { source: src, name }) };
}

/** The page: what was applied last, the form, and the export. */
export function pageHtml(heading = 'h2'): string {
  const rec = lastApplied();
  const applied = rec
    ? `<p class="template-applied">${iconHtml('tabler:circle-check', 0.8)} ${esc(t('Applied last: {name}', { name: `${rec.name || ''}${rec.version ? ` ${rec.version}` : ''}` }))}
        <span class="uk-text-meta">· ${esc(String(rec.applied_at || '').replace('T', ' ').slice(0, 16))} · ${esc(String(rec.sha256 || '').slice(0, 12))}</span></p>`
    : `<p class="uk-text-meta">${esc(t('No template has been applied here yet.'))}</p>`;
  return `<section class="templates-page" aria-labelledby="templates-heading">
    <${heading} id="templates-heading" class="uk-margin-small-bottom">${esc(t('Workspace templates'))}</${heading}>
    <p class="uk-text-meta uk-margin-remove-top">${esc(t('One YAML file that builds a whole workspace from the core and its plugins: the brand, the languages, the plugins and their settings, the folders and their order, the menus and buttons, the labels, the themes, the trackers and the AI Assistant. Every key is an ordinary setting.'))}
      <a href="/help#workspace-templates">${esc(t('How a template is written'))}</a></p>
    ${applied}
    <h3 class="uk-h5 uk-margin-small-bottom">${esc(t('Offered here'))}</h3>
    ${catalogHtml()}
    <h3 class="uk-h5 uk-margin-small-bottom">${esc(t('Paste or upload one'))}</h3>
    <form class="templates-form" hx-post="/actions/templates/preview" hx-target="#templates-result" hx-swap="innerHTML">
      <label class="uk-form-label" for="template-yaml">${esc(t('Template (YAML)'))}</label>
      <textarea id="template-yaml" name="yaml" class="uk-textarea template-yaml" rows="14" spellcheck="false" dir="ltr"
        placeholder="template: 1&#10;name: Acme Workspace&#10;brand:&#10;  name: { en: Acme Workspace, ar: … }"></textarea>
      <div class="uk-margin-small-top template-actions">
        <label class="uk-button uk-button-default uk-button-small template-upload">
          ${iconHtml('tabler:upload', 0.8)} ${esc(t('Upload a file'))}
          <input type="file" accept=".yml,.yaml,text/yaml" data-template-file="#template-yaml" class="uk-hidden">
        </label>
        <button type="submit" class="uk-button uk-button-default uk-button-small">${iconHtml('tabler:list-search', 0.8)} ${esc(t('Preview the changes'))}</button>
        <button type="submit" class="uk-button uk-button-primary uk-button-small" hx-post="/actions/templates/apply" hx-target="#templates-result"
          hx-confirm="${esc(t('Apply this template to the workspace? It requires, activates and installs its plugins and writes its settings.'))}">${iconHtml('tabler:player-play', 0.8)} ${esc(t('Apply'))}</button>
        <a class="uk-button uk-button-default uk-button-small" href="/settings/templates/export" download="workspace.template.yml">${iconHtml('tabler:download', 0.8)} ${esc(t('Export this workspace'))}</a>
      </div>
    </form>
    <div id="templates-result" class="templates-result" role="status" aria-live="polite"></div>
  </section>`;
}

/** The errors of a pasted template, or what it would change here. */
export async function previewHtml(text: string, base: string = CONFIG_DIR): Promise<{ html: string; ok: boolean }> {
  const { doc, error } = tpl.parseTemplate(String(text || ''));
  if (!String(text || '').trim()) return { html: `<div class="msg error">${esc(t('Paste a template, or upload its file.'))}</div>`, ok: false };
  if (error || !doc) return { html: `<div class="msg error">${esc(t('Not a template: {why}', { why: error }))}</div>`, ok: false };
  const errs: string[] = tpl.check(doc);
  if (errs.length) {
    return { ok: false, html: `<div class="msg error"><p>${esc(t('The template does not hold to the schema: nothing can be applied.'))}</p>
      <ul class="template-errors">${errs.map((e) => `<li><code>${esc(e)}</code></li>`).join('')}</ul></div>` };
  }
  // A pasted template has no folder of its own: its brand files are https addresses (or files under core/config).
  const assets = await tpl.assetChangesOf(doc, base);
  if (assets.errors.length) {
    return { ok: false, html: `<div class="msg error"><p>${esc(t('The template\'s brand files cannot be read: nothing can be applied.'))}</p>
      <ul class="template-errors">${assets.errors.map((e: string) => `<li><code>${esc(e)}</code></li>`).join('')}</ul></div>` };
  }
  const { lines, count } = tpl.planLines(doc, assets.changes);
  const cls = (l: string) => (/^\s+\+/.test(l) ? 'add' : /^\s+~/.test(l) ? 'change' : /^\S.*:$/.test(l) ? 'head' : '');
  return { ok: true, html: `<div class="template-plan">
      <p>${count ? `<strong>${count}</strong> <span>${esc(t('change(s) to apply.'))}</span>` : `<strong>${esc(t('Nothing to change: this workspace already is what the template says.'))}</strong>`}</p>
      <pre class="template-diff" dir="ltr">${lines.map((l: string) => `<span class="${cls(l)}">${esc(l)}</span>`).join('\n')}</pre>
    </div>` };
}

/** Keep a checked template where the screen that applies it reads it; its path. */
export function savePending(text: string): string {
  const file = path.join(CONFIG_DIR, PENDING_FILE);
  fs.writeFileSync(file, String(text), { mode: 0o600 });
  return file;
}
