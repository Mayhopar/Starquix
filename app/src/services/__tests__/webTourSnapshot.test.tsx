import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

vi.mock('@/db', () => ({ db: { assets: { get: async () => undefined } }, getAssetBlob: () => new Blob() }));
vi.mock('@/services/webDesktop', () => ({ isWebDemo: () => true }));

const routes = ['/', '/1-edit'];
const fetchMock = vi.fn(async () => new Response(JSON.stringify(routes), { headers: { 'content-type': 'application/json' } }));

async function load() {
  vi.resetModules(); // module state: one fresh tour per page load
  const snap = await import('../webTourSnapshot');
  const { BootCoverOverlay } = await import('@/components/Canvas/BootCoverOverlay');
  return { ...snap, BootCoverOverlay };
}

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

describe('webTourSnapshot', () => {
  it('maps the fresh tour\'s pages to snapshot URLs, and nothing else', async () => {
    const { offerTourSnapshot, tourSnapshotUrl } = await load();
    expect(tourSnapshotUrl('t1', '/')).toBeNull();
    await offerTourSnapshot('t1');
    expect(fetchMock).toHaveBeenCalledWith('/api/tour-snapshot/pages.json', { cache: 'no-cache' });
    expect(tourSnapshotUrl('t1', '/')).toBe('/api/tour-snapshot/');
    expect(tourSnapshotUrl('t1', null)).toBe('/api/tour-snapshot/');
    expect(tourSnapshotUrl('t1', '/1-edit/')).toBe('/api/tour-snapshot/1-edit/');
    expect(tourSnapshotUrl('t1', '/blog')).toBeNull(); // a page the snapshot does not have
    expect(tourSnapshotUrl('other', '/')).toBeNull(); // another project
  });

  it('a fresh sample has its own snapshot folder', async () => {
    const { offerTourSnapshot, tourSnapshotUrl } = await load();
    await offerTourSnapshot('s1', 'sample');
    expect(fetchMock).toHaveBeenCalledWith('/api/sample-snapshot/pages.json', { cache: 'no-cache' });
    expect(tourSnapshotUrl('s1', '/1-edit')).toBe('/api/sample-snapshot/1-edit/');
  });

  it('no snapshot when pages.json is missing (the SPA fallback is HTML) or the fetch fails', async () => {
    const { offerTourSnapshot, tourSnapshotUrl } = await load();
    fetchMock.mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    await offerTourSnapshot('t1');
    expect(tourSnapshotUrl('t1', '/')).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(offerTourSnapshot('t1')).resolves.toBeUndefined();
    expect(tourSnapshotUrl('t1', '/')).toBeNull();
  });

  it('the boot overlay shows the snapshot until the canvas is ready, then never again', async () => {
    const { offerTourSnapshot, tourSnapshotUrl, BootCoverOverlay } = await load();
    const plain = render(<BootCoverOverlay projectId="t1" pagePath="/" />);
    expect(plain.queryByTestId('web-tour-snapshot')).toBeNull();
    expect(plain.getByTestId('web-boot-steps')).toBeTruthy();
    await act(() => offerTourSnapshot('t1'));
    const frame = plain.getByTestId('web-tour-snapshot').querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('/api/tour-snapshot/');
    expect(frame.getAttribute('sandbox')).toBe('');
    // The big status card says it is a preview and how far the server is (step 1 of 4: the browser check).
    expect(plain.getByTestId('web-tour-snapshot-status').textContent).toMatch(/Starting your private server.*Step 1 of 4.*preview/);
    plain.rerender(<BootCoverOverlay projectId="t1" pagePath="/1-edit" />);
    expect(plain.getByTestId('web-tour-snapshot').querySelector('iframe')!.getAttribute('src')).toBe('/api/tour-snapshot/1-edit/');
    plain.unmount(); // the canvas is ready
    await waitFor(() => expect(tourSnapshotUrl('t1', '/')).toBeNull());
    expect(render(<BootCoverOverlay projectId="t1" pagePath="/" />).queryByTestId('web-tour-snapshot')).toBeNull();
  });
});
