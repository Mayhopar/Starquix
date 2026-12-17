import { describe, it, expect, vi, beforeEach } from 'vitest';

const localFetch = vi.hoisted(() => vi.fn());
vi.mock('@/utils/sqLocalBase', async importOriginal => ({ ...(await importOriginal<typeof import('@/utils/sqLocalBase')>()), localFetch }));
import { readLocalFileOrNull } from '../localElementSource';

describe('readLocalFileOrNull', () => {
  beforeEach(() => localFetch.mockReset());
  it('is null when the route flags the file missing', async () => {
    localFetch.mockResolvedValue(new Response('', { headers: { 'X-Sq-Missing': '1' } }));
    expect(await readLocalFileOrNull('AGENTS.md')).toBeNull();
    expect(localFetch.mock.calls[0][0]).toContain('probe=1');
  });
  it('returns the text, keeping a BOM', async () => {
    localFetch.mockResolvedValue(new Response('\uFEFFhello'));
    expect(await readLocalFileOrNull('AGENTS.md')).toBe('\uFEFFhello');
  });
  it('a 404 reads as missing', async () => {
    localFetch.mockResolvedValue(new Response('', { status: 404 }));
    expect(await readLocalFileOrNull('AGENTS.md')).toBeNull();
  });
  it('rejects on a non-OK response', async () => {
    localFetch.mockResolvedValue(new Response('x', { status: 500 }));
    await expect(readLocalFileOrNull('AGENTS.md')).rejects.toThrow('500');
  });
});
