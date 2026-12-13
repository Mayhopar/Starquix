# Scheduled posts Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Select many posts in the Content tab, spread their dates on a cadence, and have each post go live on its date
on all 5 publish hosts.

**Architecture:** Blog pages skip future-dated posts in production builds (a `.filter` the binding parser reads back).
A daily rebuild shows them: a `starquix-schedule.yml` GitHub workflow for Pages, Netlify, Vercel and GitHub, and an
hourly catch-up inside the desktop app for Cloudflare.

**Tech Stack:** React + TypeScript renderer (`app/`, vitest + Testing Library), Electron main in ESM (`desktop/`, vitest),
isomorphic-git, GitHub REST, Cloudflare REST, Astro content collections.

Design: [`2026-12-13-scheduled-posts-design.md`](2026-12-13-scheduled-posts-design.md).

---

## Changes to the design found while planning

1. GitHub runs `schedule` triggers only from workflow files on the default branch, and a scheduled run's ref is the
   default branch. Starquix's Pages workflow guards on the site branch (`desktop/src/git/pages.mjs:43`), and the
   github-pages environment deploys only that branch. So the cron lives in a separate `starquix-schedule.yml`. For
   Pages it dispatches `starquix-pages.yml` on the site branch, the same dispatch Publish already uses
   (`desktop/src/git/github.mjs:161`). `workflowYaml()` stays unchanged.
2. The generators stay ungated by default. Gating a post route alone would 404 a future post that a list still shows.
   The Schedule action gates the list pages and the post route of that collection together.
