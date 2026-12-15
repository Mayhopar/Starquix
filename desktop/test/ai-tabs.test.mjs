import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cleanTabs, readTabs, writeTabs } from '../src/ai-tabs.mjs';

it('cleanTabs keeps well-formed tabs only, once each, and an active id that exists', () => {
  expect(cleanTabs({ activeId: 'gone', tabs: [
    { id: 'c1', kind: 'claude', sessionId: 'abc-1', view: 'terminal', extra: 1 },
    { id: 't1', kind: 'terminal' }, { id: 'x', kind: 'gemini' }, { id: 'bad id', kind: 'builtin' },
    { id: 'c2', kind: 'codex', sessionId: '$(boom)' }, { id: 'c1', kind: 'builtin' }] }))
    .toEqual({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude', sessionId: 'abc-1', view: 'terminal' },
      { id: 't1', kind: 'terminal' }, { id: 'c2', kind: 'codex' }] });
  expect(cleanTabs(null)).toEqual({ tabs: [], activeId: null });
});

it('writeTabs then readTabs round-trips; a missing or broken file reads as no tabs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-'));
  await expect(readTabs(dir)).resolves.toEqual({ tabs: [], activeId: null });
  await writeTabs(dir, { activeId: 't1', tabs: [{ id: 't1', kind: 'terminal' }] });
  await expect(readTabs(dir)).resolves.toEqual({ activeId: 't1', tabs: [{ id: 't1', kind: 'terminal' }] });
  fs.writeFileSync(path.join(dir, '.sq/ai-tabs.json'), '{oops');
  await expect(readTabs(dir)).resolves.toEqual({ tabs: [], activeId: null });
});
