// Capture samples → IR: a property stays only where it differs from the UA default (inherited ones: from the parent)
// at some sample. A prop whose UA value depends on the context (uaSets: an inherited prop the UA sets on the element
// itself — a[href] colour, h1 size, strong weight — or a font-relative one — p margin 1em) always stays: the emitted
// element gets that UA rule too, so a value that equals the probe's can still differ in place.
// box-sizing always stays: the editor decides site-wide whether border-box is the default. A prop whose UA value is
// the text colour (followsColor) stays only where it differs from this node's colour.
// Nodes hidden at every sample go, with their subtree. shortcut: hidden content (closed tabs, slides 2+) is dropped;
// the interactive report (#13) needs it.
export function compact({ nodes, defaults, uaSets = {}, followsColor = [], perWidth, props, inherited }) {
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
  const hidden = [];
  nodes.forEach((node, i) => {
    hidden[i] = (node.parent >= 0 && hidden[node.parent]) || !live.some(has => has[i]) || perWidth.every((_, s) => val(s, i, di) === 'none')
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
    return {
      tag: node.tag, ...(node.ua ? { ua: node.ua } : {}), parent: node.parent, attrs: node.attrs, ...(node.raw ? { raw: node.raw } : {}),
      children: node.children.filter(c => typeof c === 'string' || !hidden[c]),
      style,
      box: samples.map(x => [x.w, x.h]),
    };
  });
}
