// Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md): Cloudflare has no cron of ours, so the app uploads
// due posts itself. One pass = `run(project)` for every project, one at a time; a pass already running skips the next.

/** Runs a pass now, on each `every` tick and after each wake (`onResume`). Returns the first pass. */
export function startCatchUp({ list, run, every, onResume }) {
  let running = false;
  async function pass() {
    if (running) return;
    running = true;
    try {
      const projects = await list().catch(e => { console.error('[schedule]', 'projects', e.message); return []; });
      for (const project of projects) {
        await run(project).catch(e => console.error('[schedule]', project, e.message));
      }
    } finally { running = false; }
  }
  every(pass);
  onResume(pass);
  return pass();
}
