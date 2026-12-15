import { describe, it, expect, vi, beforeEach } from 'vitest';

async function load() {
  vi.resetModules();
  return import('../webBoot');
}

describe('webBoot', () => {
  let m: Awaited<ReturnType<typeof load>>;
  beforeEach(async () => { m = await load(); });

  it('walks the steps in order: gate, container, project start, first page', () => {
    const seen: string[] = [];
    m.subscribeWebBootStep(() => seen.push(m.getWebBootStep()));
    expect(m.getWebBootStep()).toBe('session');
    m.webBoot.serverUp(); // the container answering before the session is known changes nothing visible
    expect(m.getWebBootStep()).toBe('session');
    m.webBoot.session(true);
    m.webBoot.project(false);
    m.webBoot.project(true);
    expect(seen).toEqual(['project', 'page']); // the server was already up: past it as soon as the session is
  });

  it('a lost container sends it back to starting the server; an ended session back to the gate', () => {
    m.webBoot.session(true); m.webBoot.serverUp(); m.webBoot.project(true);
    m.webBoot.serverLost();
    expect(m.getWebBootStep()).toBe('server');
    m.webBoot.serverUp();
    expect(m.getWebBootStep()).toBe('project');
    m.webBoot.session(false);
    expect(m.getWebBootStep()).toBe('session');
    m.webBoot.session(true);
    expect(m.getWebBootStep()).toBe('server');
  });

  it('opening another project shows its start again', () => {
    m.webBoot.session(true); m.webBoot.serverUp(); m.webBoot.project(true);
    m.webBoot.project(false);
    expect(m.getWebBootStep()).toBe('project');
  });
});
