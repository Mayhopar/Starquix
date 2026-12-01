import { describe, expect, it } from 'vitest';
import { BUILD_COMMAND, parseJson, remoteOf, settingsLink, siteWrangler, slug, startLink, tokenOf, workersDevUrl } from './lib.mjs';

describe('studio CLI helpers', () => {
  it('slug: DNS/repo safe, never empty', () => {
    expect(slug('Café Acme — Site')).toBe('cafe-acme-site');
    expect(slug('---')).toBe('site');
    expect(slug('a'.repeat(60))).toHaveLength(40);
  });

  it('siteWrangler: assets-only Worker from dist, built with the commit marker, previews on', () => {
    const c = JSON.parse(siteWrangler('sq-acme'));
    expect(c).toMatchObject({ name: 'sq-acme', assets: { directory: './dist', not_found_handling: '404-page' }, workers_dev: true, preview_urls: true, previews: {} });
    expect(c.build.command).toBe(BUILD_COMMAND);
    expect(BUILD_COMMAND).toContain("execSync('git rev-parse HEAD')");
    expect(BUILD_COMMAND).toContain("writeFileSync('dist/sq-build.txt',s||process.env.WORKERS_CI_COMMIT_SHA||'local')");
  });

  it('workersDevUrl: first workers.dev URL in wrangler output', () => {
    expect(workersDevUrl('Uploaded sq-acme (2.1 sec)\nDeployed sq-acme triggers\n  https://sq-acme.jane.workers.dev\nCurrent Version ID: x')).toBe('https://sq-acme.jane.workers.dev');
    expect(workersDevUrl('no url')).toBeNull();
  });

  it('parseJson + field pickers tolerate banners and unknown wrappers', () => {
    const j = parseJson('⛅️ wrangler 4.166.0\n-----\n{"name":"acme","remote":"https://a.artifacts.cloudflare.net/git/starquix/acme.git"}\n');
    expect(remoteOf(j)).toBe('https://a.artifacts.cloudflare.net/git/starquix/acme.git');
    expect(tokenOf({ plaintext: 'art?expires=1' })).toBe('art?expires=1');
    expect(tokenOf({ result: { token: 't' } })).toBe('t');
    expect(() => parseJson('nothing')).toThrow();
  });

  it('links', () => {
    expect(startLink('JaneStudioBot', 'abc_-1')).toBe('https://t.me/JaneStudioBot?start=abc_-1');
    expect(settingsLink('sq-acme')).toBe('https://dash.cloudflare.com/?to=/:account/workers/services/view/sq-acme/production/settings');
  });
});
