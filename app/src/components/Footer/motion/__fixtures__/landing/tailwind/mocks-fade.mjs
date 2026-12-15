// Tailwind theme part for the mocks-fade area (EditorMockFade.astro). Keyframes, animations and addBase() plugins only.
// Converted from editor-mock.css on 2026-12-12. Names start with fade- so they cannot clash with another area.
// The @keyframes are also written once at the top level by addBase: Tailwind nests a keyframes block inside the
// @container rule of the class that uses it, and a browser may not read @keyframes there.
const keyframes = {
  "fade-caret-blink": {
    "50%": {"opacity": "0"}
  },
  "fade-c1-agent": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "36.407%": {"opacity": "0", "visibility": "hidden"},
    "36.417%": {"opacity": "1", "visibility": "visible"},
    "49.74%": {"opacity": "1", "visibility": "visible"},
    "49.75%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c1-agent2": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "49.74%": {"opacity": "0", "visibility": "hidden"},
    "49.75%": {"opacity": "1", "visibility": "visible"},
    "83.073%": {"opacity": "1", "visibility": "visible"},
    "83.083%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c1-busy": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "26.407%": {"opacity": "0", "visibility": "hidden"},
    "26.417%": {"opacity": "1", "visibility": "visible"},
    "54.74%": {"opacity": "1", "visibility": "visible"},
    "54.75%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c1-call1a": {
    "0%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "30.573%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "30.583%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "36.407%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "36.417%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "100%": {"opacity": "0", "visibility": "hidden", "max-height": "0"}
  },
  "fade-c1-call1b": {
    "0%": {"max-height": "0"},
    "36.407%": {"max-height": "0"},
    "36.417%": {"max-height": "28px"},
    "100%": {"max-height": "28px"}
  },
  "fade-c1-call2a": {
    "0%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "41.407%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "41.417%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "49.74%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "49.75%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "100%": {"opacity": "0", "visibility": "hidden", "max-height": "0"}
  },
  "fade-c1-call2b": {
    "0%": {"max-height": "0"},
    "49.74%": {"max-height": "0"},
    "49.75%": {"max-height": "28px"},
    "100%": {"max-height": "28px"}
  },
  "fade-c1-chev": {
    "0%": {"color": "var(--sqm-text)"},
    "26.407%": {"color": "var(--sqm-text)"},
    "26.417%": {"color": "var(--sqm-term-dim)"},
    "54.74%": {"color": "var(--sqm-term-dim)"},
    "54.75%": {"color": "var(--sqm-text)"},
    "100%": {"color": "var(--sqm-text)"}
  },
  "fade-c1-echo": {
    "0%": {"max-height": "0"},
    "26.407%": {"max-height": "0"},
    "26.417%": {"max-height": "28px"},
    "100%": {"max-height": "28px"}
  },
  "fade-c1-idle": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "26.407%": {"opacity": "1", "visibility": "visible"},
    "26.417%": {"opacity": "0", "visibility": "hidden"},
    "54.74%": {"opacity": "0", "visibility": "hidden"},
    "54.75%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c1-land": {
    "0%": {"--sqm-land": "0", "--sqm-img": "0"},
    "36.417%": {"--sqm-land": "0", "--sqm-img": "0", "animation-timing-function": "ease-out"},
    "40.583%": {"--sqm-land": "1", "--sqm-img": "0"},
    "49.75%": {"--sqm-land": "1", "--sqm-img": "0", "animation-timing-function": "ease-out"},
    "53.917%": {"--sqm-land": "1", "--sqm-img": "1"},
    "100%": {"--sqm-land": "1", "--sqm-img": "1"}
  },
  "fade-c1-lapse": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "26.407%": {"opacity": "0", "visibility": "hidden"},
    "26.417%": {"opacity": "1", "visibility": "visible"},
    "54.74%": {"opacity": "1", "visibility": "visible"},
    "54.75%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c1-mcp": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "36.407%": {"opacity": "1", "visibility": "visible"},
    "36.417%": {"opacity": "0", "visibility": "hidden"},
    "83.073%": {"opacity": "0", "visibility": "hidden"},
    "83.083%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c1-ring": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "36.407%": {"opacity": "0", "visibility": "hidden"},
    "36.417%": {"opacity": "1", "visibility": "visible"},
    "83.073%": {"opacity": "1", "visibility": "visible"},
    "83.083%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c1-said": {
    "0%": {"max-height": "0"},
    "54.74%": {"max-height": "0"},
    "54.75%": {"max-height": "28px"},
    "100%": {"max-height": "28px"}
  },
  "fade-c1-spin1": {
    "0%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "26.407%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "26.417%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "30.573%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "30.583%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "100%": {"opacity": "0", "visibility": "hidden", "max-height": "0"}
  },
  "fade-c1-spin2": {
    "0%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "30.573%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "30.583%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "54.74%": {"opacity": "1", "visibility": "visible", "max-height": "28px"},
    "54.75%": {"opacity": "0", "visibility": "hidden", "max-height": "0"},
    "100%": {"opacity": "0", "visibility": "hidden", "max-height": "0"}
  },
  "fade-c1-typed": {
    "0%": {"--sqm-n": "0"},
    "2.5%": {"--sqm-n": "0", "animation-timing-function": "linear"},
    "9.333%": {"--sqm-n": "27"},
    "11.417%": {"--sqm-n": "27", "animation-timing-function": "linear"},
    "24.75%": {"--sqm-n": "83"},
    "26.407%": {"--sqm-n": "83"},
    "26.417%": {"--sqm-n": "0"},
    "100%": {"--sqm-n": "0"}
  },
  "fade-c2-caret": {
    "0%": {"visibility": "hidden"},
    "17.768%": {"visibility": "hidden"},
    "17.778%": {"visibility": "visible"},
    "39.768%": {"visibility": "visible"},
    "39.778%": {"visibility": "hidden"},
    "100%": {"visibility": "hidden"}
  },
  "fade-c2-codenew": {
    "0%": {"max-height": "0"},
    "39.768%": {"max-height": "0"},
    "39.778%": {"max-height": "26px"},
    "100%": {"max-height": "26px"}
  },
  "fade-c2-codeold": {
    "0%": {"--sqm-on": "0"},
    "39.768%": {"--sqm-on": "0"},
    "39.778%": {"--sqm-on": "1"},
    "100%": {"--sqm-on": "1"}
  },
  "fade-c2-cursor": {
    "0%": {"translate": "760px 640px", "opacity": "1"},
    "3.333%": {"translate": "760px 640px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "11.111%": {"translate": "420px 196px", "opacity": "1"},
    "50.889%": {"translate": "420px 196px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "57.556%": {"translate": "290px 600px", "opacity": "1"},
    "100%": {"translate": "290px 600px", "opacity": "1"}
  },
  "fade-c2-design": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "11.101%": {"opacity": "0", "visibility": "hidden"},
    "11.111%": {"opacity": "1", "visibility": "visible"},
    "48.657%": {"opacity": "1", "visibility": "visible"},
    "48.667%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c2-link": {
    "0%": {"max-height": "52px"},
    "17.768%": {"max-height": "52px"},
    "17.778%": {"max-height": "0"},
    "39.768%": {"max-height": "0"},
    "39.778%": {"max-height": "52px"},
    "100%": {"max-height": "52px"}
  },
  "fade-c2-new": {
    "0%": {"opacity": "0", "visibility": "hidden", "--sqm-n": "0"},
    "17.768%": {"opacity": "0", "visibility": "hidden", "--sqm-n": "0"},
    "17.778%": {"opacity": "1", "visibility": "visible", "--sqm-n": "0", "animation-timing-function": "linear"},
    "35.333%": {"opacity": "1", "visibility": "visible", "--sqm-n": "19"},
    "100%": {"opacity": "1", "visibility": "visible", "--sqm-n": "19"}
  },
  "fade-c2-old": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "17.768%": {"opacity": "1", "visibility": "visible"},
    "17.778%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c2-ripple": {
    "0%": {"scale": "1", "opacity": "0"},
    "11.101%": {"scale": "1", "opacity": "0"},
    "11.111%": {"scale": "0.297", "opacity": "0.75", "animation-timing-function": "ease-out"},
    "15.556%": {"scale": "1", "opacity": "0"},
    "100%": {"scale": "1", "opacity": "0"}
  },
  "fade-c2-row": {
    "0%": {"--sqm-on": "0"},
    "11.101%": {"--sqm-on": "0"},
    "11.111%": {"--sqm-on": "1"},
    "48.657%": {"--sqm-on": "1"},
    "48.667%": {"--sqm-on": "0"},
    "100%": {"--sqm-on": "0"}
  },
  "fade-c2-sel": {
    "0%": {"--sqm-on": "0"},
    "11.101%": {"--sqm-on": "0"},
    "11.111%": {"--sqm-on": "1"},
    "48.657%": {"--sqm-on": "1"},
    "48.667%": {"--sqm-on": "0"},
    "100%": {"--sqm-on": "0"}
  },
  "fade-c2-seltext": {
    "0%": {"--sqm-on": "0"},
    "11.101%": {"--sqm-on": "0"},
    "11.111%": {"--sqm-on": "1"},
    "17.768%": {"--sqm-on": "1"},
    "17.778%": {"--sqm-on": "0"},
    "100%": {"--sqm-on": "0"}
  },
  "fade-c2-styles": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "11.101%": {"opacity": "1", "visibility": "visible"},
    "11.111%": {"opacity": "0", "visibility": "hidden"},
    "48.657%": {"opacity": "0", "visibility": "hidden"},
    "48.667%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-browser": {
    "0%": {"opacity": "0", "visibility": "hidden", "scale": "0.97"},
    "45.704%": {"opacity": "0", "visibility": "hidden", "scale": "0.97"},
    "45.714%": {"opacity": "0", "visibility": "visible", "scale": "0.97", "animation-timing-function": "cubic-bezier(0.22, 1, 0.36, 1)"},
    "48.214%": {"opacity": "1", "visibility": "visible", "scale": "1"},
    "100%": {"opacity": "1", "visibility": "visible", "scale": "1"}
  },
  "fade-c3-cursor": {
    "0%": {"translate": "290px 600px", "opacity": "1"},
    "2.143%": {"translate": "290px 600px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "6.071%": {"translate": "685px 729px", "opacity": "1"},
    "10%": {"translate": "685px 729px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "13.214%": {"translate": "657.5px 688px", "opacity": "1"},
    "16.429%": {"translate": "657.5px 688px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "21.071%": {"translate": "855.5px 567px", "opacity": "1"},
    "39.286%": {"translate": "855.5px 567px", "opacity": "1", "animation-timing-function": "cubic-bezier(0.65, 0, 0.35, 1)"},
    "43.571%": {"translate": "911px 276px", "opacity": "1"},
    "45.704%": {"translate": "911px 276px", "opacity": "1"},
    "45.714%": {"translate": "911px 276px", "opacity": "0"},
    "100%": {"translate": "911px 276px", "opacity": "0"}
  },
  "fade-c3-design": {
    "0%": {"--sqm-on": "1"},
    "6.776%": {"--sqm-on": "1"},
    "6.786%": {"--sqm-on": "0"},
    "100%": {"--sqm-on": "0"}
  },
  "fade-c3-going": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "36.419%": {"opacity": "1", "visibility": "visible"},
    "36.429%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c3-helper": {
    "0%": {"max-height": "20px"},
    "36.419%": {"max-height": "20px"},
    "36.429%": {"max-height": "0"},
    "100%": {"max-height": "0"}
  },
  "fade-c3-hover": {
    "0%": {"--sqm-on": "0"},
    "13.204%": {"--sqm-on": "0"},
    "13.214%": {"--sqm-on": "1"},
    "14.276%": {"--sqm-on": "1"},
    "14.286%": {"--sqm-on": "0"},
    "100%": {"--sqm-on": "0"}
  },
  "fade-c3-label": {
    "0%": {"opacity": "1", "visibility": "visible", "background-color": "var(--sqm-primary)"},
    "21.061%": {"opacity": "1", "visibility": "visible", "background-color": "var(--sqm-primary)"},
    "21.071%": {"opacity": "1", "visibility": "visible", "background-color": "var(--sqm-primary-hover)"},
    "22.133%": {"opacity": "1", "visibility": "visible", "background-color": "var(--sqm-primary-hover)"},
    "22.143%": {"opacity": "0", "visibility": "hidden", "background-color": "var(--sqm-primary-hover)"},
    "100%": {"opacity": "0", "visibility": "hidden", "background-color": "var(--sqm-primary-hover)"}
  },
  "fade-c3-lapse": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "22.133%": {"opacity": "0", "visibility": "hidden"},
    "22.143%": {"opacity": "1", "visibility": "visible"},
    "36.419%": {"opacity": "1", "visibility": "visible"},
    "36.429%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c3-link": {
    "0%": {"opacity": "0", "visibility": "hidden", "background-color": "transparent"},
    "36.419%": {"opacity": "0", "visibility": "hidden", "background-color": "transparent"},
    "36.429%": {"opacity": "1", "visibility": "visible", "background-color": "transparent"},
    "43.561%": {"opacity": "1", "visibility": "visible", "background-color": "transparent"},
    "43.571%": {"opacity": "1", "visibility": "visible", "background-color": "color-mix(in oklab, var(--sqm-text-secondary) 50%, transparent)"},
    "45.704%": {"opacity": "1", "visibility": "visible", "background-color": "color-mix(in oklab, var(--sqm-text-secondary) 50%, transparent)"},
    "45.714%": {"opacity": "1", "visibility": "visible", "background-color": "transparent"},
    "100%": {"opacity": "1", "visibility": "visible", "background-color": "transparent"}
  },
  "fade-c3-live": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "36.419%": {"opacity": "0", "visibility": "hidden"},
    "36.429%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-modal": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "14.276%": {"opacity": "0", "visibility": "hidden"},
    "14.286%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-panel": {
    "0%": {"width": "339px"},
    "7.5%": {"width": "339px", "animation-timing-function": "cubic-bezier(0.32, 0.72, 0, 1)"},
    "9.286%": {"width": "202px"},
    "100%": {"width": "202px"}
  },
  "fade-c3-puba": {
    "0%": {"opacity": "1", "visibility": "visible"},
    "30.704%": {"opacity": "1", "visibility": "visible"},
    "30.714%": {"opacity": "0", "visibility": "hidden"},
    "100%": {"opacity": "0", "visibility": "hidden"}
  },
  "fade-c3-pubb": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "30.704%": {"opacity": "0", "visibility": "hidden"},
    "30.714%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-ripple": {
    "0%": {"scale": "1", "opacity": "0"},
    "6.776%": {"scale": "1", "opacity": "0"},
    "6.786%": {"scale": "0.297", "opacity": "0.75", "animation-timing-function": "ease-out"},
    "9.643%": {"scale": "1", "opacity": "0"},
    "14.276%": {"scale": "1", "opacity": "0"},
    "14.286%": {"scale": "0.297", "opacity": "0.75", "animation-timing-function": "ease-out"},
    "17.143%": {"scale": "1", "opacity": "0"},
    "22.133%": {"scale": "1", "opacity": "0"},
    "22.143%": {"scale": "0.297", "opacity": "0.75", "animation-timing-function": "ease-out"},
    "25%": {"scale": "1", "opacity": "0"},
    "44.99%": {"scale": "1", "opacity": "0"},
    "45%": {"scale": "0.297", "opacity": "0.75", "animation-timing-function": "ease-out"},
    "47.857%": {"scale": "1", "opacity": "0"},
    "100%": {"scale": "1", "opacity": "0"}
  },
  "fade-c3-rows": {
    "0%": {"--sqm-on": "0"},
    "22.133%": {"--sqm-on": "0"},
    "22.143%": {"--sqm-on": "1"},
    "100%": {"--sqm-on": "1"}
  },
  "fade-c3-scroll": {
    "0%": {"translate": "0 0"},
    "55%": {"translate": "0 0", "animation-timing-function": "cubic-bezier(0.22, 1, 0.36, 1)"},
    "59.286%": {"translate": "0 -945px"},
    "63.571%": {"translate": "0 -945px", "animation-timing-function": "cubic-bezier(0.22, 1, 0.36, 1)"},
    "67.857%": {"translate": "0 -1890px"},
    "73.571%": {"translate": "0 -1890px", "animation-timing-function": "cubic-bezier(0.22, 1, 0.36, 1)"},
    "77.857%": {"translate": "0 -3040px"},
    "100%": {"translate": "0 -3040px"}
  },
  "fade-c3-setbar": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "7.49%": {"opacity": "0", "visibility": "hidden"},
    "7.5%": {"opacity": "0", "visibility": "visible", "animation-timing-function": "linear"},
    "9.286%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-settings": {
    "0%": {"--sqm-on": "0"},
    "6.776%": {"--sqm-on": "0"},
    "6.786%": {"--sqm-on": "1"},
    "100%": {"--sqm-on": "1"}
  },
  "fade-c3-spinner": {
    "0%": {"opacity": "0", "visibility": "hidden", "width": "0"},
    "22.133%": {"opacity": "0", "visibility": "hidden", "width": "0"},
    "22.143%": {"opacity": "1", "visibility": "visible", "width": "191.5px"},
    "100%": {"opacity": "1", "visibility": "visible", "width": "191.5px"}
  },
  "fade-c3-status": {
    "0%": {"opacity": "0", "visibility": "hidden"},
    "22.133%": {"opacity": "0", "visibility": "hidden"},
    "22.143%": {"opacity": "1", "visibility": "visible"},
    "100%": {"opacity": "1", "visibility": "visible"}
  },
  "fade-c3-tools": {
    "0%": {"opacity": "1", "visibility": "visible", "filter": "blur(0px)"},
    "6.786%": {"opacity": "1", "visibility": "visible", "filter": "blur(0px)", "animation-timing-function": "linear"},
    "7.5%": {"opacity": "0", "visibility": "hidden", "filter": "blur(8px)"},
    "100%": {"opacity": "0", "visibility": "hidden", "filter": "blur(8px)"}
  },
  "fade-scene": {
    "0%": {"height": "0"},
    "8%": {"height": "10px"},
    "33.3%": {"height": "20px"},
    "66.6%, 100%": {"height": "30px"}
  },
  "fade-glow-spin": {
    "to": {"--sqm-angle": "360deg"}
  },
  "fade-pub-spin": {
    "to": {"rotate": "360deg"}
  },
  "fade-term-pulse": {
    "50%": {"opacity": "0.5"}
  }
};
const animation = {
  "fade-scene": "fade-scene step-end both",
  "fade-c1-lapse": "fade-c1-lapse var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-land": "fade-c1-land var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-caret-blink": "fade-caret-blink 1s step-end infinite var(--sqm-play)",
  "fade-c1-ring": "fade-c1-ring var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-glow-spin": "fade-glow-spin 7s linear infinite var(--sqm-play)",
  "fade-c1-echo": "fade-c1-echo var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-call1a": "fade-c1-call1a var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-call1b": "fade-c1-call1b var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-call2a": "fade-c1-call2a var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-call2b": "fade-c1-call2b var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-said": "fade-c1-said var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-spin1": "fade-c1-spin1 var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-spin2": "fade-c1-spin2 var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-chev": "fade-c1-chev var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-typed": "fade-c1-typed var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-idle": "fade-c1-idle var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-busy": "fade-c1-busy var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-mcp": "fade-c1-mcp var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-term-pulse": "fade-term-pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite var(--sqm-play)",
  "fade-c1-agent": "fade-c1-agent var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c1-agent2": "fade-c1-agent2 var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-codeold": "fade-c2-codeold var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-codenew": "fade-c2-codenew var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-row": "fade-c2-row var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-old": "fade-c2-old var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-seltext": "fade-c2-seltext var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-new": "fade-c2-new var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-caret": "fade-c2-caret var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-sel": "fade-c2-sel var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-styles": "fade-c2-styles var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-design": "fade-c2-design var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-link": "fade-c2-link var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-cursor": "fade-c2-cursor var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c2-ripple": "fade-c2-ripple var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-lapse": "fade-c3-lapse var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-panel": "fade-c3-panel var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-tools": "fade-c3-tools var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-setbar": "fade-c3-setbar var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-hover": "fade-c3-hover var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-design": "fade-c3-design var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-settings": "fade-c3-settings var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-modal": "fade-c3-modal var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-puba": "fade-c3-puba var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-rows": "fade-c3-rows var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-status": "fade-c3-status var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-label": "fade-c3-label var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-spinner": "fade-c3-spinner var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-pub-spin": "fade-pub-spin 1s linear infinite var(--sqm-play)",
  "fade-c3-pubb": "fade-c3-pubb var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-going": "fade-c3-going var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-live": "fade-c3-live var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-link": "fade-c3-link var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-helper": "fade-c3-helper var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-cursor": "fade-c3-cursor var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-ripple": "fade-c3-ripple var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-browser": "fade-c3-browser var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)",
  "fade-c3-scroll": "fade-c3-scroll var(--sqm-dur, 10s) linear calc(var(--sqm-start, 0s) + var(--sqm-delay, 0s) - var(--sqm-seek)) infinite both var(--sqm-play)"
};
// @font-face for the mock's UI font, and the custom properties that must be typed so they animate or compute where declared.
const base = {
  "@font-face": {
    "font-family": "'SQM Inter'",
    "src": "url('/fonts/inter-latin-wght-normal.woff2') format('woff2')",
    "font-weight": "100 900",
    "font-style": "normal",
    "font-display": "swap"
  },
  "@property --sqm-angle": {
    "syntax": "'<angle>'",
    "inherits": "false",
    "initial-value": "0deg"
  },
  "@property --sqm-img": {
    "syntax": "'<number>'",
    "inherits": "true",
    "initial-value": "1"
  },
  "@property --sqm-k": {
    "syntax": "'<number>'",
    "inherits": "true",
    "initial-value": "1"
  },
  "@property --sqm-keep": {
    "syntax": "'<number>'",
    "inherits": "true",
    "initial-value": "0"
  },
  "@property --sqm-land": {
    "syntax": "'<number>'",
    "inherits": "true",
    "initial-value": "1"
  },
  "@property --sqm-n": {
    "syntax": "'<number>'",
    "inherits": "true",
    "initial-value": "999"
  }
};
const plugins = [
  ({ addBase }) => addBase({ ...base, ...Object.fromEntries(Object.entries(keyframes).map(([k, v]) => [`@keyframes ${k}`, v])) }),
];
export default { keyframes, animation, plugins };
