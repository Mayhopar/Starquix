import { expect, it, vi } from 'vitest';
import { findProgram, loginPath } from '../src/agent-path.mjs';

it('loginPath reads the PATH between the marks, past a banner the rc files print', async () => {
  const run = vi.fn(async () => 'Welcome!\n__SQ_PATH__/opt/homebrew/bin:/usr/bin__SQ_PATH__');
  await expect(loginPath({ env: { SHELL: '/bin/zsh', PATH: '/usr/bin' }, platform: 'darwin', run }))
    .resolves.toBe('/opt/homebrew/bin:/usr/bin');
  expect(run).toHaveBeenCalledWith('/bin/zsh', ['-ilc', expect.any(String)]);
});

it('loginPath falls back to the inherited PATH when the shell fails; Windows uses its own as is', async () => {
  const run = async () => { throw new Error('timeout'); };
  await expect(loginPath({ env: { SHELL: '/bin/zsh', PATH: '/usr/bin' }, platform: 'darwin', run })).resolves.toBe('/usr/bin');
  await expect(loginPath({ env: { Path: 'C:\\bin' }, platform: 'win32', run })).resolves.toBe('C:\\bin');
});

it('findProgram takes the first match on PATH and skips the Starquix shims', () => {
  const have = new Set(['/u/.starquix-mcp/shims/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude']);
  const isFile = f => have.has(f);
  expect(findProgram('claude', '/u/.starquix-mcp/shims:/opt/homebrew/bin:/usr/local/bin',
    { skipDirs: ['/u/.starquix-mcp/shims'], platform: 'darwin', isFile })).toBe('/opt/homebrew/bin/claude');
  expect(findProgram('codex', '/opt/homebrew/bin', { platform: 'darwin', isFile })).toBeNull();
});

it('findProgram tries .exe, .cmd and .bat on Windows', () => {
  expect(findProgram('codex', 'C:\\Windows;C:\\npm', { platform: 'win32', isFile: f => f === 'C:\\npm\\codex.cmd' }))
    .toBe('C:\\npm\\codex.cmd');
});
