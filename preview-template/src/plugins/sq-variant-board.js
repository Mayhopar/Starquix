/**
 * Read-only variant board (slice 1): finite-axis extraction + configuration
 * enumeration, shared by the component preview page (SqComponentView.astro)
 * and the app unit tests. Plain JS by construction — it ships beside the
 * other sq plugins and is copied into every project's .sq/ by
 * desktop/src/instance.mjs (SQ_FILES: src/plugins/*.js).
 *
 * Finite axes are typed literal unions (string or number) and booleans
 * declared in the component Props. Hidden props, override props, slots, free
 * strings and free numbers are NOT axes — the same rules as
 * app/src/core/manifest/parseManifest.ts, whose regexes this mirrors so the
 * preview page (which cannot import app code) and the manifest parser agree.
 */

const HIDDEN = /^(class|className|customClass|style|id|key|slot)$/i;
/** Props generated for hand edits on a placed copy (parseManifest A13). */
const OVERRIDE_PROP = /[a-z0-9](Class|Html)\d*$/;
const isHidden = (name) => HIDDEN.test(name) || OVERRIDE_PROP.test(name);

const humanize = (name) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** Union of string and/or number literals → values; else null (parseManifest A7). */
function literalUnion(type) {
  const parts = type.split('|').map((p) => p.trim());
  if (parts.length < 2) return null;
  const out = [];
  for (const p of parts) {
    const str = p.match(/^(['"])(.*)\1$/);
    if (str) { out.push(str[2]); continue; }
    if (/^-?\d+(\.\d+)?$/.test(p)) { out.push(Number(p)); continue; }
    return null; // `string | null` and friends are not an enum
  }
  return out;
}

/** Boolean or literal-union type → finite values; else null. */
function finiteControl(type) {
  const t = type.replace(/;$/, '').trim();
  if (/^boolean$/.test(t)) return { values: [false, true] };
  const values = literalUnion(t);
  return values ? { values } : null;
}

/**
 * A component's Props frontmatter → its finite axes, in declaration order.
 * Accepts a full .astro source (fences stripped) or a bare frontmatter body.
 * Returns `{ name, label, values }[]` — empty when there are no finite axes.
 */
export function finiteAxesFromSource(source) {
  const fence = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fence ? fence[1] : source;
  const block = fm.match(/(?:interface\s+Props|type\s+Props\s*=)\s*\{([\s\S]*?)\n\}/);
  if (!block) return [];
  const axes = [];
  let pending = '';
  for (const line of block[1].split('\n')) {
    if (/^\s*(\/\*|\*|\/\/)/.test(line)) { pending += ` ${line}`; continue; }
    const m = line.match(/^\s*(\w+)\??\s*:\s*(.+?);?\s*$/);
    if (!m) { pending = ''; continue; }
    const [, name, type] = m;
    const label = pending.match(/@label\s+([^@*]+)/);
    const hidden = /@hidden\b/.test(pending);
    pending = '';
    if (hidden || isHidden(name)) continue;
    const control = finiteControl(type);
    if (!control) continue;
    axes.push({ name, label: label ? label[1].trim() : humanize(name), values: control.values });
  }
  return axes;
}

/**
 * A parsed manifest (app/src/core/manifest/types.ts `Manifest`) → finite axes.
 * Boolean and enum controls are the finite axes; everything else is ignored.
 */
export function finiteAxes(manifest) {
  const axes = [];
  for (const p of manifest?.props ?? []) {
    if (p.control?.kind === 'boolean') {
      axes.push({ name: p.name, label: p.label ?? humanize(p.name), values: [false, true] });
    } else if (p.control?.kind === 'enum') {
      axes.push({ name: p.name, label: p.label ?? humanize(p.name), values: p.control.values ?? [] });
    }
  }
  return axes;
}

/**
 * Axes → every configuration, as a cartesian product. Last axis varies
 * fastest. Each entry is `{ [axisName]: value }`. Zero axes → `[{}]`.
 */
export function enumerateConfigurations(axes) {
  let configs = [{}];
  for (const axis of axes) {
    const next = [];
    for (const cfg of configs) {
      for (const value of axis.values) next.push({ ...cfg, [axis.name]: value });
    }
    configs = next;
  }
  return configs;
}

/** First axis is columns, second is rows, the rest make labeled sections. */
export function boardLayout(axes) {
  const count = axes.reduce((n, a) => n * (a.values.length || 1), 1);
  return { columns: axes[0] ?? null, rows: axes[1] ?? null, sections: axes.slice(2), count };
}

/** Editor scenery label for one axis value: booleans read On/Off. */
export function formatValue(value) {
  if (value === true) return 'On';
  if (value === false) return 'Off';
  return String(value);
}

/**
 * Components that keep today's single view (brief: layouts, blog cards, slots
 * and system components). Returns the reason string, or null when the board
 * may open. `file` is the project-relative path (`src/components/Button.astro`).
 */
export function boardSkipReason(source, file = '') {
  if (/(^|\/)src\/(layouts|pages)\//.test(file)) return 'layout';
  if (/(^|\/)sq\//.test(file) || /(^|\/)Sq[A-Z]/.test(file)) return 'system';
  const fence = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const frontmatter = fence ? fence[1] : '';
  const body = fence ? source.slice(fence[0].length) : source;
  if (/<slot[\s/>]/.test(body)) return 'slot';
  if (/CollectionEntry\s*</.test(frontmatter)) return 'collection';
  return null;
}

/** Convenience: a parsed manifest → the whole board descriptor. */
export function variantBoard(manifest) {
  const axes = finiteAxes(manifest);
  return { axes, configurations: enumerateConfigurations(axes), ...boardLayout(axes) };
}
