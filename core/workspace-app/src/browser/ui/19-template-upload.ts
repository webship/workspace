/* ---------------- Settings → Templates: a template from a file ---------------- */
//
// The file is read in the browser and put into the text area, so what is previewed and applied is what
// the person can see and change first. Nothing is uploaded until they press Preview or Apply (#1122).
(function () {
  document.body.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement | null;
    if (!input || !input.matches || !input.matches('input[type=file][data-template-file]') || !input.files || !input.files[0]) return;
    const area = document.querySelector<HTMLTextAreaElement>(input.dataset.templateFile || '');
    const file = input.files[0];
    if (!area) return;
    if (file.size > 512 * 1024) { area.value = ''; area.setAttribute('aria-invalid', 'true'); return; }
    file.text().then((text) => {
      area.value = text;
      area.removeAttribute('aria-invalid');
      area.focus();
    });
  });
})();
