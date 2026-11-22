// Pure helpers for the studio CLI (tested in lib.test.mjs).

/** A repo / Worker-safe id: [a-z0-9-], ≤ 40 chars, never empty. */
export function slug(name) {
  const s = String(name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s || 'site';
}

// Every build stamps the commit it was built from; the agent polls /sq-build.txt to know a preview or deploy is up.
// `git rev-parse HEAD` first: live 2026-11-22, the first build Cloudflare ran when the Worker was created from the
// Artifacts repo had WORKERS_CI_COMMIT_SHA = "main"; push builds had the sha. A deploy with neither writes "local".
export const BUILD_COMMAND = 'npm run build && node -e "let s=\'\';try{s=require(\'node:child_process\').execSync(\'git rev-parse HEAD\').toString().trim()}catch{}require(\'node:fs\').writeFileSync(\'dist/sq-build.txt\',s||process.env.WORKERS_CI_COMMIT_SHA||\'local\')"';

/** The site's wrangler.jsonc: an assets-only Worker (as Starquix's own Cloudflare publish), built by Workers Builds. */
export function siteWrangler(worker) {
  return `${JSON.stringify({
    name: worker,
    compatibility_date: '2026-09-01',
    assets: { directory: './dist', html_handling: 'auto-trailing-slash', not_found_handling: '404-page' },
    build: { command: BUILD_COMMAND },
    workers_dev: true,
    preview_urls: true,
    previews: {}, // `wrangler preview` (Builds' preview command) refuses a config without it — live 2026-11-22
  }, null, 2)}\n`;
}

/** The first workers.dev URL in wrangler's output. */
export const workersDevUrl = out => /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(String(out))?.[0] ?? null;

/** wrangler `--json` output can carry banner lines: parse from the first `{`. */
export function parseJson(out) {
  const s = String(out); const i = s.indexOf('{');
  if (i < 0) throw new Error('wrangler printed no JSON');
  return JSON.parse(s.slice(i, s.lastIndexOf('}') + 1));
}

/** `wrangler artifacts … --json` field names are not documented: accept the binding's names and a `result` wrapper. */
export const remoteOf = j => j?.remote ?? j?.result?.remote ?? null;
export const tokenOf = j => j?.plaintext ?? j?.token ?? j?.result?.plaintext ?? j?.result?.token ?? null;

export const startLink = (bot, code) => `https://t.me/${bot}?start=${code}`;
/** Cloudflare's account-picker deep link to the Worker's settings (Builds lives there). */
export const settingsLink = worker => `https://dash.cloudflare.com/?to=/:account/workers/services/view/${worker}/production/settings`;
