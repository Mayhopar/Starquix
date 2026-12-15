// Project tabs (owner 2026-12-13, docs/plans/2026-12-13-project-tabs-ledger.md): one page per open project, kept running
// while hidden, so its chat, terminal agent and MCP session keep working while the user is on Home or in another tab.
// Home is the window's own page; a tab is a view over it. This file holds the tab list; main.mjs makes the views.
import { assertProjectId } from './projects.mjs';

const cleanName = name => (typeof name === 'string' ? name.trim().slice(0, 200) : '') || 'Untitled';

/**
 * makeView(id) → { webContents, show(visible), load(), destroy() }; flushPage(webContents) → Promise (quit-flush.mjs);
 * stop(id) → Promise, stops the project's session; emit(state) → every page.
 */
export function createTabs({ makeView, flushPage, stop, emit }) {
  const tabs = []; let active = null;
  const closing = new Map(); // id → its close, which a reopen of that project waits for
  const find = id => tabs.find(t => t.id === id);
  const byPage = contents => tabs.find(t => t.view.webContents === contents);
  const state = () => ({ tabs: tabs.map(({ id, name, working }) => ({ id, name, working })), active });
  const publish = () => { for (const t of tabs) t.view.show(t.id === active); emit(state()); };

  return {
    state,
    /** Every tab's page (IPC senders, flush on quit). */
    pages: () => tabs.map(t => t.view.webContents),
    /** The page showing project `id`, for events that carry its id; null when it has no tab. */
    page: id => find(id)?.view.webContents ?? null,
    /** Home picked a project, or + made one: its tab becomes active, opened if it has none. */
    async open(id, name) {
      assertProjectId(id);
      await closing.get(id); // a closing tab of it stops its session first: the new page starts a fresh one
      let tab = find(id);
      if (!tab) { tab = { id, name: cleanName(name), working: false, view: makeView(id) }; tabs.push(tab); tab.view.load(); }
      active = id; publish();
    },
    activate(id) { if (find(id) && active !== id) { active = id; publish(); } },
    home() { if (active !== null) { active = null; publish(); } },
    /** X: the strip drops it at once; its page pushes what it holds, then goes, then its session stops. */
    close(id) {
      const tab = find(id); if (!tab) return closing.get(id) ?? Promise.resolve();
      const i = tabs.indexOf(tab); tabs.splice(i, 1);
      if (active === id) active = (tabs[i] ?? tabs[i - 1])?.id ?? null; // right neighbour, else left, else Home
      tab.view.show(false); publish();
      const done = (async () => {
        try { await flushPage(tab.view.webContents); } finally {
          tab.view.destroy();
          await Promise.resolve(stop(id)).catch(error => console.error('[tab close]', error)); // a stuck stop never blocks a reopen
          closing.delete(id);
        }
      })();
      closing.set(id, done);
      return done;
    },
    /** A tab's page tells its project name or whether an agent works in it; Home renaming a project names its tab
     *  (`id`). Only a change reaches the pages. */
    report(contents, { id, name, working } = {}) {
      const tab = byPage(contents) ?? (id !== undefined && working === undefined ? find(id) : undefined); if (!tab) return;
      const next = { name: name === undefined ? tab.name : cleanName(name), working: working === undefined ? tab.working : working === true };
      if (next.name === tab.name && next.working === tab.working) return;
      Object.assign(tab, next); emit(state());
    },
  };
}
