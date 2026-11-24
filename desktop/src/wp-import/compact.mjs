// Capture samples → IR: a property stays only where it differs from the UA default (inherited ones: from the parent)
// at some sample. box-sizing always stays: the editor decides site-wide whether border-box is the default.
// Nodes hidden at every sample go, with their subtree. shortcut: hidden content (closed tabs, slides 2+) is dropped;
// the interactive report (#13) needs it.
export function compact({ nodes, defaults, perWidth, props, inherited, always = ['box-sizing'] }) {
  const inh = new Set(inherited);
  const at = (s, i) => perWidth[s][i] ?? perWidth[0][i];
  const di = props.indexOf('display');
  const hidden = [];
  nodes.forEach((node, i) => {
    hidden[i] = (node.parent >= 0 && hidden[node.parent]) || !at(0, i) || perWidth.every((_, s) => at(s, i).v[di] === 'none');
  });
  return nodes.map((node, i) => {
    if (hidden[i]) return null;
    const samples = perWidth.map((_, s) => at(s, i));
    const style = {};
    props.forEach((p, k) => {
      const vals = samples.map(x => x.v[k]);
      const ref = s => (inh.has(p) && node.parent >= 0 ? at(s, node.parent).v[k] : defaults[node.tag]?.[p]);
      if (always.includes(p) || vals.some((v, s) => v !== ref(s))) style[p] = vals;
    });
    return {
      tag: node.tag, parent: node.parent, attrs: node.attrs, ...(node.raw ? { raw: node.raw } : {}),
      children: node.children.filter(c => typeof c === 'string' || !hidden[c]),
      style,
      box: samples.map(x => [x.w, x.h]),
      pcw: samples.map((x, s) => (node.parent >= 0 ? at(s, node.parent).cw : x.w)),
    };
  });
}
