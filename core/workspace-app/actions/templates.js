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

module.exports = {
  '/actions/templates/preview': async ({ form, send }) => {
    if (Buffer.byteLength(text(form)) > page.MAX_BYTES) return send('<div class="msg error">That is larger than 512 KB, which no template needs.</div>', 413);
    const { html, ok } = await page.previewHtml(text(form));
    return send(html, ok ? 200 : 400);
  },
  '/actions/templates/apply': async ({ form, send }) => {
    if (Buffer.byteLength(text(form)) > page.MAX_BYTES) return send('<div class="msg error">That is larger than 512 KB, which no template needs.</div>', 413);
    // Checked here first, so a template with errors never starts a screen.
    const preview = await page.previewHtml(text(form));
    if (!preview.ok) return send(preview.html, 400);
    const file = page.savePending(text(form));
    const label = 'workspace template';
    const args = ['core/scripts/plugins.sh', '--template', file];
    const started = await startUnlessRunning({ workspace: 'plugins', project: 'template', projectDir: ROOT, verb: 'template',
      cmdLine: `bash ${shWords(args)}; ${lingerTail(label)}`, label });
    const answer = started.stillRunning ? { ...started, already: true } : { ...started, watch: true };
    return send(`${preview.html}${screenStartedHtml(answer, label, 'template')}`, answer.ok ? 200 : (answer.already ? 409 : 500));
  },
};
