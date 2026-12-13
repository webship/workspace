/**
 * Settings → Templates (#1122): preview a pasted template, and apply it. Applying is core/scripts/plugins.sh
 * --template, started in a screen session like every plugin step, so what happened reads the same as on the
 * command line and a step that restarts the dashboard is not lost with it.
 */

const { ROOT } = require('../workspaces');
const { screenStartedHtml } = require('../jobs');
const { shWords } = require('../shell-quote.mts');
const { startUnlessRunning } = require('./composer');
const { lingerTail } = require('../linger.mts');
const page = require('../templates-page.mts');

const text = (form) => String(Array.isArray(form.yaml) ? form.yaml[form.yaml.length - 1] : form.yaml || '');
const named = (form) => String(Array.isArray(form.template) ? form.template[0] : form.template || '').trim();
const path = require('path');
const tpl = require('../workspace-template.mts');

/** A catalog template's preview: read from its own file (its brand files beside it), or its address. */
async function catalogPreview(name) {
  const { text: body, error } = await page.catalogText(name);
  if (error) return { html: `<div class="msg error">${require('../html.mts').esc(error)}</div>`, ok: false, npm: /npm package/.test(error) };
  const src = tpl.resolveSource(name);
  return page.previewHtml(body, /^https:\/\//.test(src) ? undefined : path.dirname(src));
}

/** plugins.sh --template in a screen session, under what the preview said. */
async function startTemplate(args, previewHtml, send) {
  const label = 'workspace template';
  const started = await startUnlessRunning({ workspace: 'plugins', project: 'template', projectDir: ROOT, verb: 'template',
    cmdLine: `bash ${shWords(args)}; ${lingerTail(label)}`, label });
  const answer = started.stillRunning ? { ...started, already: true } : { ...started, watch: true };
  return send(`${previewHtml}${screenStartedHtml(answer, label, 'template')}`, answer.ok ? 200 : (answer.already ? 409 : 500));
}

module.exports = {
  '/actions/templates/preview': async ({ form, send }) => {
    if (named(form)) { const r = await catalogPreview(named(form)); return send(r.html, r.ok ? 200 : 400); }
    if (Buffer.byteLength(text(form)) > page.MAX_BYTES) return send('<div class="msg error">That is larger than 512 KB, which no template needs.</div>', 413);
    const { html, ok } = await page.previewHtml(text(form));
    return send(html, ok ? 200 : 400);
  },
  '/actions/templates/apply': async ({ form, send }) => {
    if (named(form)) {
      const name = named(form);
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(name) || !tpl.catalog().some((e) => e.name === name)) return send('<div class="msg error">There is no such template in core/config/templates.yml.</div>', 404);
      // Checked first when it can be read here; an npm package is checked by plugins.sh itself.
      const preview = await catalogPreview(name);
      if (!preview.ok && !preview.npm) return send(preview.html, 400);
      return startTemplate(['core/scripts/plugins.sh', '--template', name], preview.ok ? preview.html : '', send);
    }
    if (Buffer.byteLength(text(form)) > page.MAX_BYTES) return send('<div class="msg error">That is larger than 512 KB, which no template needs.</div>', 413);
    // Checked here first, so a template with errors never starts a screen.
    const preview = await page.previewHtml(text(form));
    if (!preview.ok) return send(preview.html, 400);
    const file = page.savePending(text(form));
    return startTemplate(['core/scripts/plugins.sh', '--template', file], preview.html, send);
  },
};
