// Tailwind theme part for the pages area. Keyframes, animations and addBase() plugins only.
// Was: styles/site-fonts.css, download-orbit.css, split-scroll.css, feature-scroll.css.

// The site's own fonts, served from public/fonts (web-licensed, owner 2026-11-18). Names match the pages' font stacks
// (font-["Suisse_Intl",...] and font-["KTF_Rublena",...]). swap = text shows at once in the fallback, then switches.
const font = (family, file, weight) => ({
  '@font-face': { fontFamily: `'${family}'`, src: `url('/fonts/${file}.woff2') format('woff2')`, fontWeight: weight, fontStyle: 'normal', fontDisplay: 'swap' },
});

export default {
  keyframes: {
    // Bottom download: the Starquix star orbits the button on a tilted oval. dl-a swings along the major axis (cos),
    // dl-b along the minor axis (sin, a quarter period ahead) and scales; dl-z puts the star behind / in front of the button.
    'dl-a': {
      from: { translate: 'calc(-1 * var(--dl-rx) * cos(var(--dl-tilt))) calc(-1 * var(--dl-rx) * sin(var(--dl-tilt)))' },
      to: { translate: 'calc(var(--dl-rx) * cos(var(--dl-tilt))) calc(var(--dl-rx) * sin(var(--dl-tilt)))' },
    },
    'dl-b': {
      from: { translate: 'calc(var(--dl-ry) * sin(var(--dl-tilt))) calc(-1 * var(--dl-ry) * cos(var(--dl-tilt)))', scale: '0.7' },
      to: { translate: 'calc(-1 * var(--dl-ry) * sin(var(--dl-tilt))) calc(var(--dl-ry) * cos(var(--dl-tilt)))', scale: '1.15' },
    },
    'dl-z': { '0%, 49.9%': { zIndex: '0' }, '50%, 100%': { zIndex: '2' } },
    // Home split (index.astro): the box shrinks from 12 to 9 columns and slides right / left / right; a text fades in beside it each time.
    'split-box': {
      '0%': { width: 'var(--split-cw)', translate: '-50% -50%' },
      '20%, 33.3%': { width: 'var(--split-w9)', translate: 'calc(-50% + var(--split-d)) -50%' },
      '53.3%, 66.6%': { width: 'var(--split-w9)', translate: 'calc(-50% - var(--split-d)) -50%' },
      '86.6%, 100%': { width: 'var(--split-w9)', translate: 'calc(-50% + var(--split-d)) -50%' },
    },
    'split-t1': { '0%, 8%': { opacity: '0' }, '20%, 33.3%': { opacity: '1' }, '42%, 100%': { opacity: '0' } },
    'split-t2': { '0%, 45%': { opacity: '0' }, '53.3%, 66.6%': { opacity: '1' }, '75%, 100%': { opacity: '0' } },
    'split-t3': { '0%, 78%': { opacity: '0' }, '86.6%, 100%': { opacity: '1' } },
    // The fade mock's scene cuts on the home page: each slide's fade fires as the box STARTS moving (0-20, 33.3-53.3, 66.6-86.6%).
    'sqm-fx-scene-early': { '0%': { height: '0' }, '8%': { height: '10px' }, '33.3%': { height: '20px' }, '66.6%, 100%': { height: '30px' } },
    // The pause switch shows once the box has left room for it.
    'split-pause-in': { '0%, 16%': { opacity: '0', visibility: 'hidden' }, '20%, 100%': { opacity: '1', visibility: 'visible' } },
    // Home feature list: the text of the card crossing the screen centre is lit (--feat-on 1), the others dim.
    'feat-on': { '0%, 100%': { '--feat-on': '0' }, '20%, 80%': { '--feat-on': '1' } },
    'feat-on-first': { '0%, 80%': { '--feat-on': '1' }, '100%': { '--feat-on': '0' } }, // lit until the 2nd card arrives
    'feat-on-last': { '0%': { '--feat-on': '0' }, '10%, 100%': { '--feat-on': '1' } }, // the page can end before the last card is centred
  },
  animation: {
    'dl-sat': 'dl-a var(--dl-t) var(--dl-ease) infinite alternate, dl-z var(--dl-t) linear calc(var(--dl-t) / -2) infinite alternate',
    'dl-sat-b': 'dl-b var(--dl-t) var(--dl-ease) calc(var(--dl-t) / -2) infinite alternate',
    'split-box': 'split-box ease-in-out both',
    'split-t1': 'split-t1 ease-in-out both',
    'split-t2': 'split-t2 ease-in-out both',
    'split-t3': 'split-t3 ease-in-out both',
    'fx-scene-early': 'sqm-fx-scene-early step-end both',
    'split-pause-in': 'split-pause-in linear both',
    'feat-on': 'feat-on linear both',
    'feat-on-first': 'feat-on-first linear both',
    'feat-on-last': 'feat-on-last linear both',
  },
  plugins: [
    ({ addBase }) => addBase([
      font('Suisse Intl', 'SuisseIntl-Regular', '400'),
      font('Suisse Intl', 'SuisseIntl-Medium', '500'),
      font('Suisse Intl', 'SuisseIntl-Bold', '700'),
      font('KTF Rublena', 'KTFRublena-Black', '900'),
      // registered so the feature list's lit / dim colour blends smoothly instead of flipping
      { '@property --feat-on': { syntax: "'<number>'", inherits: 'true', initialValue: '1' } },
      // Translated pages (src/i18n/build.mjs sets <html lang>): Japanese, Korean, Chinese, Hindi and Thai fall back from
      // Rublena to taller system fonts, and Vietnamese stacks marks over capitals, so 0.78-0.95 heading lines collide.
      { ':is(:lang(ja),:lang(ko),:lang(zh),:lang(hi),:lang(th),:lang(vi)) :is(h1,h2)': { lineHeight: '1.2 !important' } },
    ]),
  ],
};
