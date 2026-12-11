/**
 * The product's name and brand, from settings.yml's `brand:` block (#1120).
 *
 * A workspace made from the core is somebody's product: "Acme Workspace", not the name of the
 * project it was built from. Every place that names the product reads it here: page titles, the
 * toolbar, the AI Assistant's prompt, the sign-in page, the test report, the footer.
 *
 *   brand:
 *     name: { en: Acme Workspace, ar: … }   # or a plain string
 *     short_name: Workspace                  # the word beside the logo; style.workspace_name still works
 *     tagline: ''                            # under the name on the home page
 *     footer: ''                             # the footer's text; empty = "<repo> · container-based tooling"
 *     logo: ''                               # a file under public/; empty = style.yml's logo_on_light
 *     logo_dark: ''                          # empty = style.yml's logo_on_dark
 *     favicon: ''                            # empty = style.yml's favicon_png
 *     links: { help: /help, docs: '' }
 *
 * A text value written per language is flattened to its English text by loadSettings (i18n.mts),
 * which registers the other languages as the owner's own strings: brandName() is the English text
 * passed through t(), so the page's language gets the owner's words.
 */
import { createRequire } from 'node:module';
import { t } from './i18n.mts';

const require = createRequire(import.meta.url);

export const DEFAULT_NAME = 'Webship Workspace';
export const DEFAULT_SHORT_NAME = 'Workspace';

export interface Brand {
  name: string;
  shortName: string;
  tagline: string;
  footer: string;
  logo: string;
  logoDark: string;
  favicon: string;
  links: { help: string; docs: string };
}

const text = (v: unknown, fallback = ''): string => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : fallback);
// A file under public/: a plain relative name, never a path out of it or an address elsewhere.
const file = (v: unknown): string => {
  const s = text(v);
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(s) && !s.includes('..') ? s : '';
};
// A link: a path on this dashboard or an http(s) address.
const link = (v: unknown, fallback = ''): string => {
  const s = text(v);
  return /^(\/(?!\/)|https?:\/\/)[^\s"'<>]*$/.test(s) ? s : fallback;
};

/** The brand, in English, from a settings tree and a style tree (both already flattened). */
export function brandOf(settings: Record<string, any> = {}, style: Record<string, any> = {}): Brand {
  const b = settings && typeof settings.brand === 'object' && settings.brand ? settings.brand : {};
  const links = b.links && typeof b.links === 'object' ? b.links : {};
  return {
    name: text(b.name, DEFAULT_NAME),
    shortName: text(b.short_name, text(style.workspace_name, DEFAULT_SHORT_NAME)),
    tagline: text(b.tagline),
    footer: text(b.footer),
    logo: file(b.logo),
    logoDark: file(b.logo_dark),
    favicon: file(b.favicon),
    links: { help: link(links.help, '/help'), docs: link(links.docs) },
  };
}

/** The brand of this workspace, from the live settings (read on each call, like every other setting). */
export function brand(): Brand {
  const { loadSettings, styleSettings } = require('./workspaces');
  return brandOf(loadSettings(), { workspace_name: styleSettings().workspaceName });
}

/** The product's name in the page's language. */
export function brandName(): string { return t(brand().name); }
/** The word beside the logo, in the page's language. */
export function brandShortName(): string { return t(brand().shortName); }