3. The `github` host (repo only, the user's own host builds it) takes a deploy hook URL like Netlify and Vercel.
4. Scheduling needs a field named `date`, the same field the sort options use (`blogBinding.ts:17`).

## Facts the tasks rely on (main at 3d8fe7a)

- `parseBlogBindings` marks a slot `custom` unless its expression equals `emitPostsExpression(...)` with whitespace
  removed (`app/src/utils/blogBinding.ts:156`). Any new emitted code must be read back by the parser.
- The post route Starquix writes contains exactly `const posts = await getCollection('<c>');`
  (`app/src/core/post/postLayoutSource.ts:154`).
- `PostMeta` carries `frontmatter` and `body` (`app/src/core/collections/types.ts:28`).
  `contentOps.updatePost(collection, slug, frontmatter, body)` writes one post (`content-ops.ts:385`).
- `ui/Row` has `checkbox` and `badge` slot types (`app/src/components/ui/Slot.tsx:25,31`). Raw `<button>` and hand-made
  rows fail `lint:ui-consistency`.
- `listProjectFilePaths(projectId)` lists project files (`app/src/ai/tools/commandTools.ts:309`). `readLocalFile` and
  `writeLocalFile` live in `app/src/utils/localElementSource.ts`.
- GitHub sign-in asks for `repo workflow` scopes (`desktop/src/git/auth.mjs:21`), enough for secrets and workflow enable.
- Cloudflare publish stores the published commit in `starquix.cloudflarePublished` (`desktop/src/git/ops.mjs:406`).
  The build copies a folder to a temp dir and links its `node_modules` (`desktop/src/site-build.mjs:55`).
- Closing the last window quits (`desktop/src/main.mjs:267`).

---

### Task 0: Install and record the baseline

**Step 1:** Install.

```bash
cd ~/Projects/starquix/app-worktrees/scheduled-posts-design
npm install && (cd desktop && npm install)
```

**Step 2:** Record the baseline. Write the pass and fail counts, and the names of failing tests, into the PR notes.

```bash
(cd app && npx vitest run 2>&1 | tail -5)
(cd app && npm run lint:test-coverage && npm run lint:ui-consistency && npm run lint:durable-mutations)
(cd app && npx tsc --noEmit -p . 2>&1 | tail -3)
(cd desktop && npm test 2>&1 | tail -5)
```

Every later task reports the delta against these numbers.

---

### Task 1: Cadence and date helpers

**Files:**
- Create: `app/src/core/schedule/schedule.ts`
- Test: `app/src/core/schedule/__tests__/schedule.test.ts`

**Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { dateString, isScheduled, spreadDates } from '../schedule';

describe('spreadDates', () => {
  it('Mon+Thu, 2 a day, from a Monday (2026-12-14)', () => {
    expect(spreadDates('2026-12-14', [1, 4], 2, 5)).toEqual(['2026-12-14', '2026-12-14', '2026-12-17', '2026-12-17', '2026-12-21']);
  });
  it('a start day that is not picked moves to the next picked day', () => {
    expect(spreadDates('2026-12-15', [1], 1, 2)).toEqual(['2026-12-21', '2026-12-28']);
  });
  it('200 posts at Mon+Thu, 2 a day, end on 2027-11-25', () => {
    const d = spreadDates('2026-12-14', [1, 4], 2, 200);
    expect(d).toHaveLength(200);
    expect(d[199]).toBe('2027-11-25');
  });
  it('refuses no weekdays, zero per day, and a bad start', () => {
    expect(() => spreadDates('2026-12-14', [], 1, 3)).toThrow();
    expect(() => spreadDates('2026-12-14', [1], 0, 3)).toThrow();
    expect(() => spreadDates('soon', [1], 1, 3)).toThrow();
  });
});

describe('isScheduled / dateString', () => {
  it('only a readable date after today is scheduled', () => {
    expect(isScheduled('2026-12-14', '2026-12-13')).toBe(true);
    expect(isScheduled('2026-12-13', '2026-12-13')).toBe(false);
    expect(isScheduled(new Date('2026-12-20T00:00:00Z'), '2026-12-13')).toBe(true);
    expect(isScheduled(undefined, '2026-12-13')).toBe(false);
    expect(isScheduled('soon', '2026-12-13')).toBe(false);
  });
  it('dateString reads strings and YAML dates', () => {
    expect(dateString('2026-12-14')).toBe('2026-12-14');
    expect(dateString(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(dateString(42)).toBe('');
  });
});
```

**Step 2:** Run `cd app && npx vitest run src/core/schedule`. Expected: FAIL, module not found.

**Step 3: Write minimal implementation**

```ts
/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md). Dates are YYYY-MM-DD and mean midnight UTC. */

/** `count` dates from `start`, `perDay` posts on each picked weekday (0 = Sunday), in order. */
export function spreadDates(start: string, weekdays: readonly number[], perDay: number, count: number): string[] {
  const d = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(d.valueOf())) throw new Error('The start date must be YYYY-MM-DD');
  if (!weekdays.length || perDay < 1) throw new Error('Pick at least one weekday and one post per day');
  const out: string[] = [];
  while (out.length < count) {
    if (weekdays.includes(d.getUTCDay())) for (let i = 0; i < perDay && out.length < count; i++) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** A frontmatter date as YYYY-MM-DD ('' when unreadable). YAML turns an unquoted date into a Date. */
export function dateString(v: unknown): string {
  const s = v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '';
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

export const todayUtc = (now = new Date()): string => now.toISOString().slice(0, 10);

export const isScheduled = (date: unknown, today: string): boolean => dateString(date) > today;
```

**Step 4:** Run `cd app && npx vitest run src/core/schedule`. Expected: PASS, 6 tests.

**Step 5: Commit**

```bash
git add app/src/core/schedule
git commit -m "Scheduled posts: cadence and date helpers"
```

---

### Task 2: The date gate in the blog binding

**Files:**
- Modify: `app/src/utils/blogBinding.ts` (interface at :33, `UNBOUND` at :55, `SORT_CODE` at :68, parse at :141-160, emit at :186)
- Test: `app/src/utils/__tests__/blogBinding.parse.test.ts` (append a `describe`)

**Step 1: Write the failing test.** Append to `blogBinding.parse.test.ts`, which already has the `BOUND` fixture:

```ts
import { GATE_FILTER } from '../blogBinding';

describe('date gate (scheduled posts)', () => {
  const GATED = BOUND.replace("(await getCollection('works', (p) => p.data.featured))",
    `(await getCollection('works', (p) => p.data.featured))\n  ${GATE_FILTER}`);

  it('an old page without the gate stays canonical, gated false', () => {
    expect(parseBlogBinding(BOUND)).toMatchObject({ gated: false, custom: false });
  });
  it('a gated page reads back gated and canonical', () => {
    expect(parseBlogBinding(GATED)).toMatchObject({ gated: true, custom: false, collection: 'works', sort: 'date-desc', limit: 12 });
  });
  it('emit puts the gate after the fetch and before sort', () => {
    const e = emitPostsExpression({ collection: 'works', filter: { field: 'featured' }, sort: 'date-desc', limit: 12, gated: true });
    expect(e.indexOf(GATE_FILTER)).toBeGreaterThan(e.indexOf('getCollection'));
    expect(e.indexOf(GATE_FILTER)).toBeLessThan(e.indexOf('.sort('));
  });
  it('emit without gated is the old shape', () => {
    expect(emitPostsExpression({ collection: 'works', filter: null, sort: null, limit: null })).toBe("(await getCollection('works'))");
  });
});
```

**Step 2:** Run `cd app && npx vitest run src/utils/__tests__/blogBinding.parse.test.ts`. Expected: FAIL, `GATE_FILTER` is undefined.

**Step 3: Implement.**

Next to `SORT_CODE`:

```ts
/** Scheduled posts: a production build skips posts dated after the build. The canvas runs `astro dev`, so future posts
 *  stay editable there. `!(a > b)` keeps posts without a date. The parser matches this text verbatim. */
export const DATE_GATE = '!import.meta.env.PROD || !(p.data.date > new Date())';
export const GATE_FILTER = `.filter((p) => ${DATE_GATE})`;
```

In `BlogBinding`, after `limit`:

```ts
  /** The list skips future-dated posts in production builds (scheduled posts). */
  gated: boolean;
```

In `UNBOUND`: add `gated: false`.

In `parseBlogBindings`, after `limit`:

```ts
    const gated = squash(expr).includes(squash(GATE_FILTER));
```

and pass `gated` into the `custom` comparison and the returned object:

```ts
    const custom = squash(expr) !== squash(emitPostsExpression({ collection, filter, sort, limit, gated }))
    ...
    return { ...base, collection, filter, sort, limit, gated, pagination, href, custom, postsVar };
```

`emitPostsExpression`:

```ts
export function emitPostsExpression(b: Pick<BlogBinding, 'collection' | 'filter' | 'sort' | 'limit'> & { gated?: boolean }): string {
  const fetch = ...unchanged...;
  const gate = b.gated ? `\n  ${GATE_FILTER}` : '';
  const sort = b.sort ? `\n  ${SORT_CODE[b.sort]}` : '';
  const limit = b.limit != null ? `\n  .slice(0, ${b.limit})` : '';
  return `${fetch}${gate}${sort}${limit}`;
}
```

**Step 4:** Run the file. Expected: the 4 new tests pass. Tests that `toEqual` a whole binding now fail because
`gated: false` is missing. The first one is `'an unbound slot: collection null, no source ranges'`. Add `gated: false`
to each such expectation. Then run every test that imports `blogBinding`:

```bash
cd app && npx vitest run blogBinding listToBlogSlot localBlogBind wpImport PostLayoutBlock headSeo siteAstro
cd app && npx tsc --noEmit -p .
```

Expected: all pass, with no new tsc errors against the baseline. A literal `BlogBinding` that tsc flags gets `gated: false`.

**Step 5: Commit**

```bash
git add app/src/utils/blogBinding.ts app/src/utils/__tests__ <other test files touched>
git commit -m "Scheduled posts: the binding reads and writes the date gate"
```

---

### Task 3: Gate existing pages, audit, and early links

**Files:**
- Modify: `app/src/core/schedule/schedule.ts`
- Test: `app/src/core/schedule/__tests__/gate.test.ts`

**Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { DATE_GATE, GATE_FILTER, parseBlogBinding } from '@/utils/blogBinding';
import { postRouteSource } from '@/core/post/postLayoutSource';
import { earlyLinks, gateListPage, gateRoute, ungatedReads } from '../schedule';

const LIST = `---
import { getCollection } from 'astro:content';
import BlogSlot from '../components/BlogSlot.astro';
import BlogCard from '../components/BlogCard.astro';
import Layout1 from '../layouts/Layout1.astro';
const posts = (await getCollection('blog'))
  .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
---

<Layout1>
  <BlogSlot>
    <Fragment slot="posts">
      {posts.map((post) => <a href={\`/blog/\${post.slug}\`} class="block" data-sq-post-slug={post.slug}><BlogCard post={post} /></a>)}
    </Fragment>
  </BlogSlot>
</Layout1>
`;

describe('gateListPage', () => {
  it('gates a canonical slot, which still parses canonical', () => {
    const out = gateListPage(LIST, 'blog')!;
    expect(parseBlogBinding(out)).toMatchObject({ gated: true, custom: false, sort: 'date-desc' });
  });
  it('is idempotent', () => {
    const once = gateListPage(LIST, 'blog')!;
    expect(gateListPage(once, 'blog')).toBe(once);
  });
  it('leaves a page of another collection alone', () => {
    expect(gateListPage(LIST, 'docs')).toBe(LIST);
  });
  it('refuses a hand-written slot (null)', () => {
    expect(gateListPage(LIST.replace('.sort(', '.reverse().sort('), 'blog')).toBeNull();
  });
});

describe('gateRoute', () => {
  const route = postRouteSource('blog', '../../layouts/PostLayout.astro', true);
  it('gates the route Starquix writes, once', () => {
    const out = gateRoute(route, 'blog')!;
    expect(out).toContain(`getCollection('blog', (p) => ${DATE_GATE})`);
    expect(gateRoute(out, 'blog')).toBe(out);
  });
  it('refuses any other shape (null)', () => {
    expect(gateRoute("const all = await getCollection('blog');", 'blog')).toBeNull();
  });
});

describe('ungatedReads', () => {
  it('names each file whose getCollection statement for the collection lacks the gate', () => {
    expect(ungatedReads('blog', {
      'src/pages/a.astro': `const posts = (await getCollection('blog'))\n  ${GATE_FILTER};`,
      'src/pages/rss.xml.js': 'const posts = await getCollection("blog");',
      'src/pages/blog/[slug].astro': `const posts = await getCollection('blog', (p) => ${DATE_GATE});`,
      'src/pages/docs.astro': "const docs = await getCollection('docs');",
    })).toEqual(['src/pages/rss.xml.js']);
  });
});

describe('earlyLinks', () => {
  it('a post that links to a later post is listed', () => {
    expect(earlyLinks([
      { slug: 'a', date: '2026-12-14', body: 'Read next: [B](/blog/b)' },
      { slug: 'b', date: '2026-12-17', body: 'Back to [A](/blog/a)' },
    ], 'blog')).toEqual([{ from: 'a', to: 'b' }]);
  });
});
```

**Step 2:** Run `cd app && npx vitest run src/core/schedule`. Expected: FAIL, the new functions are not exported.

**Step 3: Implement.** Append to `schedule.ts`:

```ts
import { DATE_GATE, GATE_FILTER, parseBlogBindings, squash } from '@/utils/blogBinding';
import { escapeRegex } from '@/utils/regex';

/** A list page with the gate after each fetch of `collection`. Returns `source` unchanged when there is nothing to do,
 *  and null when a slot reading it is hand-written (never rewritten; ungatedReads names the file). */
export function gateListPage(source: string, collection: string): string | null {
  const slots = parseBlogBindings(source).filter((b) => b.collection === collection);
  if (slots.some((b) => b.custom)) return null;
  if (slots.every((b) => b.gated)) return source;
  const c = escapeRegex(collection);
  const fetch = new RegExp(`\\(await getCollection\\('${c}'(?:, \\(p\\) => !?p\\.data\\.[\\w$]+)?\\)\\)(?!\\s*\\.filter\\(\\(p\\) => !import)`, 'g');
  return source.replace(fetch, (m) => `${m}\n  ${GATE_FILTER}`);
}

/** The post route postRouteSource writes, gated. Returns `source` when already gated, null for any other shape. */
export function gateRoute(source: string, collection: string): string | null {
  const plain = `const posts = await getCollection('${collection}');`;
  const gated = `const posts = await getCollection('${collection}', (p) => ${DATE_GATE});`;
  if (source.includes(gated)) return source;
  return source.includes(plain) ? source.replace(plain, gated) : null;
}

/** Files that read `collection` without the gate: each `getCollection('<c>'` statement, up to its `;`, must hold it.
 *  shortcut: only getCollection calls are found (not getEntry or import.meta.glob); widen when a theme needs it. */
export function ungatedReads(collection: string, files: Record<string, string>): string[] {
  const call = new RegExp(`getCollection\\(\\s*['"]${escapeRegex(collection)}['"]`, 'g');
  const gate = squash(DATE_GATE);
  return Object.keys(files).filter((f) => [...files[f].matchAll(call)].some((m) => {
    const end = files[f].indexOf(';', m.index);
    return !squash(files[f].slice(m.index, end < 0 ? undefined : end)).includes(gate);
  }));
}

/** Links from a post to a post of the same collection dated later: live readers would get a 404 until that date. */
export function earlyLinks(posts: ReadonlyArray<{ slug: string; date: string; body: string }>, collection: string): Array<{ from: string; to: string }> {
  const dateOf = new Map(posts.map((p) => [p.slug, p.date]));
  const link = new RegExp(`/${escapeRegex(collection)}/([\\w-]+)`, 'g');
  return posts.flatMap((p) => [...new Set([...p.body.matchAll(link)].map((m) => m[1]))]
    .filter((to) => (dateOf.get(to) ?? '') > p.date).map((to) => ({ from: p.slug, to })));
}
```

**Step 4:** Run `cd app && npx vitest run src/core/schedule`. Expected: PASS, 14 tests in 2 files.

**Step 5: Commit**

```bash
git add app/src/core/schedule
git commit -m "Scheduled posts: gate list pages and post routes, audit reads, find early links"
```

---

### Task 4: Content tab multi-select and the Scheduled badge

**Files:**
- Modify: `app/src/components/CollectionsPanel/CollectionTree.tsx:126-153`
- Test: `app/src/components/CollectionsPanel/__tests__/CollectionTree.schedule.test.tsx` (copy the mocks from
  `CollectionTree.newPost.test.tsx`)

**Step 1: Write the failing tests:**

1. With 3 posts, clicking the checkbox of post 1 and then shift-clicking post 3 shows "Schedule 3 posts".
2. A post with `frontmatter.date` after today shows a badge "Scheduled · Dec 20". A post dated today shows none.
3. Clicking a post title still calls `openPost`, so single select is unchanged.

**Step 2:** Run it. Expected: FAIL.

**Step 3: Implement**

- Keep `selected: Set<string>` and `anchor: string | null` in state. A checkbox click toggles one slug. Shift-click
  selects every slug between the anchor and the clicked one, in `diskPosts` order.
- Put `{ type: 'checkbox', checked, onChange, 'aria-label': `Select ${postFileName(post)}` }` first in the post
  Row's `left`. Use `{ type: 'badge', label: `Scheduled · ${short(date)}`, variant: 'info' }` in `right` when
  `isScheduled(post.frontmatter.date, todayUtc())`. `short` gives "Dec 20" through
  `toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })`.
- When `selected.size > 0`, render a Row under the collection header. Its title reads "N selected", and its right slot
  holds a `ui/Button` "Schedule N posts…" plus a "Clear" Button. The Schedule button opens `ScheduleDialog` (Task 5).
- Disable the Schedule button when the collection has no `date` field. Its tooltip reads "Add a date field to schedule
  posts." Read the field list the same way the post editor does: grep `fields` in `CollectionTree.tsx` and its parent
  `CollectionsPanel.tsx`.
- Add a "Select all" item to the collection Row's existing right-side actions.

**Step 4:** Run the new test and the 2 existing `CollectionTree` tests, then `npm run lint:ui-consistency`. Expected: PASS.

**Step 5: Commit** with `git commit -m "Scheduled posts: select many posts, Scheduled badge"`.

---

### Task 5: Schedule dialog (dates, gate, audit, one undo)

**Files:**
- Create: `app/src/components/CollectionsPanel/ScheduleDialog.tsx`
- Modify: `app/src/core/collections/content-ops.ts` only if `updatePost` cannot join one undo step (see Step 3)
- Test: `app/src/components/CollectionsPanel/__tests__/ScheduleDialog.test.tsx`

**Step 1: Write the failing tests** with `contentOps`, `listProjectFilePaths`, `readLocalFile` and `writeLocalFile` mocked:

1. Start 2026-12-14, Mon+Thu, 2 a day, 5 posts: the preview lists the 5 dates from Task 1 and "Last post Dec 21".
2. Apply calls `updatePost` 5 times, in list order, with `{ ...frontmatter, date }` and the same body.
3. Apply writes the gated list page and the gated route before any `updatePost`.
4. When `src/pages/rss.xml.js` reads the collection without the gate, Apply writes nothing. The dialog then shows
   "These files list posts without the schedule filter: src/pages/rss.xml.js".
5. When post `a` links to post `b`, which gets a later date, the dialog shows "a links to b, which goes live later".
   Apply stays enabled.

**Step 2:** Run. Expected: FAIL.

**Step 3: Implement**

- Build it from `ui/Modal`, `ui/Field`, `ui/Button` and `ui/SegmentedControl` (or 7 Row checkboxes) for the weekdays.
  The default start is tomorrow, and posts per day defaults to 1.
- The preview has one Row per post, showing its file name and the new date.
- Apply, in order:
  1. `dates = spreadDates(...)`.
  2. Read every `src/**/*.{astro,md,mdx,js,mjs,ts,tsx,jsx}` through `listProjectFilePaths` and `readLocalFile`.
     Run each `src/pages` file through `gateListPage`, then the route `src/pages/<c>/[slug].astro` through `gateRoute`.
     Keep the results in memory.
  3. Run `ungatedReads(c, filesAfterGating)`. If it returns any file, stop and show the list. Nothing has been written yet.
  4. Write the changed pages with `writeLocalFile`, then each post with `contentOps.updatePost`.
- One ⌘Z must undo the batch. First read how `handleDeleteCollection` in `CollectionTree.tsx:30-41` brackets a
  many-file change with `takeSnapshot()` / `claimSnapshot()` and passes the snapshot to `contentOps.deleteCollection`.
  Do the same here. If `updatePost` and `writeLocalFile` cannot carry the snapshot, add an optional
  `snapshot?: MutationSnapshot` parameter as `deletePost` has (`content-ops.ts:398`). Add a test that one undo restores
  all 5 posts.
- The host section (Task 8 fills it in) sits under the preview.

**Step 4:** Run the dialog test, `lint:ui-consistency` and `lint:durable-mutations`. Expected: PASS.

**Step 5: Commit** with `git commit -m "Scheduled posts: Schedule dialog with cadence preview, gate and audit"`.

---

### Task 6: The schedule workflow (desktop)

**Files:**
- Create: `desktop/src/git/schedule.mjs`
- Test: `desktop/test/git-schedule.test.mjs`

**Step 1: Write the failing test**

```js
import { expect, it } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HOOK_SECRET, isDue, postDates, scheduleYaml, writeScheduleFile } from '../src/git/schedule.mjs';

it('pages: cron, then dispatch starquix-pages.yml on the site branch with the run token', () => {
  const y = scheduleYaml('pages');
  expect(y).toContain("on:\n  schedule:\n    - cron: '0 6 * * *'\n  workflow_dispatch:\n");
  expect(y).toContain('gh workflow run starquix-pages.yml --ref "$BRANCH"');
  expect(y).toContain('BRANCH: ${{ vars.STARQUIX_PAGES_BRANCH || github.ref_name }}');
  expect(y).toContain('actions: write');
  expect(y).not.toContain('secrets.');
});

it('hook hosts: cron, then POST the deploy hook from the secret', () => {
  for (const host of ['netlify', 'vercel', 'github']) {
    const y = scheduleYaml(host);
    expect(y).toContain('curl -fsS -X POST "$HOOK"');
    expect(y).toContain(`HOOK: \${{ secrets.${HOOK_SECRET} }}`);
    expect(y).not.toContain('actions: write');
  }
});

it('writeScheduleFile writes once, then reports nothing to write', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sq-sched-'));
  expect(await writeScheduleFile(dir, 'pages')).toBe(true);
  expect(await writeScheduleFile(dir, 'pages')).toBe(false);
  expect(await fsp.readFile(path.join(dir, '.github/workflows/starquix-schedule.yml'), 'utf8')).toBe(scheduleYaml('pages'));
});

it('postDates reads the frontmatter date of posts under src/content only', () => {
  const files = new Map([
    ['src/content/blog/a.mdx', '---\ntitle: "A"\ndate: "2026-12-14"\n---\nBody date: 2020-01-01'],
    ['src/content/blog/b.md', "---\ndate: 2026-12-17\n---\n"],
    ['src/pages/x.mdx', '---\ndate: "2026-12-15"\n---\n'],
  ]);
  expect(postDates(files).sort()).toEqual(['2026-12-14', '2026-12-17']);
});

it('isDue: a date after the last upload day and up to today', () => {
  expect(isDue(['2026-12-14'], '2026-12-13', '2026-12-14')).toBe(true);
  expect(isDue(['2026-12-14'], '2026-12-14', '2026-12-15')).toBe(false);
  expect(isDue(['2026-12-20'], '2026-12-13', '2026-12-14')).toBe(false);
});
```

**Step 2:** Run `cd desktop && npx vitest run test/git-schedule.test.mjs`. Expected: FAIL, module not found.

**Step 3: Implement**

```js
// Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md). GitHub runs `schedule` only from the default branch's
// workflow files, so this file is separate from starquix-pages.yml: for Pages it dispatches that workflow on the site
// branch; for Netlify, Vercel and a repo-only site it calls the host's deploy hook.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PAGES_BRANCH_VAR, PAGES_WORKFLOW } from './pages.mjs';

export const SCHEDULE_WORKFLOW = 'starquix-schedule.yml';
export const HOOK_SECRET = 'STARQUIX_DEPLOY_HOOK';
// shortcut: one go-live hour (06:00 UTC) for every site; make it a setting when users ask for another hour.
export const GO_LIVE_CRON = '0 6 * * *';

export function scheduleYaml(host) {
  const pages = host === 'pages';
  const step = pages
    ? `      - run: gh workflow run ${PAGES_WORKFLOW} --ref "$BRANCH"
        env:
          GH_TOKEN: \${{ github.token }}
          GH_REPO: \${{ github.repository }}
          BRANCH: \${{ vars.${PAGES_BRANCH_VAR} || github.ref_name }}`
    : `      - run: curl -fsS -X POST "$HOOK"
        env:
          HOOK: \${{ secrets.${HOOK_SECRET} }}`;
  return `# Written by Starquix (Scheduled posts). Rebuilds the site every day so posts dated that day go live.
name: Scheduled posts
on:
  schedule:
    - cron: '${GO_LIVE_CRON}'
  workflow_dispatch:
permissions:
  ${pages ? 'actions: write' : 'contents: read'}
jobs:
  rebuild:
    runs-on: ubuntu-latest
    steps:
${step}
`;
}

/** Writes the schedule workflow when it differs; true when written (the editor re-mirrors, as writePagesFiles). */
export async function writeScheduleFile(dir, host) {
  const file = path.join(dir, '.github/workflows', SCHEDULE_WORKFLOW);
  const text = scheduleYaml(host);
  if (await fsp.readFile(file, 'utf8').catch(() => null) === text) return false;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text);
  return true;
}

/** The frontmatter `date:` (YYYY-MM-DD) of every post in `files` (path → text) under src/content. */
export function postDates(files) {
  const out = [];
  for (const [file, text] of files) {
    if (!/^src\/content\/.+\.mdx?$/.test(file)) continue;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    const d = /^date:\s*["']?(\d{4}-\d{2}-\d{2})/m.exec(fm)?.[1];
    if (d) out.push(d);
  }
  return out;
}

/** A post came due after the last upload: its date is in (uploadedOn, today]. */
export const isDue = (dates, uploadedOn, today) => dates.some(d => d > uploadedOn && d <= today);

export const todayUtc = (now = new Date()) => now.toISOString().slice(0, 10);
```

**Step 4:** Run the test. Expected: PASS, 5 tests.

**Step 5: Commit** with `git commit -m "Scheduled posts: daily schedule workflow and due-date helpers"`.

---

### Task 7: GitHub secret, workflow state and re-enable

**Files:**
- Modify: `desktop/package.json` (add `libsodium-wrappers` to `dependencies`, because GitHub's docs use it for secret encryption)
- Modify: `desktop/src/git/github.mjs` (add 3 functions and return them from `createGithub`)
- Test: `desktop/test/git-github.test.mjs` (append; reuse its `api(routes)` fake)

**Step 1: Write the failing tests**

```js
it('setSecret: seals the value with the repo key and PUTs it with key_id', async () => {
  const sodium = (await import('libsodium-wrappers')).default; await sodium.ready;
  const kp = sodium.crypto_box_keypair();
  const key = sodium.to_base64(kp.publicKey, sodium.base64_variants.ORIGINAL);
  const { gh, calls } = api({
    'GET /repos/o/r/actions/secrets/public-key': json({ key, key_id: 'k1' }),
    'PUT /repos/o/r/actions/secrets/STARQUIX_DEPLOY_HOOK': json({}, 201),
  });
  await gh.setSecret('o', 'r', 'STARQUIX_DEPLOY_HOOK', 'https://api.netlify.com/build_hooks/x');
  const { encrypted_value, key_id } = calls[1].body;
  expect(key_id).toBe('k1');
  const open = sodium.crypto_box_seal_open(sodium.from_base64(encrypted_value, sodium.base64_variants.ORIGINAL), kp.publicKey, kp.privateKey);
  expect(sodium.to_string(open)).toBe('https://api.netlify.com/build_hooks/x');
});

it('workflowState: the state, or missing on 404; enableWorkflow PUTs enable', async () => {
  const { gh, calls } = api({
    'GET /repos/o/r/actions/workflows/starquix-schedule.yml': json({ state: 'disabled_inactivity' }),
    'PUT /repos/o/r/actions/workflows/starquix-schedule.yml/enable': json({}, 204),
  });
  expect(await gh.workflowState('o', 'r', 'starquix-schedule.yml')).toBe('disabled_inactivity');
  await gh.enableWorkflow('o', 'r', 'starquix-schedule.yml');
  expect(calls[1].key).toBe('PUT /repos/o/r/actions/workflows/starquix-schedule.yml/enable');
  const missing = api({ 'GET /repos/o/r/actions/workflows/starquix-schedule.yml': json({}, 404) });
  expect(await missing.gh.workflowState('o', 'r', 'starquix-schedule.yml')).toBe('missing');
});
```

**Step 2:** Run `cd desktop && npm install libsodium-wrappers && npx vitest run test/git-github.test.mjs`. Expected:
FAIL, `gh.setSecret` is not a function.

**Step 3: Implement** in `createGithub`:

```js
  /** A repo Actions secret: sealed with the repo's public key (libsodium sealed box, as GitHub's docs show). */
  async function setSecret(owner, repo, name, value) {
    const { key, key_id } = (await api(`/repos/${owner}/${repo}/actions/secrets/public-key`)).body;
    await sodium.ready;
    const b64 = sodium.base64_variants.ORIGINAL;
    const sealed = sodium.crypto_box_seal(sodium.from_string(value), sodium.from_base64(key, b64));
    await api(`/repos/${owner}/${repo}/actions/secrets/${name}`, { method: 'PUT', body: JSON.stringify({ encrypted_value: sodium.to_base64(sealed, b64), key_id }) });
  }
  async function workflowState(owner, repo, file) {
    const { status, body } = await api(`/repos/${owner}/${repo}/actions/workflows/${file}`, {}, { allow: [404] });
    return status === 404 ? 'missing' : body.state;
  }
  const enableWorkflow = (owner, repo, file) => api(`/repos/${owner}/${repo}/actions/workflows/${file}/enable`, { method: 'PUT' });
```

Import it with `import sodium from 'libsodium-wrappers';` at the top, and add the 3 names to the returned object.

**Step 4:** Run the file. Expected: PASS. Then run `cd desktop && npm test` and compare against the baseline.

**Step 5: Commit** `desktop/package.json`, `desktop/package-lock.json`, `github.mjs` and the test with
`git commit -m "Scheduled posts: GitHub secret, workflow state and enable"`.

---

### Task 8: Desktop ops `scheduleSetup` and `scheduleStatus`, and the dialog's host section

**Files:**
- Modify: `desktop/src/git/ops.mjs` (add 2 entries to `OPS`)
- Modify: `app/src/services/git/gitClient.ts:106,176` (op names and typed methods)
- Modify: `app/src/components/CollectionsPanel/ScheduleDialog.tsx`, `CollectionsPanel.tsx`
- Test: `desktop/test/git-ops.test.mjs` (append), `ScheduleDialog.test.tsx` (append)

**Step 1: Write the failing desktop tests.** Copy the fake ctx and engine from the existing `git-ops.test.mjs` tests:

1. `scheduleSetup` on host `pages` writes `starquix-schedule.yml` and never calls `setSecret`.
2. `scheduleSetup` on `netlify` with `{ hook: 'https://api.netlify.com/build_hooks/x' }` calls
   `setSecret(owner, repo, 'STARQUIX_DEPLOY_HOOK', hook)` and writes the file.
3. `scheduleSetup` on `vercel` with `http://...` or `not a url` throws `invalid` and writes nothing.
4. `scheduleSetup` on `pages` when `ownPagesWorkflow` finds the repo's own workflow writes nothing and returns
   `{ wrote: false, own: '<file>' }`.
5. `scheduleStatus` when the state is `disabled_inactivity` calls `enableWorkflow` and returns `{ state: 'active', reenabled: true }`.
6. `scheduleSetup` on `netlify` with no hook, when `starquix-schedule.yml` already exists, calls no `setSecret` and
   succeeds. With no hook and no file, it throws `invalid`.

**Step 2:** Run. Expected: FAIL.

**Step 3: Implement** in `OPS`:

```js
  /** Scheduled posts: the daily workflow (and, for hook hosts, the deploy hook secret). Written into the folder; the next
   *  Publish sends it. */
  async scheduleSetup(ctx, engine, a) {
    const host = await engine.config(HOST);
    const gh = parseRemote(await engine.remote());
    if (!['pages', 'netlify', 'vercel', 'github'].includes(host) || !gh) throw fail('invalid', 'Publish the site to GitHub first');
    if (host === 'pages') {
      const own = await ownPagesWorkflow(engine.dir);
      if (own) return { wrote: false, own };
    } else if (a.hook || !(await scheduleFileExists(engine.dir))) { // a saved hook is reused: no paste on the next schedule
      const hook = str(a.hook, 'deploy hook URL', 2000);
      let https = false; try { https = new URL(hook).protocol === 'https:'; } catch { /* not a URL */ }
      if (!https) throw fail('invalid', 'Paste the deploy hook URL. It starts with https://');
      await ctx.github.setSecret(gh.owner, gh.repo, HOOK_SECRET, hook);
    }
    return { wrote: await writeScheduleFile(engine.dir, host) };
  },
  /** GitHub turns off scheduled workflows in public repos after 60 days without activity: turn ours back on. */
  async scheduleStatus(ctx, engine) {
    const gh = parseRemote(await engine.remote());
    if (!gh) return { state: 'none' };
    const state = await ctx.github.workflowState(gh.owner, gh.repo, SCHEDULE_WORKFLOW);
    if (state !== 'disabled_inactivity') return { state };
    await ctx.github.enableWorkflow(gh.owner, gh.repo, SCHEDULE_WORKFLOW);
    return { state: 'active', reenabled: true };
  },
```

Add `scheduleFileExists(dir)` to `schedule.mjs`, which checks that `.github/workflows/starquix-schedule.yml` exists.
Import it with `HOOK_SECRET`, `SCHEDULE_WORKFLOW` and `writeScheduleFile` from `./schedule.mjs`. `parseRemote` and
`ownPagesWorkflow` are already imported (`ops.mjs:7,9`). Check that `ownPagesWorkflow` returns the file name. If it
returns another shape, adapt `own`.

Renderer, `gitClient.ts`: add `'scheduleSetup', 'scheduleStatus'` to the op set at :106, plus methods next to
`cloudflarePublish` at :176:

```ts
    scheduleSetup: (hook?: string) => run<{ wrote: boolean; own?: string }>('scheduleSetup', { hook }),
    scheduleStatus: () => run<{ state: string; reenabled?: boolean }>('scheduleStatus', {}),
```

Dialog host section. Read the host from the status call `PublishFlow.tsx` already makes (grep `host` there):

| Host | The dialog shows | On Apply |
|---|---|---|
| `pages` | "GitHub rebuilds the site every day at 06:00 UTC." | `scheduleSetup()`. If `own` comes back: "Add `schedule: - cron: '0 6 * * *'` to `<own>`." |
| `netlify`, `vercel`, `github` | First schedule: a "Deploy hook URL" Field, with help text: Netlify: Site configuration, Build hooks. Vercel: Settings, Git, Deploy Hooks. Later schedules (`scheduleStatus().state` is not `missing` or `none`): "Deploy hook saved", plus a "Change" link that shows the Field. | `scheduleSetup(hook)` before any file write. An error leaves everything unwritten. |
| `cloudflare` | "Starquix publishes due posts while it runs. Turn on Open at login in Settings." | Nothing |
| none | "Publish the site once. The schedule starts with that publish." | Nothing |

Every host gets a last line: "Publish to send the schedule." A public repo (`private: false` in the repo info) gets one
more line: "Scheduled posts are readable in your public GitHub repo before their date."

`CollectionsPanel.tsx`: on mount, when any post is scheduled, call `scheduleStatus()` once per session. When the state
is `disabled_manually` or the call throws, show an `OperationNotice`: "Scheduled posts are paused: the daily GitHub
workflow is turned off."

**Step 4:** Run both test files, `cd desktop && npm test` and `cd app && npx vitest run`. Compare against the baseline.

**Step 5: Commit** with `git commit -m "Scheduled posts: workflow setup, hook secret, re-enable after 60 days"`.

---

### Task 9: Cloudflare catch-up op

**Files:**
- Modify: `desktop/src/git/engine.mjs` (add `textFilesAt`, `exportTree`)
- Modify: `desktop/src/site-build.mjs:55-96` (an optional `fill` replaces the folder copy)
- Modify: `desktop/src/git/ops.mjs` (`CF.uploadedOn` and `CF.catchUpError` keys, a `recordUpload` helper, the `cloudflareCatchUp` op)
- Test: `desktop/test/git-engine.test.mjs`, `desktop/test/site-build.test.mjs`, `desktop/test/git-ops.test.mjs`

**Step 1: Write the failing tests**

1. Engine: commit `src/content/blog/a.mdx` and `src/pages/index.astro`, then edit `a.mdx` in the folder.
   `textFilesAt(commit, 'src/content/')` returns only `a.mdx` with the committed text.
   `exportTree(commit, tmp)` writes both files with the committed text.
2. site-build: `buildSite(dir, { fill })` calls `fill(site)` and does not copy `dir`. Use the test runner stub the
   existing site-build tests use.
3. ops `cloudflareCatchUp`, with a fake engine config, `ctx.build` and `ctx.cloudflare`:
   - It does nothing when the host is not cloudflare, there is no published commit, or `uploadedOn` is today.
   - It does nothing when no post date falls in (uploadedOn, today].
   - When a post is due, it builds with a `fill` that exports the published commit, uploads to the stored Worker, and
     sets `uploadedOn` to today and a fresh `probe`.
   - When signed in to another Cloudflare account, it throws `invalid` and stores `catchUpError`.

**Step 2:** Run. Expected: FAIL.

**Step 3: Implement**

`engine.mjs`. Follow the `git.walk` pattern at :76 and :272. Check the isomorphic-git docs to confirm that `map`
returning `null` skips a subtree. If it does not, filter inside `map`.

```js
  /** path → text of commit `oid`'s blobs under `prefix` (the published version's posts). */
  async function textFilesAt(oid, prefix) {
    const out = new Map();
    await git.walk({ ...base, trees: [git.TREE({ ref: oid })], map: async (f, [e]) => {
      if (f !== '.' && !f.startsWith(prefix) && !prefix.startsWith(`${f}/`)) return null;
      if (f.startsWith(prefix) && await e.type() === 'blob') out.set(f, new TextDecoder().decode(await e.content()));
      return true;
    } });
    return out;
  }
  /** Every blob of commit `oid` written under `dest`.
   *  shortcut: a symlink is written as a file holding its target; sites rarely commit links. */
  async function exportTree(oid, dest) {
    await git.walk({ ...base, trees: [git.TREE({ ref: oid })], map: async (f, [e]) => {
      if (f === '.' || await e.type() !== 'blob') return true;
      const file = path.join(dest, f);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, await e.content());
      return true;
    } });
  }
```

`site-build.mjs`: `inCopy(projectDir, tmpRoot, use, fill)` runs `fill ? await fill(site) : await fs.cp(...)` and keeps
the `node_modules` link. `buildSite(projectDir, { ..., fill } = {})` passes `fill` through.

`ops.mjs`. Import `isDue`, `postDates` and `todayUtc` from `./schedule.mjs`. Move the lines at :402-405 into a helper
and call it from `cloudflarePublish`:

```js
/** What "Live" and the catch-up read after an upload: the Worker tag, the probe page, the upload day. */
async function recordUpload(engine, files, tag) {
  await engine.setConfig(CF.tag, tag);
  const page = files.find(f => f.path === '/index.html') ?? files.find(f => f.path.endsWith('.html'));
  await engine.setConfig(CF.probe, `${pageHash(page.bytes)} ${page.path.replace(/index\.html$/, '')}`);
  await engine.setConfig(CF.uploadedOn, todayUtc());
}
```

```js
  /** Scheduled posts on Cloudflare: a post of the last PUBLISHED version came due after the last upload → rebuild that
   *  version (never the folder: unpublished edits stay unpublished) and upload it. */
  async cloudflareCatchUp(ctx, engine) {
    const today = todayUtc();
    const [host, commit, uploadedOn = '', worker, accountId] = await Promise.all([engine.config(HOST),
      engine.config(CF.published), engine.config(CF.uploadedOn), engine.config(CF.worker), engine.config(CF.account)]);
    if (host !== 'cloudflare' || !commit || !worker || uploadedOn >= today) return { ran: false };
    if (!isDue(postDates(await engine.textFilesAt(commit, 'src/content/')), uploadedOn, today)) return { ran: false };
    try {
      const account = await signedInAccount(ctx.cloudflare);
      if (account.id !== accountId) throw fail('invalid', 'Sign in to the Cloudflare account this site was published with');
      const files = await ctx.build(engine.dir, { fill: site => engine.exportTree(commit, site) });
      await recordUpload(engine, files, await ctx.cloudflare.upload(account.id, worker, files));
      await engine.setConfig(CF.catchUpError, undefined);
      return { ran: true };
    } catch (e) { await engine.setConfig(CF.catchUpError, e.message); throw e; }
  },
```

Return `catchUpError` from the Cloudflare status op the Publish panel reads (grep `CF.probe` reads in `ops.mjs`).
Show it in `CloudflarePublish.tsx` as "Scheduled post not published: <message>".

**Step 4:** Run the 3 test files, then `cd desktop && npm test`. Compare against the baseline.

**Step 5: Commit** with `git commit -m "Scheduled posts: Cloudflare catch-up rebuilds the published version"`.

---

### Task 10: Run the catch-up on launch, hourly and on wake

**Files:**
- Modify: `desktop/src/main.mjs`
- Test: `desktop/test/schedule-loop.test.mjs` (the loop as a small exported function with injected `list`, `run`, `setInterval`, `powerMonitor`)

**Step 1: Write the failing test.** `startCatchUp({ list, run, every, onResume })` calls `run(dir)` for each project
on start, on each interval tick and on resume. A thrown `run` for one project does not stop the others. Two ticks
that overlap run once.

**Step 2:** Run. Expected: FAIL.

**Step 3: Implement**

- Put `startCatchUp` in `desktop/src/schedule-loop.mjs`. It holds an in-flight flag and catches and logs each project
  error with `console.error('[schedule]', dir, e.message)`.
- In `main.mjs`, after the git context exists: `list` is the project folders from `createProjects` (read its API
  in `desktop/src/projects.mjs:41`). shortcut: only projects in the Starquix projects folder are checked; folders
  opened from elsewhere wait until the user opens them.
- `run(dir)` must go through the same per-project op lane as the `handle('git', (id, lease, op, args) => …)` handler
  at `main.mjs:216`, so a catch-up never overlaps a user's Publish. Read that handler and reuse its lane call.
- Wire it as `every = cb => setInterval(cb, HOUR)` and `onResume = cb => powerMonitor.on('resume', cb)`. Start it
  5 s after ready, as `update-check.mjs:50` does.

**Step 4:** Run the test and `cd desktop && npm test`.

**Step 5: Commit** with `git commit -m "Scheduled posts: catch-up on launch, hourly and after sleep"`.

---

### Task 11: Open at login with a menu bar icon

**Files:**
- Modify: `desktop/src/main.mjs:267`, the settings IPC (grep `ipcMain.handle('settings` or the existing settings store in `desktop/src`)
- Modify: the app Settings screen (grep the settings panel that holds AI settings), adding one `toggle` Row "Open at login"
- Test: `desktop/test/login-item.test.mjs` for the pure decision `keepRunning({ openAtLogin })`

**Step 1: Write the failing test.** `keepRunning({ openAtLogin: true })` is true and `keepRunning({ openAtLogin: false })`
is false. `launchHidden({ wasOpenedAtLogin: true, argv: [] })` is true, and `launchHidden({ argv: ['--hidden'] })` is true.

**Step 2:** Run. Expected: FAIL.

**Step 3: Implement**

- The toggle calls `app.setLoginItemSettings({ openAtLogin, args: ['--hidden'] })`. On macOS, `wasOpenedAtLogin`
  answers the launch. On Windows, the `--hidden` arg does.
- A hidden launch creates no window. It shows a `Tray` with "Open Starquix" and "Quit Starquix", and on macOS calls
  `app.dock.hide()`.
- `window-all-closed` quits only when `keepRunning` is false. Otherwise the Tray stays, and on macOS the dock icon hides.
- "Quit Starquix" goes through the existing `before-quit` flush at `main.mjs:257`.

**Step 4:** Run the test and `cd desktop && npm test`. Then on a Mac: turn the toggle on, log out and in, and confirm
the menu bar icon and that no window opens. Close the window and confirm the app keeps running.

**Step 5: Commit** with `git commit -m "Scheduled posts: Open at login with a menu bar icon"`.

---

### Task 12: Final gate

1. Re-run every Task 0 command. Report "baseline N failing {names} → now N failing {names}".
2. Run `cd app && npm run test:run`, which includes the 3 lints.
3. Manual, GitHub Pages: schedule 3 posts in a test site (yesterday, today, tomorrow), publish, and open the live
   site: 2 posts. Run the "Scheduled posts" workflow by hand and confirm it dispatches `starquix-pages.yml`. Check
   again the next day: 3 posts.
4. Manual, Netlify: paste a build hook, publish, and run the workflow by hand. The Netlify deploy log shows a hook-triggered build.
5. Manual, Cloudflare: publish with a post dated tomorrow, leave Starquix open overnight or set the Mac clock
   forward, and confirm the upload and the post on the workers.dev address.
6. Manual, canvas: the scheduled post still shows and edits in the editor.

## Unverified items to confirm while building

- GitHub turns off scheduled workflows after 60 days in public repos (GitHub docs, not tested).
- `GITHUB_TOKEN` can start a `workflow_dispatch` run (GitHub docs say dispatch is the exception to the no-trigger rule).
- `@astrojs/sitemap` leaves out the routes the gate removes.
- isomorphic-git `walk`: `map` returning `null` skips a subtree.
