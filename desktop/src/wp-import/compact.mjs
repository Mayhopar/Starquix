// Capture samples → IR: a property stays only where it differs from the UA default (inherited ones: from the parent)
// at some sample. A prop whose UA value depends on the context (uaSets: an inherited prop the UA sets on the element
// itself — a[href] colour, h1 size, strong weight — or a font-relative one — p margin 1em) always stays: the emitted
// element gets that UA rule too, so a value that equals the probe's can still differ in place.
// box-sizing always stays: the editor decides site-wide whether border-box is the default. A prop whose UA value is
// the text colour (followsColor) stays only where it differs from this node's colour.
// Nodes hidden at every sample go, with their subtree — unless a hover shows them (a submenu) or a probed click did
// (`revealed`: a menu's panel, an FAQ's answer — kept hidden: no script opens them in the copy, but the content is
// there). shortcut: hidden content no probe opened (slides 2+, tabs behind unprobed controls) is dropped.
// `hover`: per sample, what differs under the pointer as [node, prop index, value, the node whose hover it waits for]
// (extract.mjs hoverLooks); `transitions`: [node, its computed transition]. → each node's `hover` and `transition`.
export function compact({ nodes, defaults, uaSets = {}, followsColor = [], perWidth, props, inherited, hover = [], transitions = [], revealed = [] }) {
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
  const WRAPPER = { s: {}, w: 0, h: 0 }, GONE = { s: { [di]: 'none' }, w: 0, h: 0 }; // GONE: never in the page by itself
  const at = (s, i) => perWidth[s][i] ?? (live[s][i] ? WRAPPER : perWidth.find(p => p[i])?.[i] ?? GONE);
  // A sample holds only what differs from the node's UA default: the rest is that default.
  const val = (s, i, k) => {
    if (wrapper(s, i)) return k === di ? 'contents' : inh.has(props[k]) && nodes[i].parent >= 0 ? val(s, nodes[i].parent, k) : defaults[nodes[i].ua ?? nodes[i].tag]?.[props[k]];
    return at(s, i).s[k] ?? defaults[nodes[i].ua ?? nodes[i].tag]?.[props[k]];
  };
  // A dialog closed at every width (a consent preference centre, a popup) goes too: without the page's scripts it can't open.
  const vi = props.indexOf('visibility'), oi = props.indexOf('opacity');
  const closed = (s, i) => val(s, i, di) === 'none' || val(s, i, vi) === 'hidden' || val(s, i, oi) === '0';
  // node → the node whose hover it waits for → prop → its value per sample (null: as at rest). A value the node only
  // inherits (its parent has the same look, at rest and hovered) is the parent's look, not its own.
  const looks = nodes.map(() => new Map());
  const hovered = hover.map(sample => new Map(sample.map(([i, k, v]) => [`${i} ${k}`, v])));
  const under = (s, i, k) => hovered[s].get(`${i} ${k}`) ?? val(s, i, k);
  hover.forEach((sample, s) => {
    for (const [i, k, v, by] of sample) {
      const parent = nodes[i]?.parent ?? -1;
      if (!nodes[i] || v === val(s, i, k) || (inh.has(props[k]) && parent >= 0 && v === under(s, parent, k) && val(s, i, k) === val(s, parent, k))) continue;
      const style = looks[i].get(by) ?? looks[i].set(by, {}).get(by);
      (style[props[k]] ??= perWidth.map(() => null))[s] = v;
    }
  });
  const shown = i => [...looks[i].values()].some(style => style.display?.some(v => v !== null && v !== 'none'));
  const moving = new Map(transitions.filter(([, text]) => /(^|[\s,])(?!0m?s\b)[\d.]+m?s\b/.test(text)));
  const opened = new Set(revealed);
  const hidden = [];
  nodes.forEach((node, i) => {
    hidden[i] = (node.parent >= 0 && hidden[node.parent]) || !live.some(has => has[i]) || (perWidth.every((_, s) => val(s, i, di) === 'none') && !shown(i) && !opened.has(i))
      || (/^(alert)?dialog$/.test(node.attrs.role ?? '') && perWidth.every((_, s) => closed(s, i)));
  });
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
    const mine = [...looks[i]].filter(([by]) => !hidden[by]).map(([by, look]) => ({ by, style: look }));
    return {
      tag: node.tag, ...(node.ua ? { ua: node.ua } : {}), parent: node.parent, attrs: node.attrs, ...(node.raw ? { raw: node.raw } : {}),
      children: node.children.filter(c => typeof c === 'string' || !hidden[c]),
      style,
      box: samples.map(x => [x.w, x.h]),
      ...(mine.length ? { hover: mine, ...(moving.has(i) ? { transition: moving.get(i) } : {}) } : {}),
    };
  });
}
