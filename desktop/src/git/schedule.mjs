// Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md). GitHub runs `schedule` only from the default branch's
// workflow files, so this file is separate from starquix-pages.yml: for Pages it dispatches that workflow on the site
// branch; for Netlify, Vercel and a repo-only site it calls the host's deploy hook.
// shortcut: Publish pushes this file to the site branch; a site branch that is not the default branch never runs it.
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
