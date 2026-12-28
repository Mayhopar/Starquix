// @vitest-environment jsdom
/**
 * REPRO (owner 2026-12-27, project browser_beaec76d): Publish refused "Your text change to PersonPhoto (and 2 more)" with
 * no such edit made. The page passes `aText` to PersonPhoto; the scan records each passed value as an editor edit at
 * 13:7. The component is then rewritten outside the editor: the text is gone, 13:7 now falls INSIDE the `<a>` that starts
 * at 13:3, which the guard took for the edited element. A position inside a tag is no element, and a value the files carry is no edit.
 */
import { beforeEach, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import * as Y from 'yjs';
import { db } from '@/db';
import { assertPublishable } from '../filesTruthZip';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx, makeFakeIframe } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';

const projectId = 'browser_phantom'; const FILE = 'src/components/PersonPhoto.astro';
const BEFORE = "---\n/**\n * @category Cards\n * @name PersonPhoto\n */\nimport '../styles/float.css';\n---\n<span class:list={['group absolute', Astro.props.class]}>\n  <slot />\n  <span class:list={['absolute', Astro.props.popupClass]}>\n    <span class='flex items-center'>\n      <a href={Astro.props.githubHref} class='shrink-0'><img src='/assets/icons/github.svg' alt='' /></a>\n      <a href={Astro.props.siteHref} class='no-underline'>{Astro.props.aText ?? \"Website\"}</a>\n    </span>\n  </span>\n</span>\n";
const AFTER = "---\n/**\n * @category Cards\n * @name PersonPhoto\n */\nimport '../styles/float.css';\n// Links rest at 65% of the way, so their fade shows past the photo, and slide out to --gx/--gy (GitHub) and --sx/--sy (site), set by the page.\n// scatter.js nudges the pair by --jx/--jy on each reveal. Both ways the site link follows 100ms after GitHub.\n// Hiding waits 120ms, and the links' hover areas touch, so the cursor can cross between them.\nconst link = 'absolute inset-0 m-auto grid h-5 w-5 scale-75 place-items-center rounded-full opacity-0 blur-[4px] after:absolute after:-inset-2 after:content-[\"\"] transition-[transform,opacity,filter,width,height,visibility] duration-200 ease-in-out invisible group-hover:visible group-focus-within:visible hover:h-6 hover:w-6 group-hover:scale-100 group-hover:opacity-100 group-hover:blur-0 group-hover:[transition-duration:420ms,250ms,250ms,420ms,420ms,0ms] group-hover:[transition-timing-function:linear(0,0.144,0.427,0.702,0.902,1.018,1.066,1.071,1.055,1.034,1.016,1.003,0.997,0.995,0.995,1),ease-out,ease-out,linear(0,0.144,0.427,0.702,0.902,1.018,1.066,1.071,1.055,1.034,1.016,1.003,0.997,0.995,0.995,1),linear(0,0.144,0.427,0.702,0.902,1.018,1.066,1.071,1.055,1.034,1.016,1.003,0.997,0.995,0.995,1)] group-focus-within:scale-100 group-focus-within:opacity-100 group-focus-within:blur-0 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] lg:h-[22px] lg:w-[22px] lg:hover:h-[26px] lg:hover:w-[26px]';\n---\n<span data-magnet='0.12' data-scatter tabindex='0' role='group' aria-label={Astro.props.name} class:list={['group absolute block h-9 w-9 rounded-full translate-x-[var(--x,0px)] translate-y-[var(--y,0px)] scale-[var(--s,1)] animate-[float_6s_ease-in-out_infinite] before:absolute before:-inset-4 before:hidden before:rounded-full hover:before:block hover:z-10 hover:[animation-play-state:paused] focus-within:z-10 motion-reduce:animate-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] lg:h-12 lg:w-12', Astro.props.class]}>\n  <a href={Astro.props.githubHref} aria-label={`${Astro.props.name} on GitHub`} class:list={[link, 'delay-[120ms] group-hover:delay-0 group-focus-within:delay-0 translate-x-[calc((var(--gx)+var(--jx,0px))*0.65)] translate-y-[calc((var(--gy)+var(--jy,0px))*0.65)] group-hover:translate-x-[calc(var(--gx)+var(--jx,0px))] group-hover:translate-y-[calc(var(--gy)+var(--jy,0px))] group-focus-within:translate-x-[calc(var(--gx)+var(--jx,0px))] group-focus-within:translate-y-[calc(var(--gy)+var(--jy,0px))]']}><img src='/assets/icons/github-mark.svg' alt='' width='22' height='22' class='block h-full w-full [--sway:4deg] animate-[sway_3s_ease-in-out_infinite_alternate] motion-reduce:animate-none' /></a>\n  <a href={Astro.props.siteHref} aria-label={`${Astro.props.name}'s website`} class:list={[link, 'translate-x-[calc((var(--sx)+var(--jx,0px))*0.65)] translate-y-[calc((var(--sy)+var(--jy,0px))*0.65)] delay-[220ms] group-hover:delay-100 group-focus-within:delay-100 group-hover:hover:delay-0 group-hover:translate-x-[calc(var(--sx)+var(--jx,0px))] group-hover:translate-y-[calc(var(--sy)+var(--jy,0px))] group-focus-within:translate-x-[calc(var(--sx)+var(--jx,0px))] group-focus-within:translate-y-[calc(var(--sy)+var(--jy,0px))]']}><img src='/assets/icons/globe-earth.svg' alt='' width='22' height='22' class='block h-full w-full [--sway:4deg] animate-[sway_3s_ease-in-out_infinite_alternate] motion-reduce:animate-none' /></a>\n  <slot />\n</span>\n<script src=\"../scripts/scatter.js\"></script>\n";
const put = (c: string) => db.projectFiles.put({ id: `${projectId}:${FILE}`, projectId, path: FILE, content: new TextEncoder().encode(c), isText: true });
beforeEach(async () => { await db.delete(); await db.open(); });

it('a prop value nobody edited in the editor never blocks publishing after the component is rewritten', async () => {
  await put(BEFORE);
  const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  const ctx = makeFakeCtx({ refs: { iframe: makeFakeIframe().iframe }, env: { doc } });
  const at = { file: FILE, line: 13, column: 7 };
  handleElementsScanned(ctx, { elements: [['s6c43e3be008945bc', 'kalka.design'], ['sb831307f4d1e19ed', 'mayhopar.com'], ['sbe99cbbc1e748ad2', 'andreabuttarelli.com']].map(([p, text]) => ({
    key: `${FILE}:13:7~${p}`, parentKey: null, tagName: 'a', classes: 'no-underline', masterClasses: 'no-underline', textContent: text, masterText: 'Website', sourceLocation: at, rect: { top: 0, left: 0, width: 1, height: 1 } })) } as never);
  await expect(assertPublishable(projectId, doc)).resolves.toBeUndefined();
  await put(AFTER);
  await expect(assertPublishable(projectId, doc)).resolves.toBeUndefined();
});
