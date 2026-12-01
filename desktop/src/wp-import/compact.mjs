// Capture samples → IR: a property stays only where it differs from the UA default (inherited ones: from the parent)
// at some sample. A prop whose UA value depends on the context (uaSets: an inherited prop the UA sets on the element
// itself — a[href] colour, h1 size, strong weight — or a font-relative one — p margin 1em) always stays: the emitted
// element gets that UA rule too, so a value that equals the probe's can still differ in place.
// box-sizing always stays: the editor decides site-wide whether border-box is the default. A prop whose UA value is
// the text colour (followsColor) stays only where it differs from this node's colour.
// Nodes hidden at every sample go, with their subtree — unless a look shows them (a hover's submenu, a menu's panel or
// an FAQ's answer that a click opens) or a probed click that the copy can't replay did (`revealed`: kept hidden — the
// content is there). shortcut: hidden content no probe opened (slides 2+, tabs behind unprobed controls) is dropped.
// `hover`: per sample, what differs under the pointer as [node, prop index, value, the node whose hover it waits for]
// (extract.mjs hoverLooks); `open`: the same after a click on a control, the last number being the control (behavior.mjs
// openLooks; growth ledger, L); `controls`: [control, { pick, back }]; `transitions`: [node, its computed transition].
// `tracks`: [a slider's row, { loop, auto }] (tracks.mjs); `turns`: [a control, what it turns its track to].
// → each node's `hover`, `open`, `control`, `transition`, `track` and `turns`.
/** A sample of a node that is not in the page at that width. */
export const gone = props => ({ s: { [props.indexOf('display')]: 'none' }, w: 0, h: 0 });

