// Suggested prompts for an empty assistant conversation, made from each workspace's own noun and
// actions. A workspace can replace them with `assistant: suggestions:`; an empty list turns them off.

export const MAX_SUGGESTIONS = 5;
export const MAX_LENGTH = 120;

/** What a suggestion is made from: what a workspace says about itself (workspaces.js). */

import { t } from './i18n.mts';
export interface SuggestionMeta {
  noun?: string;
  nounPlural?: string;
  kind?: string;
  /** The actions the workspace's type allows (a Set). */
  typeActions?: { has?(action: string): boolean };
}

const an = (noun: string): 'a' | 'an' => (/^[aeiou]/i.test(noun) ? 'an' : 'a');
// In the page's language (i18n.mts): the English template is the catalog's key, its values filled after.
const tr = (template: string, noun: string, plural: string): string => t(template, { a: an(noun), noun: t(noun), plural: t(plural) });

// null = not given (use the defaults), [] = none.
export function cleanSuggestions(list: unknown): string[] | null {
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

const HOME: string[] = [
  'What can this dashboard do?',
  'Which workspaces have something running right now?',
  'Where do I start on a new machine?',
  'How do I build a new project?',
];

const SETTINGS: string[] = [
  'What can I change on this page?',
  'What does each setting here control?',
  'Which of these settings matter most on a new machine?',
];

const COMMANDS: string[] = [
  'What can I run from here?',
  'How do I add a command of my own?',
  'Which commands act on a project, and which on a whole workspace?',
];

export function defaultSuggestions(context: string | null | undefined, meta?: SuggestionMeta | null): string[] {
  const ctx = String(context || 'home');
  if (ctx === 'settings') return SETTINGS;
  if (ctx === 'commands') return COMMANDS;
  if (!meta) return HOME;

  const noun = meta.noun || 'item';
  const plural = meta.nounPlural || `${noun}s`;
  const can = (action: string): boolean => !!meta.typeActions?.has?.(action);

  if (/^backups:/.test(ctx)) {
    return [
      tr('What backups are there for these {plural}?', noun, plural),
      tr('How do I restore {a} {noun} from a backup?', noun, plural),
      tr('Which {plural} have no backup yet?', noun, plural),
      tr('How do I back up {a} {noun} before I change it?', noun, plural),
    ];
  }

  if (meta.kind === 'files') {
    return [
      tr('What {plural} are here?', noun, plural),
      tr('Which {plural} changed most recently?', noun, plural),
      tr('How do I add {a} {noun}?', noun, plural),
      tr('How do I edit {a} {noun}?', noun, plural),
    ];
  }

  // Only DDEV workspaces have anything "running"; a folder of git clones does not.
  const out = can('ddev')
    ? [tr('What {plural} are here, and which are running?', noun, plural)]
    : [tr('What {plural} are here?', noun, plural)];
  out.push(tr('Which {plural} have a screen or an agent running?', noun, plural));
  if (can('build')) out.push(tr('How do I build a new {noun} here?', noun, plural));
  if (can('backup') && can('ddev')) out.push(tr('How do I back up and restore {a} {noun}?', noun, plural));
  if (!can('ddev')) out.push(tr('Which {plural} have changes that are not committed yet?', noun, plural));
  if (can('tests')) out.push(tr('How do I run the tests on {a} {noun}?', noun, plural));
  else if (can('clone')) out.push(tr('How do I clone {a} {noun}?', noun, plural));
  return out;
}

// The workspace's own list, else settings.yml's, else the defaults.
/** Where the suggestions are asked for: the page's context, its workspace, and the two lists a person may write. */
export interface SuggestionsRequest {
  context?: string | null;
  meta?: SuggestionMeta | null;
  /** The workspace's own `assistant: suggestions:`. */
  own?: unknown;
  /** settings.yml's `assistant: suggestions:`. */
  global?: unknown;
}

export function suggestionsFor({ context, meta, own, global }: SuggestionsRequest): string[] {
  const chosen = cleanSuggestions(own) || cleanSuggestions(global);
  return (chosen || defaultSuggestions(context, meta)).slice(0, MAX_SUGGESTIONS);
}
