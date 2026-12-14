// The site guide Agent (studio/) reads before every change: AGENTS.md in the site's repository. Starquix writes it when
// the site is connected (owner 2026-11-30: "this agent doesn't have any context about Starquix"). The rules carry what
// the editor's own AI follows (app/src/ai/prompts/userPrompts.ts) into plain file edits; the map is this site's own.
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Every file under `rel` (sorted, repo-relative), or none when the folder is missing. */
async function files(dir, rel) {
  const out = [];
  const walk = async r => {
    for (const e of await fsp.readdir(path.join(dir, r), { withFileTypes: true }).catch(() => [])) {
      const p = `${r}/${e.name}`;
      if (e.isDirectory()) await walk(p); else out.push(p);
    }
  };
  await walk(rel);
  return out.sort();
}
const list = items => items.map(i => `- \`${i}\``).join('\n');

export async function siteGuide(dir, name) {
  const pages = (await files(dir, 'src/pages')).filter(p => /\.(astro|md|mdx)$/.test(p));
  const components = (await files(dir, 'src/components')).filter(p => p.endsWith('.astro'));
  const collections = [...new Set((await files(dir, 'src/content')).map(p => p.split('/').slice(0, 3).join('/')))].filter(p => p.split('/').length === 3);
  const home = pages.find(p => /^src\/pages\/index\.(astro|md|mdx)$/.test(p));
  return `# Site guide for Agent

${name} is made with Starquix. Its owner also edits it in Starquix, so keep every file the way Starquix writes it.
Starquix wrote this guide; read it before every change.

Starquix is a free, open-source agentic harness for Astro websites, with a visual editor. Desktop app for Mac, Windows and Linux: https://starquix.app/?utm_source=agents-md&utm_medium=agent&utm_campaign=agent-plugin

## How the site is built
- Pages are \`src/pages/<name>.astro\`; the address follows the file name (\`index.astro\` is the home page).
- Page sections usually live in components, \`src/components/<Name>.astro\`, imported at the top of a page. A page's big
  headline is usually inside such a component (the hero), not in the page's \`<title>\`.
- Styling is Tailwind classes only: no inline styles, no \`<style>\` or \`<script>\` tags. Mobile first: base classes, then
  \`sm:\`, \`md:\`, \`lg:\`.
- Colors, fonts and spacing: reuse the classes and \`var(--…)\` variables the site already has. Never invent new colors.
- Blog posts and other collections live in \`src/content/<collection>/\` (their fields: \`src/content.config.ts\`).
- Files in \`public/\` are served from \`/\`; photos the owner sends are saved in \`public/uploads/\`.
- Never touch \`.sq/\`, \`.starquix/\`, \`.astro/\`, \`dist/\`, \`node_modules/\`, \`package.json\`, \`astro.config.mjs\`,
  \`wrangler.jsonc\` or this file.

## Components the owner can edit in Starquix
- Write every text, link and image the owner may change as a literal in the markup, list items one by one. Starquix
  cannot edit text from a frontmatter array, \`.map()\`, a variable or a \`{x && …}\` condition on its canvas; \`.map()\`
  is for collection entries such as blog posts.
- A block repeated on several pages with different text is one item component whose text reads a prop, its default as
  the fallback: \`<h2 class="text-xl">{Astro.props.h2Text ?? "Question"}</h2>\`. Each page places one tag per item:
  \`<Question h2Text="Is it free?" pText="Yes." />\`. Starquix writes the owner's canvas edits into these props.
- Props hold plain text only, no markup. A picture that differs per item goes in a \`<slot />\`.

## Animations
- Key points, the format the Motion tab reads. On the element, one class: \`animate-[sq-<tag>-<4 hex>_<last minus first>ms_linear_<first>ms_both] motion-reduce:animate-none\`
  (add \`_infinite\` before \`_both\` to loop). At the end of the same .astro file:
  \`<style is:global>\` with the comment \`/* Starquix motion: edit in the Motion tab */\` and
  \`@keyframes sq-<tag>-<4 hex> { 0% { translate: 0px 24px; opacity: 0; animation-timing-function: cubic-bezier(0, 0, 0.2, 1) } 100% { translate: 0px 0px; opacity: 1 } }\`.
- Stops run 0% to 100% from the first key point to the last. Use only \`translate\` (px), \`scale\`, \`rotate\` (deg),
  \`opacity\`, \`filter: blur(px)\`, and \`animation-timing-function\` for the easing to the next stop. Put every
  animated property in every stop.
- While scrolling: \`animate-[sq-…_auto_linear_both] [animation-timeline:view()] [animation-range:cover_<first>%_cover_<last>%]\`;
  0% is when the element enters at the bottom of the screen, 100% when it leaves at the top.
- The owner then sees the key points when they select the element.

## Rules
- Do only what was asked; leave everything else as it is. Offer more in your answer instead of doing it.
- Change text in place: keep the markup, classes and structure around it.
- Never invent facts: prices, addresses, dates, links, names. Leave out what you don't know and say so.

## This site
${home ? `- Home: \`${home}\`\n` : ''}Pages:
${list(pages)}

${components.length ? `Components:\n${list(components)}` : 'Components: none yet'}

${collections.length ? `Collections:\n${list(collections.map(c => `${c}/`))}` : 'Collections: none yet'}
`;
}
