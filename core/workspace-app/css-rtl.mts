/**
 * The dashboard's stylesheet, mirrored for a right-to-left language.
 *
 * The components are written left to right: the assistant on the left, the rail on the right, a
 * margin-left here, a text-align: left there — 160-odd physical sides. In Arabic the whole page reads
 * the other way, so it is laid out the other way: every left becomes a right. Rewriting the components
 * in logical properties would be the long road and every new rule would have to remember it; this
 * mirrors the assembled sheet once, as it is served for a right-to-left page (style.css?dir=rtl). UIkit
 * has its own right-to-left build (uikit-rtl.min.css), so this is only for the dashboard's own rules.
 *
 * Only declarations change, never selectors (a class named `.toolbar-nav-left` stays one). A rule that
 * must not be mirrored says so with a `/* rtl:ignore *\/` comment inside its declaration block.
 */

const SIDE = { left: 'right', right: 'left' } as const;
const swapWord = (s: string): string => s.replace(/\b(left|right)\b/g, (w) => SIDE[w as 'left' | 'right']);

// Properties whose name carries a side: left, margin-left, border-right-color, border-top-left-radius.
const PROP_SIDE = /(^|-)(left|right)(-|$)/;
// Shorthands of four sides: top right bottom left → top left bottom right.
const FOUR = new Set(['margin', 'padding', 'border-width', 'border-style', 'border-color', 'inset', 'scroll-margin', 'scroll-padding']);
// Values that name a side.
const VALUE_SIDE = new Set(['float', 'clear', 'text-align', 'caption-side', 'justify-self', 'background-position', 'background-position-x', 'object-position', 'transform-origin', 'perspective-origin']);

/** Split a value on its top-level spaces (not inside parentheses). */
function words(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of v) {
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(c) && depth === 0) { if (cur) out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** One declaration, mirrored. */
export function flipDeclaration(prop: string, value: string): [string, string] {
  const p = prop.trim();
  const lower = p.toLowerCase();
  if (lower.startsWith('--')) return [prop, value];   // a custom property: its user decides
  let name = prop;
  if (PROP_SIDE.test(lower)) name = prop.replace(/\b(left|right)\b/i, (w) => SIDE[w.toLowerCase() as 'left' | 'right']);
  let v = value;
  const important = /\s*!important\s*$/i.exec(v);
  const core = important ? v.slice(0, important.index) : v;
  const tail = important ? important[0] : '';
  if (FOUR.has(lower)) {
    const w = words(core.trim());
    if (w.length === 4 && !core.includes('/')) v = `${w[0]} ${w[3]} ${w[2]} ${w[1]}${tail}`;
  } else if (lower === 'border-radius') {
    const w = words(core.trim());
    if (!core.includes('/')) {
      if (w.length === 4) v = `${w[1]} ${w[0]} ${w[3]} ${w[2]}${tail}`;
      else if (w.length === 3) v = `${w[1]} ${w[0]} ${w[1]} ${w[2]}${tail}`;
      else if (w.length === 2) v = `${w[1]} ${w[0]}${tail}`;
    }
  } else if (VALUE_SIDE.has(lower)) {
    v = swapWord(core) + tail;
  } else if (lower === 'transform') {
    // A panel that slides in from a side slides in from the other one.
    const neg = (x: string): string => { const t = x.trim(); return t.startsWith('-') ? t.slice(1) : (/^0(?:[a-z%]*)$/.test(t) ? t : `-${t}`); };
    v = core.replace(/translateX\(([^()]+|calc\([^)]*\))\)/g, (_m, x: string) => `translateX(${neg(x)})`)
      .replace(/translate\(([^,()]+),([^()]+)\)/g, (_m, x: string, y: string) => `translate(${neg(x)},${y})`) + tail;
  } else if (lower === 'transition' || lower === 'transition-property' || lower === 'will-change') {
    v = core.replace(/\b(margin|padding|border)-(left|right)\b/g, (_m, a: string, s: string) => `${a}-${SIDE[s as 'left' | 'right']}`) + tail;
  }
  return [name, v];
}

/**
 * The stylesheet, mirrored: every declaration inside a block, through flipDeclaration. Comments are
 * kept; a block that holds `rtl:ignore` is left as it is.
 */
export function flipCss(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const open = nextOutsideComment(css, i, '{');
    if (open < 0) { out += css.slice(i); break; }
    const close = nextOutsideComment(css, open + 1, '}');
    const nested = nextOutsideComment(css, open + 1, '{');
    if (nested >= 0 && (close < 0 || nested < close)) {
      // An at-rule (@media, @supports) whose body holds rules: carry on inside it.
      out += css.slice(i, open + 1);
      i = open + 1;
      continue;
    }
    if (close < 0) { out += css.slice(i); break; }
    out += css.slice(i, open + 1);
    const body = css.slice(open + 1, close);
    out += /rtl:ignore/.test(body) ? body : flipBlock(body);
    out += '}';
    i = close + 1;
  }
  return out;
}

/** The declarations of one block. */
function flipBlock(body: string): string {
  // Comments out of the way, so a ';' or ':' inside one splits nothing.
  const kept: string[] = [];
  const masked = body.replace(/\/\*[\s\S]*?\*\//g, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
  const flipped = splitDecls(masked).map((d) => {
    const c = d.indexOf(':');
    if (c < 0 || /^\s*\u0000\d+\u0000\s*$/.test(d)) return d;
    // What comes before the property's name (spaces, a comment) is kept as it is, outside the name.
    const lead = /^(?:\s|\u0000\d+\u0000)*/.exec(d.slice(0, c))?.[0] ?? '';
    const [prop, value] = flipDeclaration(d.slice(lead.length, c), d.slice(c + 1));
    return `${lead}${prop}:${value}`;
  }).join(';');
  return flipped.replace(/\u0000(\d+)\u0000/g, (_m, n: string) => kept[Number(n)]);
}

/** Split on ';' outside parentheses and quotes (url(data:…;base64,…)). */
function splitDecls(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q = '';
  let cur = '';
  for (const c of s) {
    if (q) { cur += c; if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (c === ';' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** The next `ch` at or after `from` that is not inside a comment or a string. */
function nextOutsideComment(css: string, from: number, ch: string): number {
  let q = '';
  for (let k = from; k < css.length; k++) {
    const c = css[k];
    if (q) { if (c === '\\') { k++; continue; } if (c === q) q = ''; continue; }
    if (c === '/' && css[k + 1] === '*') {
      const end = css.indexOf('*/', k + 2);
      if (end < 0) return -1;
      k = end + 1;
      continue;
    }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === ch) return k;
  }
  return -1;
}
