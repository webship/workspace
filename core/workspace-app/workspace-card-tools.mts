/**
 * Edit and Settings on a home page workspace card, as the project and folder cards carry their tools.
 *
 * The corner holds the backups count too, so the three never overlap. It sits beside the card's link, not in it:
 * a card is one <a>, and a button inside a link is not a button.
 */

import { esc } from './html.mts';
import { iconHtml } from './icons.mts';
import { t } from './i18n.mts';

/** A workspace, as far as its card's tools read it. */
export interface CardWorkspace { key: string; label: string; icon?: string }

export const settingsFile = (key: string): string => `workspace.${key}.settings.yml`;

/** The corner of one card: its backups count, Edit (the card's icon and description) and Settings (its own file). */
export function cornerHtml(w: CardWorkspace, { backupCount = 0, backupsUrl = '' }: { backupCount?: number; backupsUrl?: string } = {}): string {
  const file = settingsFile(w.key);
  const backups = backupCount
    ? `<a class="ws-backups" href="${esc(backupsUrl)}" title="View the ${backupCount} backup${backupCount === 1 ? '' : 's'} for ${esc(w.label)}"><span uk-icon="icon: album; ratio: .65"></span> ${backupCount}</a>`
    : '';
  return `<div class="ws-card-corner" role="toolbar" aria-label="${esc(w.label)}">
      ${backups}
      <button type="button" class="ws-card-tool" hx-get="/fragments/workspace-edit/${encodeURIComponent(w.key)}"
              hx-target="#editor-modal-body" hx-swap="innerHTML"
              title="${esc(t('Edit the {name} card: its icon and description', { name: t(w.label) }))}" aria-label="${esc(t('Edit {name}', { name: t(w.label) }))}">${iconHtml('tabler:pencil', 0.75)}</button>
      <a class="ws-card-tool" href="/settings/${encodeURIComponent(file)}"
         data-tabmodal-open="/fragments/settings/modal?tab=${encodeURIComponent(file)}"
         title="${esc(t('{name} settings: {file}', { name: t(w.label), file }))}" aria-label="${esc(t('{name} settings', { name: t(w.label) }))}">${iconHtml('tabler:settings', 0.75)}</a>
    </div>`;
}

/** The Edit modal: the same presentation editor the workspace's settings tab shows, on its own. */
export function editModalHtml(w: CardWorkspace, presentationHtml: string): string {
  return `<div class="editor-card ws-card-edit">
      <h3 class="uk-h4 uk-margin-small-bottom">${iconHtml(w.icon, 1)} Edit the ${esc(w.label)} card</h3>
      <p class="uk-text-meta uk-margin-remove-top">The icon and description on its card and in the rail.
        Everything else is in <a href="/settings/${encodeURIComponent(settingsFile(w.key))}"
        data-tabmodal-open="/fragments/settings/modal?tab=${encodeURIComponent(settingsFile(w.key))}">its settings</a>.</p>
      ${presentationHtml}
    </div>`;
}
