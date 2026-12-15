/** @type {import("tailwindcss").Config} */
// The site is styled with Tailwind classes only: no CSS files, no <style> tags, no style="" (owner, 2026-12-12).
// What a class cannot hold (the @font-face rules, @keyframes) lives in the parts under tailwind/, one per area of the site.
// A part may add keyframes, animations and addBase() plugins only; never addUtilities or addComponents (that is CSS again).
import pages from './tailwind/pages.mjs';
import mocks from './tailwind/mocks.mjs';
import mocksFade from './tailwind/mocks-fade.mjs';
import snippetsA from './tailwind/snippets-a.mjs';
import snippetsB from './tailwind/snippets-b.mjs';
import snippetsC from './tailwind/snippets-c.mjs';
import docs from './tailwind/docs.mjs';

const parts = [pages, mocks, mocksFade, snippetsA, snippetsB, snippetsC, docs];
const merge = (key) => Object.assign({}, ...parts.map((p) => p[key] ?? {}));

export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,ts,tsx}'],
  theme: { extend: { keyframes: merge('keyframes'), animation: merge('animation') } },
  plugins: parts.flatMap((p) => p.plugins ?? []),
};