export function compact({ nodes, defaults, uaSets = {}, followsColor = [], perWidth, props, inherited, hover = [], open = [], controls = [], transitions = [], revealed = [], tracks = [], turns = [] }) {
  const ci = props.indexOf('color');
  const follows = new Set(followsColor);
  const inh = new Set(inherited);
  // A node a script took out at some width while its content stayed (a pin wrapper, unpinned at mobile) is a box-less
  // wrapper there (display: contents); one gone with its content (re-rendered on resize) keeps its look from a width
  // that had it. Children come after their parent in the numbering, so one pass from the end finds what's in the page.
  const live = perWidth.map(sample => {
    const has = nodes.map((_, i) => !!sample[i]);
    for (let i = nodes.length - 1; i > 0; i--) if (has[i] && nodes[i].parent >= 0) has[nodes[i].parent] = true;
    return has;
  });
  const wrapper = (s, i) => !perWidth[s][i] && live[s][i];
  const di = props.indexOf('display');
  const WRAPPER = { s: {}, w: 0, h: 0 }, GONE = gone(props); // GONE: never in the page by itself
  const at = (s, i) => perWidth[s][i] ?? (live[s][i] ? WRAPPER : perWidth.find(p => p[i])?.[i] ?? GONE);
  // A sample holds only what differs from the node's UA default: the rest is that default.
  const val = (s, i, k) => {
    if (wrapper(s, i)) return k === di ? 'contents' : inh.has(props[k]) && nodes[i].parent >= 0 ? val(s, nodes[i].parent, k) : defaults[nodes[i].ua ?? nodes[i].tag]?.[props[k]];
    return at(s, i).s[k] ?? defaults[nodes[i].ua ?? nodes[i].tag]?.[props[k]];
  };
  // A dialog closed at every width (a consent preference centre, a popup) goes too: without the page's scripts it can't open.
  const vi = props.indexOf('visibility'), oi = props.indexOf('opacity');
  const closed = (s, i) => val(s, i, di) === 'none' || val(s, i, vi) === 'hidden' || val(s, i, oi) === '0';
  // node → the node it waits for → prop → its value per sample (null: as at rest). A value the node only inherits (its
  // parent has the same look, at rest and then) is the parent's look, not its own; one that only follows the text
  // colour, at rest and then (a border's, an underline's: nobody set it), is the colour's — a control that recolours a
  // page had every part's borders and underline as looks of their own. `each`: a look per waited-for node (two
  // controls may change one part); under the pointer every rule is on at once.
  const gather = (samples, each) => {
    const looks = nodes.map(() => new Map());
    const key = (i, k, by) => (each ? `${by} ${i} ${k}` : `${i} ${k}`);
    const then = samples.map(sample => new Map(sample.map(([i, k, v, by]) => [key(i, k, by), v])));
    samples.forEach((sample, s) => {
      for (const [i, k, v, by] of sample) {
        const parent = nodes[i]?.parent ?? -1;
        const under = (node, prop) => then[s].get(key(node, prop, by)) ?? val(s, node, prop); // its value in this look
        if (!nodes[i] || v === val(s, i, k)) continue;
        if (inh.has(props[k]) && parent >= 0 && val(s, i, k) === val(s, parent, k) && v === under(parent, k)) continue;
        if (follows.has(props[k]) && val(s, i, k) === val(s, i, ci) && v === under(i, ci)) continue;
        const style = looks[i].get(by) ?? looks[i].set(by, {}).get(by);
        (style[props[k]] ??= perWidth.map(() => null))[s] = v;
      }
    });
    return looks;
  };
  const looks = gather(hover, false), opens = gather(open, true);
  // A look that changes whether the part shows: such a part is in the copy though it is hidden at rest.
  const shows = (i, ps) => [looks[i], opens[i]].some(m => [...m.values()].some(style => ps.some(p => style[p]?.some(v => v !== null))));
  const moving = new Map(transitions.filter(([, text]) => /(^|[\s,])(?!0m?s\b)[\d.]+m?s\b/.test(text)));
  const keptHidden = new Set(revealed);
  const hidden = [];
  nodes.forEach((node, i) => {
    hidden[i] = (node.parent >= 0 && hidden[node.parent]) || !live.some(has => has[i])
      || (perWidth.every((_, s) => val(s, i, di) === 'none') && !shows(i, ['display']) && !keptHidden.has(i))
      || (/^(alert)?dialog$/.test(node.attrs.role ?? '') && perWidth.every((_, s) => closed(s, i)) && !shows(i, ['display', 'visibility', 'opacity']));
  });
  const kept = m => [...m].filter(([by]) => !hidden[by]).map(([by, look]) => ({ by, style: look }));
  const waited = new Set(nodes.flatMap((_, i) => (hidden[i] ? [] : [...opens[i].keys()])));
  const how = new Map(controls), rows = new Map(tracks), turning = new Map(turns);
  return nodes.map((node, i) => {
    if (hidden[i]) return null;
    const samples = perWidth.map((_, s) => at(s, i));
    const style = {};
    const key = node.ua ?? node.tag;
    props.forEach((p, k) => {
      const vals = samples.map((_, s) => val(s, i, k));
      const uaSet = uaSets[key]?.includes(p);
      // A prop that follows the text colour is default where it equals this node's colour.
      const ref = s => (follows.has(p) ? val(s, i, ci) : inh.has(p) && node.parent >= 0 ? val(s, node.parent, k) : defaults[key]?.[p]);
      if (p === 'box-sizing' || uaSet || vals.some((v, s) => v !== ref(s))) style[p] = vals;
    });
    const hovered = kept(looks[i]), whenOpen = kept(opens[i]);
    const control = waited.has(i) ? how.get(i) : undefined;
    return {
      tag: node.tag, ...(node.ua ? { ua: node.ua } : {}), parent: node.parent, attrs: node.attrs, ...(node.raw ? { raw: node.raw } : {}),
      children: node.children.filter(c => typeof c === 'string' || !hidden[c]),
      style,
      box: samples.map(x => [x.w, x.h]),
      ...(hovered.length ? { hover: hovered } : {}), ...(whenOpen.length ? { open: whenOpen } : {}),
      ...((hovered.length || whenOpen.length) && moving.has(i) ? { transition: moving.get(i) } : {}),
      // A control: something in the copy waits for it. `back`: the control that puts its pick back (when the copy has it).
      ...(control ? { control: { pick: !!control.pick, ...(nodes[control.back] && !hidden[control.back] ? { back: control.back } : {}) } } : {}),
      ...(rows.has(i) ? { track: rows.get(i) } : {}), ...(turning.has(i) ? { turns: turning.get(i) } : {}),
    };
  });
}
