import { expect, it, vi } from 'vitest';
import { createTabs } from '../src/tabs.mjs';

function rig({ flushPage = async () => 'flushed', stop = async () => {} } = {}) {
  const views = []; const emitted = [];
  const tabs = createTabs({
    makeView: id => {
      const view = { id, visible: null, loaded: 0, destroyed: false, webContents: { id: `wc-${id}` },
        show(v) { this.visible = v; }, load() { this.loaded++; }, destroy() { this.destroyed = true; } };
      views.push(view); return view;
    },
    flushPage, stop, emit: s => emitted.push(s),
  });
  const shown = () => views.filter(v => !v.destroyed && v.visible).map(v => v.id);
  return { tabs, views, emitted, shown };
}

it('opens a tab per project; picking an open project only switches to it', async () => {
  const { tabs, views, shown } = rig();
  await tabs.open('a', 'Site A'); await tabs.open('b', 'Site B'); await tabs.open('a', 'ignored');
  expect(views.map(v => [v.id, v.loaded])).toEqual([['a', 1], ['b', 1]]);
  expect(tabs.state()).toEqual({ active: 'a', tabs: [{ id: 'a', name: 'Site A', working: false }, { id: 'b', name: 'Site B', working: false }] });
  expect(shown()).toEqual(['a']);
  tabs.home(); expect(tabs.state().active).toBe(null); expect(shown()).toEqual([]);
  tabs.activate('b'); expect(shown()).toEqual(['b']);
  tabs.activate('nope'); expect(tabs.state().active).toBe('b');
});

it('refuses an id that is not a project folder name', async () => {
  const { tabs } = rig();
  for (const id of ['../x', '', 'a/b', 42, 'CON', 'nul']) await expect(tabs.open(id, 'n')).rejects.toThrow('Invalid project id');
});

it('closing the active tab activates its right neighbour, else its left, else Home', async () => {
  const { tabs } = rig();
  for (const id of ['a', 'b', 'c']) await tabs.open(id, id);
  tabs.activate('b'); await tabs.close('b'); expect(tabs.state().active).toBe('c');
  await tabs.close('c'); expect(tabs.state().active).toBe('a');
  await tabs.open('d', 'd'); tabs.activate('a'); await tabs.close('d'); expect(tabs.state().active).toBe('a'); // inactive: unchanged
  await tabs.close('a'); expect(tabs.state()).toEqual({ active: null, tabs: [] });
});

it('close: off the strip at once, then the page flushes, then it goes, then its session stops', async () => {
  const order = []; let flushed;
  const { tabs, views, emitted } = rig({
    flushPage: wc => { order.push(`flush ${wc.id}`); return new Promise(r => { flushed = r; }); },
    stop: async id => { order.push(`stop ${id}`); },
  });
  await tabs.open('a', 'A');
  const done = tabs.close('a');
  expect(emitted.at(-1)).toEqual({ active: null, tabs: [] });
  expect(views[0].visible).toBe(false); expect(views[0].destroyed).toBe(false);
  flushed('flushed'); await done;
  expect(views[0].destroyed).toBe(true); expect(order).toEqual(['flush wc-a', 'stop a']);
});

it('reopening a project while its tab closes waits for its session to stop, then opens a fresh page', async () => {
  let stopped;
  const { tabs, views } = rig({ stop: () => new Promise(r => { stopped = r; }) });
  await tabs.open('a', 'A');
  const closing = tabs.close('a');
  const reopening = tabs.open('a', 'A');
  await Promise.resolve(); await Promise.resolve();
  expect(views).toHaveLength(1);
  stopped(); await closing; await reopening;
  expect(views).toHaveLength(2); expect(views[1].loaded).toBe(1); expect(tabs.state().active).toBe('a');
});

it('a failing stop is logged and never blocks a reopen', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { tabs, views } = rig({ stop: async () => { throw new Error('stuck'); } });
  await tabs.open('a', 'A'); await tabs.close('a'); await tabs.open('a', 'A');
  expect(views).toHaveLength(2); expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
});

it('a page reports its name and working state; only changes reach the pages; strangers are ignored', async () => {
  const { tabs, views, emitted } = rig();
  await tabs.open('a', 'A'); const before = emitted.length;
  tabs.report(views[0].webContents, { working: true });
  tabs.report(views[0].webContents, { working: true });
  tabs.report(views[0].webContents, { name: '  ' });
  tabs.report({ id: 'stranger' }, { name: 'X' });
  tabs.report(views[0].webContents, { working: 'yes' });
  expect(emitted.slice(before).map(s => s.tabs[0])).toEqual([
    { id: 'a', name: 'A', working: true }, { id: 'a', name: 'Untitled', working: true }, { id: 'a', name: 'Untitled', working: false },
  ]);
  tabs.report({ id: 'home' }, { id: 'a', name: 'Renamed on Home' }); // Home names a tab by its id
  tabs.report({ id: 'home' }, { id: 'a', working: true }); // only a tab's own page says it works
  expect(tabs.state().tabs[0]).toEqual({ id: 'a', name: 'Renamed on Home', working: false });
  expect(tabs.page('a')).toBe(views[0].webContents); expect(tabs.page('zz')).toBe(null);
});
