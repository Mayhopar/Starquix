// One capture width per editor breakpoint (app/src/store/types.ts BREAKPOINTS): classes land on the breakpoint where
// the site changes. An Elementor site switches to tablet at mobileMax+1 and to desktop at tabletMax+1, so md and lg are
// sampled there. shortcut: Elementor's extra breakpoints (mobile extra, laptop, widescreen) are not read.
const EDITOR = [['base', 375], ['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]];

export function captureRanges({ mobileMax, tabletMax } = {}) {
  const elementor = mobileMax >= 640 && mobileMax < tabletMax && tabletMax < 1280;
  return EDITOR.map(([bp, width]) => ({
    bp, width: !elementor ? width : bp === 'md' ? mobileMax + 1 : bp === 'lg' ? tabletMax + 1 : width,
  }));
}
