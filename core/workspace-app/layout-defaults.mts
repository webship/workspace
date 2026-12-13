/**
 * A layout a workspace ships, under the one a person saves (#1122).
 *
 * The navigation (navigation.yml), the command order (build-order.yml) and the row buttons (row-actions.yml)
 * are each one file per machine that holds only what someone changed. A company workspace wants its own
 * starting point under that: `<name>.defaults.yml`, the same shape, which a workspace template writes and a
 * person never has to. row-layout.js has read row-actions.defaults.yml this way since #900; the navigation and
 * the command order read theirs through here.
 *
 * The rule is row-layout's: per scope (`global`, then each of `workspaces:`), a key the saved file has
 * replaces the shipped one, and a key it does not have is the shipped one. Deleting the saved file goes back
 * to the defaults, and deleting both goes back to what the code draws.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

type Tree = Record<string, any>;
const isMap = (v: unknown): v is Tree => !!v && typeof v === 'object' && !Array.isArray(v);

/** A YAML file as a map, or {} when it is absent, unreadable or not a map. */
export function readMap(file: string): Tree {
  try {
    const v = yaml.load(fs.readFileSync(file, 'utf8'));
    return isMap(v) ? v : {};
  } catch (_) {
    return {};
  }
}

/** The defaults file beside a layout file: navigation.yml → navigation.defaults.yml. */
export const defaultsOf = (file: string): string => file.replace(/\.yml$/, '.defaults.yml');

/** One scope: the saved keys over the shipped ones. */
const scope = (shipped: unknown, saved: unknown): Tree => ({ ...(isMap(shipped) ? shipped : {}), ...(isMap(saved) ? saved : {}) });

/** The saved layout over the shipped one, scope by scope. */
export function layered(shipped: Tree, saved: Tree): Tree {
  if (!Object.keys(shipped).length) return saved;
  const out: Tree = { ...shipped, ...saved };
  if (isMap(shipped.global) || isMap(saved.global)) out.global = scope(shipped.global, saved.global);
  const a = isMap(shipped.workspaces) ? shipped.workspaces : {};
  const b = isMap(saved.workspaces) ? saved.workspaces : {};
  if (Object.keys(a).length || Object.keys(b).length) {
    out.workspaces = Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, scope(a[k], b[k])]));
  }
  return out;
}

/** The modification time of a file, 0 when it is not there. */
export function mtimeOf(file: string): number {
  try { return fs.statSync(file).mtimeMs; } catch (_) { return 0; }
}
