/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts.md Task 5): dates and gates are one accepted batch (one ⌘Z),
 *  refused whole while a file would list posts before their date. */
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { putProjectFiles } from '@/db/projectFiles';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { contentOps, setLocalContentSource } from '@/core/collections/content-ops';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { postRouteSource } from '@/core/post/postLayoutSource';
import { DATE_GATE, GATE_FILTER } from '@/utils/blogBinding';

const a = 'src/content/blog/a.mdx', b = 'src/content/blog/b.md';
const list = 'src/pages/blog.astro', route = 'src/pages/blog/[slug].astro', rss = 'src/pages/rss.xml.js';
const LIST = `---
import { getCollection } from 'astro:content';
import BlogSlot from '../components/BlogSlot.astro';
import BlogCard from '../components/BlogCard.astro';
const posts = (await getCollection('blog'))
  .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
---
<BlogSlot>
  <Fragment slot="posts">
    {posts.map((post) => <a href={\`/blog/\${post.slug}\`} class="block" data-sq-post-slug={post.slug}><BlogCard post={post} /></a>)}
  </Fragment>
</BlogSlot>
`;
const ROUTE = postRouteSource('blog', '../../layouts/PostLayout.astro', true);
let projectId: string;
let runtime: ReturnType<typeof projectFsRuntime>;

async function project(files: Record<string, string>) {
  runtime = projectFsRuntime(projectId, files, { loseAcknowledgement: () => true });
  await putProjectFiles(projectId, Object.entries(files).map(([path, s]) => ({ path, content: new TextEncoder().encode(s) })));
}
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto); await db.delete(); await db.open();
  projectId = `browser_schedule_${crypto.randomUUID()}`;
  setActiveSaveProjectId(projectId); setLocalContentSource(`wc://${projectId}`);
});
afterEach(() => { runtime.close(); setLocalContentSource(null); setActiveSaveProjectId(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('accepts the new dates, the gated list page and the gated route in one revision', async () => {
  await project({ [a]: '---\ntitle: A\ndate: 2026-01-01\n---\nA\n', [b]: '---\ntitle: B\ndate: "2026-01-02"\n---\nB\n', [list]: LIST, [route]: ROUTE });
  await contentOps.schedulePosts('blog', { a: '2026-12-14', b: '2026-12-17' });
  const rows = await db.durableEdits.toArray();
  expect(rows).toHaveLength(1);
  const command = rows[0].commands[0];
  if (command.kind !== 'file-batch') throw new Error('Expected file batch');
  const after = Object.fromEntries(command.payload.files.map((f) => [f.file, f.afterSource]));
  expect(Object.keys(after).sort()).toEqual([a, b, list, route].sort());
  expect(after[a]).toContain('date: 2026-12-14');
  expect(after[b]).toMatch(/date: "?2026-12-17"?/);
  expect(after[list]).toContain(GATE_FILTER);
  expect(after[route]).toContain(`getCollection('blog', (p) => ${DATE_GATE})`);
});

it('refuses the whole batch, naming the file, while a file lists the posts without the gate', async () => {
  await project({ [a]: '---\ntitle: A\ndate: 2026-01-01\n---\nA\n', [list]: LIST, [route]: ROUTE,
    [rss]: "import { getCollection } from 'astro:content';\nexport async function GET() { const posts = await getCollection(\"blog\"); return new Response(''); }\n" });
  await expect(contentOps.schedulePosts('blog', { a: '2026-12-14' }))
    .rejects.toThrow(`These files list posts without the schedule filter: ${rss}`);
  expect(await db.durableEdits.count()).toBe(0);
  expect(runtime.read(a)).toContain('date: 2026-01-01');
});
