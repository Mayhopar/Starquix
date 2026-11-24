// WordPress ranges → editor breakpoints (app/src/store/types.ts: base 375, md 768, lg 1024). Two samples per
// range let the editor tell a % width from a fixed one.
// shortcut: ranges always land on base/md/lg; a custom Elementor breakpoint drifts to them — map to the nearest editor
// breakpoint if real sites need it.
export function captureRanges({ mobileMax = 767, tabletMax = 1024 } = {}) {
  if (!(mobileMax >= 320 && mobileMax < tabletMax && tabletMax < 1400)) ({ mobileMax, tabletMax } = { mobileMax: 767, tabletMax: 1024 });
  return [
    { bp: 'base', samples: [375, mobileMax] },
    { bp: 'md', samples: [mobileMax + 1, tabletMax] },
    { bp: 'lg', samples: [Math.max(tabletMax + 1, 1280), 1440] },
  ];
}
