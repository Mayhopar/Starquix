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
