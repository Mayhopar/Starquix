// Ledger numbers: "sheet N" = docs/plans/2026-10-20-publish-sheet-design.md; bare = docs/plans/2026-10-14-github-publish-design.md;
// "into N"/E… = docs/plans/2026-10-18-publish-into-existing-repo-design.md; "site N"/B…/R… =
// docs/plans/2026-10-20-publish-branch-selection-design.md; "prepublish N" = docs/plans/2026-10-20-prepublish-type-check-design.md.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import React from 'react';

vi.mock('@/assets/icons', () => { // each icon a span naming it (data-icon)
  const stubs = new Map<string, (props: Record<string, unknown>) => React.ReactElement>();
  const stub = (name: string) => stubs.get(name) ?? stubs.set(name, props => React.createElement('span', { ...props, 'data-icon': name })).get(name)!;
  return new Proxy({}, { get: (_t, prop) => (prop === 'then' ? undefined : stub(String(prop))), has: () => true });
});
vi.mock('@/services/desktopDriver', () => ({ desktopDriver: {} }));
vi.mock('@/services/durableEdits/sourceMaterialization', () => ({ awaitProjectFiles: vi.fn() }));
const seo = vi.hoisted(() => ({ ensureSiteAddress: vi.fn(async (_url: string) => {}) }));
vi.mock('@/store/seo/seoFiles', () => seo);
vi.mock('@/services/numbers', () => ({ count: vi.fn(), countOnce: vi.fn(), countWeekly: vi.fn() }));

import { PublishFlow } from './PublishFlow';
import { count, countOnce, countWeekly } from '@/services/numbers';
import { GitError, type DeployStatus, type GitClient, type GitStatus, type RepoPreview, type RepoSummary } from '@/services/git/gitClient';

const USER = { login: 'oleg', name: 'Oleg', email: null, avatarUrl: '', id: 7 };
const REPO = { remote: 'https://github.com/oleg/site.git', github: { owner: 'oleg', repo: 'site' } };
function status(over: Partial<GitStatus> = {}): GitStatus {
  return { initialized: true, branch: 'main', changed: 0, files: [], merging: false, conflicts: null,
    remote: null, github: null, ahead: 0, behind: 0, user: USER, host: null, pagesStale: false, pagesWorkflow: null, ...over };
}
const D = (over: Partial<DeployStatus> = {}): DeployStatus => ({ state: 'none', url: null, liveUrl: null, liveBranch: 'main', defaultBranch: 'main', siteBlocked: false, ...over });
const REPOS: RepoSummary[] = [{ owner: 'oleg', repo: 'site', private: false, pushedAt: '2025-02-06T21:49:54Z' },
  { owner: 'acme', repo: 'docs', private: true, pushedAt: '2025-01-01T12:00:00Z' }];
const PREVIEW = (over: Partial<RepoPreview> = {}): RepoPreview => ({ owner: 'oleg', repo: 'site', branch: 'main', private: false, large: false,
  empty: false, astro: true, changed: 11, added: 27, removed: ['src/components/FeaturedWorkList.astro', 'src/components/WorkList.astro'],
  removedCount: 2, dropped: { node_modules: 15554 }, kept: ['.astro/', '.gitignore', '.vscode/'], host: 'vercel', pagesWorkflow: null, ...over });
const CF = { connected: true, account: { id: 'acc1', name: 'Mine' }, accounts: [], worker: null, published: false, domain: null, offline: null };
const CF_LIVE = { ...CF, worker: { name: 'my-site', url: 'https://my-site.oleg.workers.dev', reachable: true }, published: true };
function fakeClient(s: GitStatus, over: Record<string, unknown> = {}, deploys: DeployStatus[] = [D()]) {
  const log: string[] = [];
  let current = s;
  const step = (name: string, result?: unknown) => vi.fn(async (...args: unknown[]) => { log.push(`${name}${args.length ? `:${args.join(',')}` : ''}`); return result; });
  const c = {
    log, set: (next: GitStatus) => { current = next; },
    status: vi.fn(async () => current),
    refresh: vi.fn(async () => ({ ahead: current.ahead, behind: current.behind })), // the fetch on open: GitHub's counts
    deployStatus: vi.fn(async () => (deploys.length > 1 ? deploys.shift()! : deploys[0])),
    publish: step('publish', { owner: 'oleg', repo: 'site', htmlUrl: '' }),
    setHost: step('setHost', { wrote: false }), publishChanges: step('publishChanges', { wrote: false }), makePublic: step('makePublic'),
    pull: vi.fn(async () => ({ conflicts: [] })), disconnect: step('disconnect'), signOut: step('signOut'), pagesBranch: step('pagesBranch', { wrote: false }),
    signIn: vi.fn(async () => ({ userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' })),
    signInWait: vi.fn(async () => USER), signInCancel: vi.fn(async () => {}),
    cloudflareStatus: vi.fn(async () => CF),
    cloudflareConnect: step('cloudflareConnect'), cloudflarePublish: step('cloudflarePublish'), cloudflareAccount: step('cloudflareAccount'),
    cloudflareDomain: step('cloudflareDomain'), cloudflareDisconnect: step('cloudflareDisconnect'), cloudflareSearch: vi.fn(async () => []),
    repos: vi.fn(async () => REPOS), inspectRepo: vi.fn(async () => PREVIEW()),
    publishInto: step('publishInto', { owner: 'oleg', repo: 'site', htmlUrl: '', wrote: true }),
    branches: vi.fn(async () => ['main', 'redesign']), switchBranch: step('switchBranch'), save: step('save'), discard: step('discard'), push: step('push'),
    typeCheck: vi.fn(async () => ({ ran: false, errors: [], total: 0 })),
    ...over,
  };
  return c as unknown as GitClient & { log: string[]; set(s: GitStatus): void } & Record<string, ReturnType<typeof vi.fn>>;
}
const check = vi.fn(async () => {});
const open = (client: GitClient, onOpenVersions: () => void = () => {}) =>
  render(<PublishFlow client={client} projectName="My Site" check={check} onOpenVersions={onOpenVersions} />);
const button = async (name: string) => screen.findByRole('button', { name }) as Promise<HTMLButtonElement>;
const click = async (name: string) => fireEvent.click(await button(name));
const enabled = async (name: string) => { const b = await button(name); await waitFor(() => expect(b.disabled).toBe(false)); return b; };
const HOSTS: Record<string, string> = { Cloudflare: 'cloudflare', 'GitHub Pages': 'pages', Netlify: 'netlify', Vercel: 'vercel' };
/** Deploy to <host> (the host dropdown), or a radio (a repository, a branch to publish to). */
const pick = async (name: string) => (HOSTS[name]
  ? fireEvent.change(await screen.findByRole('combobox', { name: 'Deploy to' }), { target: { value: HOSTS[name] } })
  : fireEvent.click(await screen.findByRole('radio', { name })));
const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;
const hostField = () => screen.getByRole('combobox', { name: 'Deploy to' }) as HTMLSelectElement;
const picked = () => hostField().value;
const gitHub = () => screen.getByRole('switch', { name: 'Push to GitHub' });
/** The Repository dropdown (owner 2026-11-30): its rows, or "Find a repository…" — the full list (sub-view). */
const repoMenu = async (item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Repository options' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const branchMenu = async (item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Branch options' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const status$ = () => screen.getByTestId('unpublished').textContent;
/** An item's text: its label + helper, and its fields' values / placeholders (Figma 2026-10-21: values live in fields). */
const text = (el: HTMLElement) => [el.textContent, ...[...el.querySelectorAll('input')].flatMap(i => [i.value, i.placeholder])].join(' ');
const address = () => text(screen.getByTestId('publish-state'));
let browser: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  browser = vi.spyOn(window, 'open').mockImplementation(() => null);
  localStorage.setItem('sq:first-publish-note', '1'); // this install has seen the first-publish note: older tests never see it
});
afterEach(() => { vi.useRealTimers(); browser.mockRestore(); });
const opened = () => browser.mock.calls.map(c => c[0]);
const menu = async () => fireEvent.click(await button('Repository options'));
/** The Site branch dropdown (owner 2026-10-21: "why site branch has no chevron?"): its items as [branch, on|off]. */
const siteItems = async () => {
  await click('Site branch options');
  return (await screen.findAllByRole('menuitem')).map(i => [i.title, i.getAttribute('aria-disabled') === 'true' ? 'off' : 'on']);
};
const showOnSite = async (branch: string) => {
  await click('Site branch options');
  fireEvent.click((await screen.findAllByRole('menuitem')).find(i => i.title === branch)!);
};

describe('PublishFlow — the two layers (the owner\'s drawing, 2026-11-29)', () => {
  const row = (name: string) => screen.getByText(name).closest('[class*="group/layer"]') as HTMLElement; // the layer's head: its row + subline
  const line = (name: string) => screen.getByText(name).closest('.pl-4') as HTMLElement; // its one line: icon · title · control
  const icon = (r: HTMLElement) => r.querySelector('[data-icon]')!.getAttribute('data-icon');

  it('3. the first read pending → the window\'s own rows in their loading state (Row skeleton), no controls, no status yet', async () => {
    open(fakeClient(status(), { status: vi.fn(() => new Promise(() => {})) }));
    const skeleton = await screen.findByRole('status', { name: 'Loading' });
    expect(skeleton.querySelectorAll('.w-7.rounded-full.animate-pulse')).toHaveLength(1); // the toggle's pill
    expect(screen.getByText('Push to GitHub').closest('.animate-pulse')).toHaveClass('text-transparent'); // the bar = the name's width
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByTestId('unpublished')).toBeNull();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('nothing published: Push to GitHub off (dashed circle, dimmed, the recommendation, Off · On) · Deploy to [Cloudflare] · Address · the footer', async () => {
    open(fakeClient(status({ user: null })));
    const sw = await screen.findByRole('switch', { name: 'Push to GitHub' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    const gh = row('Push to GitHub');
    expect(icon(gh)).toBe('CircleDashedIcon');
    expect(screen.getByText('Push to GitHub').parentElement).toHaveClass('text-text-secondary');
    expect(screen.getByText('Push to GitHub')).toHaveClass('text-sm-medium'); // the name medium (owner: "semibold"; the kit's weights are 400/500)
    expect(within(line('Push to GitHub')).getByText('(Recommended)')).toHaveClass('font-normal', 'text-text-secondary'); // on the line, in brackets, regular (owner 2026-11-30)
    const head = line('Push to GitHub'); // owner 2026-11-29: "on the same line" — the icon, the title and the toggle; the subline under
    expect([head.querySelector('[data-icon]'), within(head).getByRole('switch')].every(Boolean)).toBe(true);
    expect(row('Push to GitHub').textContent).not.toContain('We recommend'); // no long sentence under it
    expect([within(gh).getByText('Off'), within(gh).getByText('On')]).toHaveLength(2);
    expect(screen.queryByRole('group', { name: 'GitHub settings' })).toBeNull(); // off: nothing under it
    const deploy = row('Deploy to');
    expect(icon(deploy)).toBe('CircleBigIcon');
    expect(screen.getByText('Deploy to').parentElement).toHaveClass('text-text');
    expect(within(line('Deploy to')).getByRole('combobox', { name: 'Deploy to' })).toBe(hostField()); // on the title's line
    expect(picked()).toBe('cloudflare');
    expect([...hostField().options].map(o => o.text)).toEqual(['Cloudflare', 'GitHub Pages', 'Netlify', 'Vercel']); // no "GitHub only"
    const items = screen.getByRole('group', { name: 'Cloudflare settings' });
    expect(items).toHaveClass('pl-12', 'pr-6', 'pt-2', 'gap-4');
    expect(await within(items).findByText('a free address on workers.dev')).toBeTruthy();
    expect(row('Push to GitHub').compareDocumentPosition(deploy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull(); // the window's ✕ closes (owner 2026-11-30)
    expect(await button('Publish to Cloudflare')).toBeTruthy();
    expect(screen.queryByText(/Vercel token/)).toBeNull();
  });

  it('GitHub on, signed out → Log in under it (the window\'s one live primary); Publish waits; the circle is whole, the name in ink', async () => {
    open(fakeClient(status({ user: null })));
    fireEvent.click(await screen.findByRole('switch', { name: 'Push to GitHub' }));
    expect(gitHub().getAttribute('aria-checked')).toBe('true');
    expect(icon(row('Push to GitHub'))).toBe('CircleBigIcon');
    expect(screen.getByText('Push to GitHub').parentElement).toHaveClass('text-text');
    expect(screen.queryByText('(Recommended)')).toBeNull();
    const items = screen.getByRole('group', { name: 'GitHub settings' });
    expect(within(items).getByRole('button', { name: 'Log in' })).toHaveClass('bg-btn-primary-fill-default');
    expect(await button('Publish to Cloudflare')).toBeDisabled();
    expect(picked()).toBe('cloudflare'); // turning GitHub on keeps the host
  });

  it('GitHub on, signed in, no repository yet → Repository (a new one\'s name, its dropdown) and Branch side by side · Visibility', async () => {
    open(fakeClient(status()));
    fireEvent.click(await screen.findByRole('switch', { name: 'Push to GitHub' }));
    const items = screen.getByRole('group', { name: 'GitHub settings' });
    expect((within(items).getByLabelText('Repository name') as HTMLInputElement).value).toBe('my-site');
    expect(within(items).getByLabelText('Repository name').closest('.grid')).toHaveClass('grid-cols-2'); // Repository · Branch
    expect(within(items).getByLabelText('Branch')).toHaveValue('main'); // a new repository receives the branch you're on
    expect(screen.getByText('Then deploy to')).toBeTruthy(); // GitHub on: the deploy comes after the push (owner 2026-11-30)
    fireEvent.click(within(items).getByRole('button', { name: 'Repository options' }));
    await waitFor(() => expect(screen.getAllByRole('menuitem').map(r => r.textContent)).toEqual(['New repository', 'oleg/site', 'acme/docsPrivate', 'Find a repository…']));
    expect(screen.getAllByRole('menuitem')[0].querySelector('[data-icon="PlusIcon"]')).toBeTruthy(); // "+ New repository" looks different, and is the pick
    expect(within(items).queryByRole('button', { name: 'Log out' })).toBeNull();
    expect(within(line('Push to GitHub')).getByText('as oleg')).toBeTruthy();
  });

  it('a linked repository, signed in → Repository and Branch side by side (label on top)', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare' }), { cloudflareStatus: vi.fn(async () => CF_LIVE) });
    open(c);
    const items = await screen.findByRole('group', { name: 'GitHub settings' });
    const pair = within(items).getByDisplayValue('oleg/site').closest('.grid') as HTMLElement;
    expect(pair).toHaveClass('grid-cols-2', 'gap-2');
    expect(items.firstElementChild).toBe(pair);
    const branch = within(pair).getByRole('combobox', { name: 'Branch' }) as HTMLSelectElement;
    expect(branch.value).toBe('main');
    await waitFor(() => expect([...branch.options].map(o => o.text)).toEqual(['main', 'redesign']));
    await menu();
    expect(screen.queryByRole('menuitem', { name: /Log out/ })).toBeNull();
  });

  it('owner 2026-11-29 (his drawing): the account is on the layer\'s line — "Push to GitHub as oleg", "Deploy to [Cloudflare] as Mine"; its chevron (on hover) opens Log out', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare' }), { cloudflareStatus: vi.fn(async () => CF_LIVE) });
    open(c);
    await screen.findByText('as Mine');
    const account = (layer: string) => within(line(layer)).getByTestId('account');
    expect(account('Push to GitHub').textContent).toBe('as oleg');
    expect(account('Then deploy to').textContent).toBe('as Mine');
    expect(account('Push to GitHub')).toHaveClass('text-text-secondary');
    expect(account('Push to GitHub')).not.toHaveClass('text-sm-medium'); // "as oleg" regular
    expect(screen.getByText('Then deploy to')).toHaveClass('text-sm-medium');
    expect(line('Then deploy to').textContent).toMatch(/^Then deploy to.*as Mine/); // after the host field
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull(); // Log out is in the menu, not on the line
    const chevron = within(account('Push to GitHub')).getByRole('button', { name: 'Account options' });
    expect(account('Push to GitHub')).toHaveClass('group/account');
    expect(chevron).toHaveClass('opacity-0', 'group-hover/account:opacity-100', 'focus-visible:opacity-100'); // shown only while "as oleg" is hovered
    expect(chevron).toHaveClass('translate-y-0.5'); // centered on the lowercase letters
    fireEvent.click(chevron);
    expect(chevron).not.toHaveClass('opacity-0'); // stays while its menu is open
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Log out' })); // the kit's Menu rows
    await waitFor(() => expect(c.signOut).toHaveBeenCalled());
    fireEvent.click(within(account('Then deploy to')).getByRole('button', { name: 'Account options' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Log out' }));
    await waitFor(() => expect(c.log).toContain('cloudflareDisconnect'));
  });

  it('logged out: no account on the line; Log in (the gating primary) is GitHub\'s first item → the code → "as oleg"; Cloudflare shows none until logged in', async () => {
    let c!: ReturnType<typeof fakeClient>;
    c = fakeClient(status({ user: null }), { cloudflareStatus: vi.fn(async () => ({ ...CF, connected: false, account: null })) });
    open(c);
    fireEvent.click(await screen.findByRole('switch', { name: 'Push to GitHub' }));
    expect(within(line('Push to GitHub')).queryByTestId('account')).toBeNull();
    const gh = screen.getByRole('group', { name: 'GitHub settings' });
    const logIn = within(gh.firstElementChild as HTMLElement).getByRole('button', { name: 'Log in' });
    expect(logIn).toHaveClass('bg-btn-primary-fill-default');
    expect(within(gh).queryByText('GitHub')).toBeNull(); // no label: the line says GitHub
    await screen.findByText('a free address on workers.dev');
    expect(within(line('Then deploy to')).queryByTestId('account')).toBeNull(); // Publish logs in (ledger 1)
    let release!: () => void;
    c.signInWait.mockImplementationOnce(() => new Promise(r => { release = () => { c.set(status()); r(USER); }; }));
    fireEvent.click(logIn);
    expect(await within(gh).findByText('Enter this code on GitHub')).toBeTruthy();
    expect((within(gh).getByLabelText('GitHub code') as HTMLInputElement).value).toBe('ABCD-1234');
    const writeText = vi.fn(async () => {}); Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(within(gh).getByRole('button', { name: 'Copy code' })); // owner 2026-12-12: copy, a check for a moment
    expect(writeText).toHaveBeenCalledWith('ABCD-1234');
    expect((await within(gh).findByRole('button', { name: 'Copied' })).querySelector('[data-icon="CheckIcon"]')).toBeTruthy();
    await waitFor(() => expect(within(gh).getByRole('button', { name: 'Copy code' })).toBeTruthy(), { timeout: 3000 });
    await act(async () => { release(); });
    await waitFor(() => expect(within(line('Push to GitHub')).getByTestId('account').textContent).toBe('as oleg'));
  });

  it('owner 2026-11-30: the circles — dimmed until the step went out, the kit Spinner while it runs, filled with a check once done', async () => {
    const slot = (layer: string) => line(layer).querySelector('.sq-icon-slot') as HTMLElement;
    const spinning = (layer: string) => !!within(line(layer)).queryByRole('status', { name: 'Loading' });
    const done = (layer: string) => !!slot(layer).querySelector('[data-icon="CheckIcon"]');
    // nothing published: both dimmed
    const first = open(fakeClient(status({ changed: 1 })));
    await screen.findByText('a free address on workers.dev');
    expect(slot('Push to GitHub')).toHaveClass('text-text-disabled');
    expect(slot('Deploy to')).toHaveClass('text-text-disabled');
    first.unmount();
    // a Cloudflare upload running: Deploy spins, then it is live: filled + check
    let upload!: () => void;
    const c = fakeClient(status({ changed: 1 }), { cloudflareAddress: vi.fn(async () => ({ url: '' })),
      cloudflarePublish: vi.fn(() => new Promise<void>(r => { upload = r; })) });
    open(c);
    fireEvent.click(await enabled('Publish to Cloudflare'));
    await waitFor(() => expect(spinning('Deploy to')).toBe(true));
    expect(spinning('Push to GitHub')).toBe(false);
    c.cloudflareStatus.mockResolvedValue(CF_LIVE); c.set(status({ host: 'cloudflare' }));
    await act(async () => { upload(); });
    await waitFor(() => expect(done('Deploy to')).toBe(true));
    expect(slot('Deploy to').querySelector('.rounded-full')).toHaveClass('bg-text-muted', 'text-bg');
  });

  it('owner 2026-11-30 ("circle only"): the site\'s state is the Deploy circle — its name and tooltip; no badge in the Address field', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' })]));
    const circle = await screen.findByRole('img', { name: 'Live' });
    expect(circle).toHaveAttribute('title', 'Live');
    expect(circle.querySelector('[data-icon="CheckIcon"]')).toBeTruthy();
    expect(within(screen.getByTestId('publish-state')).queryByText('Live')).toBeNull();
  });

  it('a GitHub host: GitHub spins while pushing, then a linked repository is done', async () => {
    let push!: () => void;
    const c = fakeClient(status({ ...REPO, host: 'netlify', changed: 1 }), { publishChanges: vi.fn(() => new Promise(r => { push = () => r({ wrote: false }); })) });
    open(c);
    const slot = (layer: string) => line(layer).querySelector('.sq-icon-slot') as HTMLElement;
    await waitFor(() => expect(slot('Push to GitHub').querySelector('[data-icon="CheckIcon"]')).toBeTruthy()); // linked
    fireEvent.click(await enabled('Publish'));
    await waitFor(() => expect(within(line('Push to GitHub')).queryByRole('status', { name: 'Loading' })).toBeTruthy());
    await act(async () => { push(); });
    await waitFor(() => expect(within(line('Push to GitHub')).queryByRole('status', { name: 'Loading' })).toBeNull());
  });

  it('Branch = the branch you\'re on: a clean pick switches', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare' }), { cloudflareStatus: vi.fn(async () => CF_LIVE) });
    open(c);
    const branch = await screen.findByRole('combobox', { name: 'Branch' });
    await waitFor(() => expect(branch.querySelectorAll('option')).toHaveLength(2));
    fireEvent.change(branch, { target: { value: 'redesign' } });
    await waitFor(() => expect(c.log).toEqual(['switchBranch:redesign']));
  });

  it('Branch with unsaved changes: the footer asks (save / discard / cancel), as Versions does', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare', changed: 2 }), { cloudflareStatus: vi.fn(async () => CF_LIVE) });
    open(c);
    const branch = await screen.findByRole('combobox', { name: 'Branch' });
    await waitFor(() => expect(branch.querySelectorAll('option')).toHaveLength(2));
    const to = () => fireEvent.change(screen.getByRole('combobox', { name: 'Branch' }), { target: { value: 'redesign' } });
    to();
    expect(await screen.findByText('You have 2 unsaved changes. Save or discard them before switching to redesign.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Publish/ })).toBeNull(); // the question replaces the footer
    await click('Cancel');
    expect(c.log).toEqual([]);
    expect(await button('Publish')).toBeTruthy();
    to();
    await click('Save version & switch');
    await waitFor(() => expect(c.log).toEqual(['save:Before switching to redesign', 'switchBranch:redesign']));
    c.log.length = 0;
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Branch' })).toBeEnabled());
    to();
    await click('Discard & switch');
    await waitFor(() => expect(c.log).toEqual(['discard', 'switchBranch:redesign']));
  });

  it('picking a host that builds from GitHub turns GitHub on; turning it off picks Cloudflare again — nothing written', async () => {
    const c = fakeClient(status());
    open(c);
    await pick('Netlify');
    expect(gitHub().getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('group', { name: 'Netlify settings' })).toBeTruthy();
    await pick('Cloudflare');
    expect(gitHub().getAttribute('aria-checked')).toBe('true'); // it stays on until turned off
    await pick('Vercel');
    fireEvent.click(gitHub());
    expect(picked()).toBe('cloudflare');
    expect(gitHub().getAttribute('aria-checked')).toBe('false');
    expect(c.log).toEqual([]);
  });

  it('R9: turning GitHub off disconnects a linked repository at once (no question) and picks Cloudflare; the repo stays on GitHub', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages' }), { disconnect: vi.fn(async () => { c.set(status({ host: 'pages' })); }) });
    open(c);
    await screen.findByDisplayValue('oleg/site');
    fireEvent.click(gitHub());
    await waitFor(() => expect(c.disconnect).toHaveBeenCalled());
    expect(screen.queryByText(/Disconnect oleg\/site\?/)).toBeNull();
    expect(picked()).toBe('cloudflare');
    await waitFor(() => expect(gitHub().getAttribute('aria-checked')).toBe('false'));
    expect(await screen.findByText('GitHub Pages stays online.')).toBeTruthy();
  });

  it('Cloudflare + GitHub, linked: Publish saves the edits as a version and pushes them, then uploads (the circles\' order)', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare', changed: 1 }), { cloudflareStatus: vi.fn(async () => CF_LIVE),
      cloudflareAddress: vi.fn(async () => ({ url: 'https://my-site.oleg.workers.dev' })) });
    open(c);
    fireEvent.click(await enabled('Publish'));
    await waitFor(() => expect(c.log).toEqual([expect.stringMatching(/^save:Update site · /), 'push', expect.stringMatching(/^cloudflarePublish:My Site,Update site · /)]));
  });

  it('Cloudflare + GitHub, linked, nothing to upload but versions to push → Publish stays live and pushes', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare', ahead: 2 }), { cloudflareStatus: vi.fn(async () => CF_LIVE),
      cloudflareAddress: vi.fn(async () => ({ url: 'https://my-site.oleg.workers.dev' })) });
    open(c);
    expect(await screen.findByText('Unpublished changes')).toBeTruthy();
    fireEvent.click(await enabled('Publish'));
    await waitFor(() => expect(c.log).toEqual(['push', expect.stringMatching(/^cloudflarePublish:/)])); // nothing to save: push, then upload
  });

  // Owner 2026-11-30: "first pushes to GitHub and then deploys to Cloudflare … once a step is complete it must show a check
  // mark … if something doesn't work, a cross, red".
  describe('the steps while publishing (GitHub, then Cloudflare)', () => {
    const slot = (layer: string) => line(layer).querySelector('.sq-icon-slot') as HTMLElement;
    const state = (layer: string) => (within(line(layer)).queryByRole('status', { name: 'Loading' }) ? 'running'
      : slot(layer).querySelector('[data-icon="CheckIcon"]') ? 'done' : slot(layer).querySelector('[data-icon="CloseIcon"]') ? 'failed' : 'idle');
    const setup = (over: Record<string, unknown> = {}) => fakeClient(status({ ...REPO, host: 'cloudflare', changed: 1 }), {
      cloudflareStatus: vi.fn(async () => CF), cloudflareAddress: vi.fn(async () => ({ url: '' })), ...over });

    it('GitHub spins → its check while Cloudflare spins → both checks', async () => {
      let push!: () => void; let upload!: () => void;
      const c = setup({ push: vi.fn(() => new Promise<void>(r => { push = r; })), cloudflarePublish: vi.fn(() => new Promise<void>(r => { upload = r; })) });
      open(c);
      fireEvent.click(await enabled('Publish to Cloudflare'));
      await waitFor(() => expect(state('Push to GitHub')).toBe('running'));
      expect(state('Then deploy to')).toBe('idle');
      await act(async () => { push(); });
      await waitFor(() => expect(state('Then deploy to')).toBe('running'));
      expect(state('Push to GitHub')).toBe('done'); // not back to a bare circle while Cloudflare runs
      c.cloudflareStatus.mockResolvedValue(CF_LIVE); c.set(status({ ...REPO, host: 'cloudflare' }));
      await act(async () => { upload(); });
      await waitFor(() => expect(state('Then deploy to')).toBe('done'));
      expect(state('Push to GitHub')).toBe('done');
    });

    it('a push GitHub refuses: GitHub shows a red cross, Cloudflare never starts', async () => {
      const c = setup({ push: vi.fn(async () => { throw new GitError('push-refused', 'protected branch', { branch: 'main' }); }) });
      open(c);
      fireEvent.click(await enabled('Publish to Cloudflare'));
      await waitFor(() => expect(state('Push to GitHub')).toBe('failed'));
      expect(slot('Push to GitHub').querySelector('.rounded-full')).toHaveClass('bg-error', 'text-bg');
      expect(state('Then deploy to')).toBe('idle');
      expect(c.cloudflarePublish).not.toHaveBeenCalled();
      expect(await screen.findByText('GitHub refused the update to main.')).toBeTruthy();
    });

    it('an upload Cloudflare refuses: GitHub keeps its check, Cloudflare shows a red cross; the next publish starts clean', async () => {
      const c = setup({ cloudflarePublish: vi.fn().mockRejectedValueOnce(new GitError('cloudflare', 'nope')).mockResolvedValue({ wrote: false }) });
      open(c);
      fireEvent.click(await enabled('Publish to Cloudflare'));
      await waitFor(() => expect(state('Then deploy to')).toBe('failed'));
      expect(state('Push to GitHub')).toBe('done');
      fireEvent.click(await enabled('Publish to Cloudflare'));
      await waitFor(() => expect(state('Then deploy to')).not.toBe('failed'));
    });

    it('Cloudflare alone (GitHub off): a failed upload is a red cross on Deploy', async () => {
      const c = fakeClient(status({ changed: 1 }), { cloudflareAddress: vi.fn(async () => ({ url: '' })),
        cloudflarePublish: vi.fn(async () => { throw new GitError('cloudflare', 'nope'); }) });
      open(c);
      fireEvent.click(await enabled('Publish to Cloudflare'));
      await waitFor(() => expect(state('Deploy to')).toBe('failed'));
      expect(state('Push to GitHub')).toBe('idle');
    });
  });

  it('Cloudflare + GitHub, no repository yet: Publish creates it first (it saves and pushes, no host), then uploads; a taken name stops before the upload', async () => {
    const c = fakeClient(status({ changed: 1 }), { cloudflareAddress: vi.fn(async () => ({ url: 'https://my-site.oleg.workers.dev' })),
      publish: vi.fn().mockRejectedValueOnce(new GitError('name-taken', 'taken', { suggestion: 'my-site-2' }))
        .mockImplementation(async (...a: unknown[]) => { c.log.push(`publish:${a.join(',')}`); }) });
    open(c);
    fireEvent.click(await screen.findByRole('switch', { name: 'Push to GitHub' }));
    fireEvent.click(await enabled('Publish to Cloudflare'));
    expect(await screen.findByText('my-site already exists')).toBeTruthy();
    expect(c.cloudflarePublish).not.toHaveBeenCalled();
    await click('Use it');
    fireEvent.click(await enabled('Publish to Cloudflare'));
    await waitFor(() => expect(c.log).toEqual(['publish:my-site-2,false,Publish site', 'cloudflarePublish:My Site,Publish site']));
    expect(c.setHost).not.toHaveBeenCalled();
  });

  it('Cloudflare + GitHub: a push GitHub refuses (it fetched: GitHub is ahead) → GitHub\'s layer says so, nothing under Cloudflare', async () => {
    const c = fakeClient(status({ ...REPO, host: 'cloudflare', changed: 1 }), { cloudflareStatus: vi.fn(async () => CF_LIVE),
      cloudflareAddress: vi.fn(async () => ({ url: 'https://my-site.oleg.workers.dev' })),
      push: vi.fn(async () => { c.set(status({ ...REPO, host: 'cloudflare', behind: 1 })); throw new GitError('behind', 'Pull first'); }) });
    open(c);
    fireEvent.click(await enabled('Publish'));
    const gh = await screen.findByRole('group', { name: 'GitHub settings' });
    expect(await within(gh).findByText('GitHub has 1 newer version')).toBeTruthy();
    expect(within(gh).getByRole('button', { name: 'Get latest' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Cloudflare settings' })).queryByText(/GitHub/)).toBeNull();
    expect(screen.getAllByText('GitHub has 1 newer version')).toHaveLength(1);
    expect(c.cloudflarePublish).not.toHaveBeenCalled();
  });

  describe('GitHub has newer versions: known when the window opens, on GitHub\'s layer', () => {
    const ahead = (host: GitStatus['host'], over: Record<string, unknown> = {}) => {
      const c = fakeClient(status({ ...REPO, host, changed: 1 }), { cloudflareStatus: vi.fn(async () => CF_LIVE),
        refresh: vi.fn(async () => ({ ahead: 0, behind: 2 })), // the open's fetch finds 2 newer versions on GitHub
        pull: vi.fn(async () => { c.set(status({ ...REPO, host, changed: 1 })); return { conflicts: [] }; }), ...over });
      return c;
    };
    it('Cloudflare: the fetch on open → "GitHub has 2 newer versions" + Get latest (the primary) under Push to GitHub; Publish waits; nothing under Cloudflare', async () => {
      const c = ahead('cloudflare');
      open(c);
      const gh = await screen.findByRole('group', { name: 'GitHub settings' });
      expect(await within(gh).findByText('GitHub has 2 newer versions')).toBeTruthy();
      expect(within(gh).getByRole('button', { name: 'Get latest' }).className).toMatch(/btn-primary/); // one line + the gating primary, no notice
      expect(within(gh).getByText('GitHub has 2 newer versions')).toHaveClass('text-text'); // ink, not a dimmed label (owner 2026-12-01)
      expect(screen.queryByText(/Get them first/)).toBeNull();
      expect(c.refresh).toHaveBeenCalledTimes(1);
      expect(c.publishChanges).not.toHaveBeenCalled();
      expect(c.push).not.toHaveBeenCalled();
      expect(within(screen.getByRole('group', { name: 'Cloudflare settings' })).queryByText(/GitHub/)).toBeNull();
      await waitFor(() => expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true));
      fireEvent.click(within(gh).getByRole('button', { name: 'Get latest' }));
      await waitFor(() => expect(screen.queryByText('GitHub has 2 newer versions')).toBeNull());
      expect(c.pull).toHaveBeenCalled();
      await enabled('Publish');
    });
    it('a GitHub host: the same notice on GitHub\'s layer, not under Netlify; Publish waits', async () => {
      open(ahead('netlify'));
      const gh = await screen.findByRole('group', { name: 'GitHub settings' });
      expect(await within(gh).findByText('GitHub has 2 newer versions')).toBeTruthy();
      expect(within(screen.getByRole('group', { name: 'Netlify settings' })).queryByText(/GitHub has/)).toBeNull();
      expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
    });
    it('the fetch fails (offline, signed out) → nothing said, Publish stays live; no repository → no fetch', async () => {
      open(ahead('cloudflare', { refresh: vi.fn(async () => { throw new GitError('offline', 'x'); }) }));
      await enabled('Publish');
      expect(screen.queryByText('GitHub has 2 newer versions')).toBeNull();
      const none = fakeClient(status());
      open(none);
      await screen.findAllByRole('switch', { name: 'Push to GitHub' });
      expect(none.refresh).not.toHaveBeenCalled();
    });
    it('switching to another repository: the old one\'s newer versions are not shown', async () => {
      open(ahead('cloudflare'));
      expect(await screen.findByText('GitHub has 2 newer versions')).toBeTruthy();
      await menu();
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Use another repository' }));
      await waitFor(() => expect(screen.queryByText('GitHub has 2 newer versions')).toBeNull());
    });
  });

  it('10/14. a repo linked without a host (or the retired "GitHub only") → GitHub Pages is picked; the repo shows', async () => {
    open(fakeClient(status({ ...REPO, host: 'github' })));
    await waitFor(() => expect(picked()).toBe('pages'));
    expect(screen.getByDisplayValue('oleg/site')).toBeTruthy();
    expect(await button('Publish to GitHub Pages')).toBeTruthy(); // nothing is current
  });

  it('11/12. picking another destination writes nothing: its rows, "Publish to <Host>", what stays; picking back = the live rows', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' })]);
    open(c);
    expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
    await pick('Netlify');
    expect(await button('Publish to Netlify')).toBeTruthy();
    expect(status$()).toBe('GitHub Pages stays online.');
    expect(address()).toContain('Will be ata free address on netlify.app'); // "Will be at" over the address
    expect(screen.queryByRole('img', { name: 'Live' })).toBeNull(); // the Deploy circle shows the picked host's state: the footer says what stays
    await pick('GitHub Pages');
    expect(screen.getByRole('img', { name: 'Live' })).toBeTruthy();
    expect(await button('Publish')).toBeTruthy();
    expect(address()).toContain('oleg.github.io/site');
    expect(c.log).toEqual([]);
  });

  it('13. the current host\'s badge: Building / Build failed / Waiting; none while off the live branch or signed out', async () => {
    const cases: [Partial<GitStatus>, DeployStatus, string | null][] = [
      [{ host: 'pages' }, D({ state: 'pending' }), 'Building'],
      [{ host: 'pages' }, D(), null], // GitHub has no build for this version: nothing is building — no badge (owner 2026-10-22)
      [{ host: 'pages' }, D({ state: 'failure', url: 'u' }), 'Build failed'],
      [{ host: 'netlify' }, D(), 'Waiting'],
      [{ host: 'vercel', branch: 'starquix' }, D({ state: 'success' }), null],
      [{ host: 'pages', user: null }, D({ state: 'success' }), null],
    ];
    const clients = new Map<unknown, ReturnType<typeof fakeClient>>();
    const c0 = (v: unknown) => clients.get(v)!;
    for (const [over, d, badge] of cases) {
      const client = fakeClient(status({ ...REPO, ...over }), {}, [d]);
      const view = open(client);
      clients.set(view, client);
      await screen.findByTestId('publish-state');
      if (badge) expect(await screen.findByRole('img', { name: badge })).toBeTruthy();
      else await waitFor(() => expect(c0(view).deployStatus).toHaveBeenCalled());
      for (const other of ['Building', 'Build failed', 'Waiting', 'Live'].filter(b => b !== badge)) expect(screen.queryByRole('img', { name: other })).toBeNull();
      view.unmount();
    }
  });

  it('SEO D5: GitHub Pages writes its address (the owner github.io origin) before the push', async () => {
    seo.ensureSiteAddress.mockClear();
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1, user: USER }));
    open(c);
    await click('Publish');
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
    expect(seo.ensureSiteAddress).toHaveBeenCalledWith('https://oleg.github.io');
    expect(seo.ensureSiteAddress.mock.invocationCallOrder[0]).toBeLessThan(c.publishChanges.mock.invocationCallOrder[0]);
  });

  it('9. while an op runs the list waits', async () => {
    let release!: () => void;
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { publishChanges: vi.fn(() => new Promise<void>(r => { release = r; })) });
    open(c);
    await click('Publish');
    await waitFor(() => expect(hostField().disabled).toBe(true));
    expect(gitHub()).toBeDisabled();
    await act(async () => { release(); });
    await waitFor(() => expect(hostField().disabled).toBe(false));
  });
});

describe('PublishFlow — a GitHub destination without a repository (sheet 29–42)', () => {
  it('29/30/31. signed out → Sign in with GitHub in the rows; the code + Open GitHub; denied → Try again; Publish waits', async () => {
    const c = fakeClient(status({ user: null }), { signInWait: vi.fn(async () => { throw new GitError('denied', 'denied'); }) });
    open(c);
    await pick('GitHub Pages');
    expect((await button('Publish to GitHub Pages')).disabled).toBe(true);
    expect(screen.queryByLabelText('Repository name')).toBeNull();
    await click('Log in');
    expect(await screen.findByText('GitHub sign-in was denied.')).toBeTruthy();
    expect(await button('Try again')).toBeTruthy();
  });

  it('32/35. Pages: the name from the project, Public, the address it will get; Publish → publish (main saves) → setHost — no type check', async () => {
    const c = fakeClient(status({ changed: 2 }));
    open(c);
    await pick('GitHub Pages');
    expect((screen.getByLabelText('Repository name') as HTMLInputElement).value).toBe('my-site');
    expect(address()).toContain('oleg.github.io/my-site');
    expect(screen.getByRole('button', { name: 'Public' }).getAttribute('aria-pressed') ?? 'x').toBeTruthy();
    await click('Publish to GitHub Pages');
    await waitFor(() => expect(c.log).toEqual(['publish:my-site,false,Publish site', expect.stringMatching(/^setHost:pages,Update site · /)]));
    expect(c.typeCheck).not.toHaveBeenCalled();
  });

  it('34. Pages + Private → the paid-plan line; Private reaches publish', async () => {
    const c = fakeClient(status());
    open(c);
    await pick('GitHub Pages');
    await click('Private');
    expect(status$()).toBe('Private repositories need a paid GitHub plan for Pages.');
    await click('Publish to GitHub Pages');
    await waitFor(() => expect(c.log[0]).toBe('publish:my-site,true,Publish site'));
  });

  it('33. name taken → the field says so + a free name; the taken repo is in the Repository dropdown; invalid → GitHub\'s sentence', async () => {
    const c = fakeClient(status(), { publish: vi.fn()
      .mockRejectedValueOnce(new GitError('name-taken', 'taken', { suggestion: 'my-site-2' }))
      .mockRejectedValueOnce(new GitError('invalid', 'Names can only contain letters.')) });
    open(c);
    await pick('Vercel');
    await click('Publish to Vercel');
    expect(await screen.findByText('my-site already exists')).toBeTruthy();
    await click('Use it');
    expect((screen.getByLabelText('Repository name') as HTMLInputElement).value).toBe('my-site-2');
    await click('Publish to Vercel');
    expect(await screen.findByText('Names can only contain letters.')).toBeTruthy();
    expect(c.setHost).not.toHaveBeenCalled();
    c.publish.mockRejectedValueOnce(new GitError('name-taken', 'taken'));
    fireEvent.change(screen.getByLabelText('Repository name'), { target: { value: 'site' } });
    await click('Publish to Vercel');
    expect(await screen.findByText('site already exists')).toBeTruthy();
    await repoMenu('oleg/site'); // the taken one is in the dropdown: picked and checked in place
    await waitFor(() => expect(c.inspectRepo).toHaveBeenCalledWith('oleg', 'site'));
    expect(await screen.findByDisplayValue('oleg/site')).toBeTruthy();
    expect(screen.getByTestId('into-preview')).toBeTruthy();
  });

  it('37. Pages refused after the repo exists (private, free plan) → Make public & retry → public, Pages on', async () => {
    const c = fakeClient(status(), { setHost: vi.fn().mockRejectedValueOnce(new GitError('pages-unavailable', 'x', { settingsUrl: 'https://github.com/oleg/site/settings/pages' }))
      .mockResolvedValue({ wrote: true }) });
    open(c);
    await pick('GitHub Pages');
    await click('Publish to GitHub Pages');
    expect(await screen.findByText('GitHub Pages needs a public repository on the free plan.')).toBeTruthy();
    c.set(status({ ...REPO })); // the repo exists now
    await click('Open Pages settings');
    expect(opened()).toContain('https://github.com/oleg/site/settings/pages');
    await click('Make public & retry');
    await waitFor(() => expect(c.makePublic).toHaveBeenCalled());
    expect(c.setHost).toHaveBeenLastCalledWith('pages', expect.stringMatching(/^Update site · /));
  });

  it('37. a refused host keeps the pick: the repo now shows, Publish to GitHub Pages retries the host then publishes', async () => {
    const c = fakeClient(status(), { setHost: vi.fn().mockRejectedValueOnce(new GitError('pages-admin', 'Only an admin of oleg/site can turn on GitHub Pages.')).mockResolvedValue({ wrote: false }),
      publish: vi.fn(async () => { c.set(status({ ...REPO })); }) }); // main links the new repo
    open(c);
    await pick('GitHub Pages');
    await click('Publish to GitHub Pages');
    expect(await screen.findByText('Only an admin of oleg/site can turn on GitHub Pages.')).toBeTruthy();
    expect(await screen.findByDisplayValue('oleg/site')).toBeTruthy();
    fireEvent.click(await enabled('Publish to GitHub Pages'));
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
    expect(picked()).toBe('pages');
  });
});

describe('PublishFlow — an existing repository (sheet 38–42)', () => {
  async function existing(c: GitClient, host = 'Vercel', onOpenVersions?: () => void) {
    open(c, onOpenVersions);
    await pick(host);
    await repoMenu('Find a repository…');
  }
  const use = async (repo = 'site') => fireEvent.click(await enabled(`Use ${repo}`));

  it('38. the repository list loading → its own rows in their loading state (radio shape, name, pushed date), no "Loading…" row', async () => {
    await existing(fakeClient(status(), { repos: vi.fn(() => new Promise(() => {})) }));
    const loading = await screen.findByRole('status', { name: 'Loading your repositories' });
    expect(loading.querySelectorAll('.rounded-full.animate-pulse')).toHaveLength(5); // a radio shape per row
    expect(screen.queryByText('Loading your repositories…')).toBeNull();
  });

  it('E1/E4/15/36. pick a repo → Use → the rows: counts, details, Publish to; Publish into → publishInto, then setHost', async () => {
    const c = fakeClient(status({ changed: 2 }));
    await existing(c);
    await pick('oleg/site');
    await use();
    expect(text(screen.getByTestId('into-preview'))).toContain('11 changed · 27 new · 2 removed');
    expect(screen.getByDisplayValue('node_modules/ (15,554 files)')).toBeTruthy();
    expect(screen.getByDisplayValue('.astro/, .gitignore, .vscode/')).toBeTruthy();
    expect(screen.queryByLabelText('Repository name')).toBeNull();
    expect(screen.getByLabelText('Branch')).toHaveValue('main'); // the Branch dropdown: the default branch
    await click('Publish into site');
    await waitFor(() => expect(c.log).toEqual(['publishInto:oleg,site,Publish site', expect.stringMatching(/^setHost:vercel,Update site · /)]));
  });

  it('W5/40. another host already deploys the repo → the nudge; "Use Vercel instead" picks it', async () => {
    const c = fakeClient(status());
    await existing(c, 'GitHub Pages');
    await pick('oleg/site');
    await use();
    expect(await screen.findByText('Vercel already deploys site.')).toBeTruthy();
    expect(screen.getByText('GitHub Pages would be a second site.')).toBeTruthy();
    await click('Use Vercel instead');
    expect(picked()).toBe('vercel');
    expect(screen.queryByText('Vercel already deploys site.')).toBeNull();
    await click('Publish into site');
    await waitFor(() => expect(c.setHost).toHaveBeenCalledWith('vercel', expect.stringMatching(/^Update site · /)));
  });

  it('38/6/8. the list loads, filters, offers a typed owner/name; Back keeps the sheet as it was', async () => {
    let release!: (r: RepoSummary[]) => void;
    const c = fakeClient(status(), { repos: vi.fn(() => new Promise<RepoSummary[]>(r => { release = r; })) });
    await existing(c);
    expect(await screen.findByRole('status', { name: 'Loading your repositories' })).toBeTruthy(); // its rows' loading state
    await act(async () => { release(REPOS); });
    expect(screen.getByText('Private')).toBeTruthy();
    expect(screen.getByText('Pushed Jan 1, 2025')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Find a repository'), { target: { value: 'DOC' } });
    expect(screen.queryByRole('radio', { name: 'oleg/site' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Find a repository'), { target: { value: ' someone/else ' } });
    expect(screen.getByText('No repository matches.')).toBeTruthy();
    fireEvent.click(screen.getByText('Use someone/else'));
    await waitFor(() => expect(c.inspectRepo).toHaveBeenCalledWith('someone', 'else'));
    await click('Back');
    expect(await screen.findByLabelText('Repository name')).toBeTruthy();
  });

  it('38/7/10. none you can push to → says so; a failed list → notice + Retry', async () => {
    const view = render(<PublishFlow client={fakeClient(status(), { repos: vi.fn(async () => []) })} projectName="My Site" check={check} onOpenVersions={() => {}} />);
    await pick('Vercel');
    await repoMenu('Find a repository…');
    expect(await screen.findByText('No repositories you can publish into.')).toBeTruthy();
    view.unmount();
    const c = fakeClient(status(), { repos: vi.fn().mockRejectedValueOnce(new GitError('offline', 'You are offline')) // the dropdown's read
      .mockRejectedValueOnce(new GitError('offline', 'You are offline')).mockResolvedValue(REPOS) });
    await existing(c);
    expect(await screen.findByText("You're offline.")).toBeTruthy();
    await click('Retry');
    expect(await screen.findByRole('radio', { name: 'oleg/site' })).toBeTruthy();
  });

  it('38/12/13. while checking, Use waits; the newest pick wins', async () => {
    const answers: Record<string, (p: RepoPreview) => void> = {};
    const c = fakeClient(status(), { inspectRepo: vi.fn((o: string, r: string) => new Promise<RepoPreview>(res => { answers[`${o}/${r}`] = res; })) });
    await existing(c);
    await pick('oleg/site');
    expect(screen.getByText('Checking oleg/site…')).toBeTruthy();
    expect((await button('Use repository')).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'acme/docs' }));
    await act(async () => { answers['oleg/site'](PREVIEW()); });
    expect((await button('Use repository')).disabled).toBe(true);
    await act(async () => { answers['acme/docs'](PREVIEW({ owner: 'acme', repo: 'docs', host: null })); });
    await use('docs');
    expect(await button('Publish into docs')).toBeTruthy();
  });

  it('39/41. empty / not Astro / large / private on Pages — each says so; publishing stays possible', async () => {
    const c = fakeClient(status(), { inspectRepo: vi.fn(async (_o: string, r: string) => (r === 'site'
      ? PREVIEW({ empty: true, changed: 0, removed: [], removedCount: 0, dropped: {}, kept: [], host: null })
      : PREVIEW({ owner: 'acme', repo: 'docs', astro: false, large: true, private: true, host: null, dropped: { dist: 1 } }))) });
    await existing(c, 'GitHub Pages');
    await pick('oleg/site');
    await use();
    expect(text(screen.getByTestId('into-preview'))).toContain('Empty: your site becomes its first version');
    await repoMenu('Find a repository…');
    fireEvent.click(await screen.findByRole('radio', { name: 'acme/docs' }));
    await use('docs');
    expect(await screen.findByText("docs isn't an Astro site.")).toBeTruthy();
    expect(screen.getByDisplayValue('dist/ (1 file)')).toBeTruthy();
    expect(status$()).toBe('Private repositories need a paid GitHub plan for Pages.');
    expect((await button('Publish into docs')).disabled).toBe(false);
    await pick('Vercel');
    expect(status$()).toBe('The first publish downloads docs; it can take a minute.');
  });

  it('38/31. a refused repo shows main\'s sentence and Use waits; another owner\'s repo → the org hint + Request access', async () => {
    const c = fakeClient(status(), { inspectRepo: vi.fn(async (o: string) => {
      throw o === 'oleg' ? new GitError('repo-unsupported', "site stores files with Git LFS. Starquix can't publish into it yet.")
        : new GitError('no-access', "You can't push to acme/docs.");
    }) });
    await existing(c);
    await pick('oleg/site');
    expect(await screen.findByText("site stores files with Git LFS. Starquix can't publish into it yet.")).toBeTruthy();
    expect((await button('Use repository')).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'acme/docs' }));
    expect(await screen.findByText('If acme is an organization, ask an owner to approve Starquix, or request access.')).toBeTruthy();
    await click('Request access');
    expect(opened()).toContain('https://github.com/settings/applications');
  });

  it('42. moved → Try again; a protected branch → GitHub\'s reason + branch settings; no host is set', async () => {
    const c = fakeClient(status(), { publishInto: vi.fn().mockRejectedValueOnce(new GitError('moved', 'x'))
      .mockRejectedValueOnce(new GitError('push-refused', 'protected branch hook declined', { branch: 'main' })) });
    await existing(c);
    await pick('oleg/site');
    await use();
    await click('Publish into site');
    expect(await screen.findByText('site changed on GitHub while publishing.')).toBeTruthy();
    fireEvent.click(await enabled('Try again'));
    expect(await screen.findByText('GitHub refused the update to main.')).toBeTruthy();
    await click('Open branch settings');
    expect(opened()).toContain('https://github.com/oleg/site/settings/branches');
    expect(c.publishInto).toHaveBeenCalledTimes(2);
    expect(c.setHost).not.toHaveBeenCalled();
  });

  it('42/27. a local branch named like GitHub\'s default → Open Versions', async () => {
    const onOpenVersions = vi.fn();
    const c = fakeClient(status(), { publishInto: vi.fn(async () => { throw new GitError('branch-taken', 'main is another branch in this project', { branch: 'main' }); }) });
    await existing(c, 'Vercel', onOpenVersions);
    await pick('oleg/site');
    await use();
    await click('Publish into site');
    expect(await screen.findByText('Switch to main in Versions, then publish.')).toBeTruthy();
    await click('Open Versions');
    expect(onOpenVersions).toHaveBeenCalled();
  });

  it('39/E6. "A new branch" + a name → "Publish to <name>" → publishInto(…, name); Pages without its own workflow can\'t', async () => {
    const c = fakeClient(status(), { inspectRepo: vi.fn(async (o: string) => PREVIEW(o === 'oleg' ? {} : { owner: 'acme', repo: 'docs', pagesWorkflow: 'deploy.yml', host: 'pages' })) });
    await existing(c);
    await pick('oleg/site');
    await use();
    expect(screen.getByText('Goes live right away')).toBeTruthy();
    await branchMenu('Create new branch');
    expect(document.activeElement).toBe(screen.getByLabelText('Branch name'));
    expect((await button('Publish to a new branch')).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Branch name'), { target: { value: ' starquix ' } });
    await pick('GitHub Pages'); // E6/56: Pages publishes the live branch only
    fireEvent.click(screen.getByRole('button', { name: 'Branch options' }));
    const create = await screen.findByRole('menuitem', { name: /Create new branch/ });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    expect(create.textContent).toContain('GitHub Pages only publishes main');
    fireEvent.click(screen.getByRole('button', { name: 'Branch options' })); // closed, the new branch kept for another host
    expect(await button('Publish into site')).toBeTruthy();
    await pick('Netlify');
    await click('Publish to starquix');
    await waitFor(() => expect(c.log[0]).toBe('publishInto:oleg,site,Publish site,starquix'));
  });

  it('37. the repo\'s own Pages workflow: the Workflow row names it', async () => {
    const c = fakeClient(status(), { inspectRepo: vi.fn(async () => PREVIEW({ host: 'pages', pagesWorkflow: 'sync-and-deploy.yml' })) });
    await existing(c, 'GitHub Pages');
    await pick('oleg/site');
    await use();
    expect(screen.getByDisplayValue('sync-and-deploy.yml')).toBeTruthy();
  });
});

describe('PublishFlow — the current GitHub destination (sheet 43–64)', () => {
  it('43. signed out on a published repo → the sign-in row + the repo; Publish waits', async () => {
    open(fakeClient(status({ user: null, ...REPO, host: 'pages', changed: 1 })));
    expect(await button('Log in')).toBeTruthy();
    expect(screen.getByDisplayValue('oleg/site')).toBeTruthy();
    expect(address()).toContain('oleg.github.io/site'); // the owner's Figma: the github.io address + its link, signed out too
    expect((await button('Publish')).disabled).toBe(true);
  });

  it('44/51. live on Pages: the address (↗ opens it), Live, "Everything is published", Publish disabled', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'success', url: 'https://github.com/oleg/site/actions/runs/1', liveUrl: 'https://oleg.github.io/site/' })]));
    expect(await screen.findByText('oleg.github.io/site')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Live' })).toBeTruthy();
    await click('oleg.github.io/site'); // the address is the link
    expect(opened()).toEqual(['https://oleg.github.io/site/']);
    expect(status$()).toBe('Everything is published');
    expect((await button('Publish')).disabled).toBe(true);
  });

  it('52. Publish → publishChanges with an "Update site" message (no host change); the build is watched', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 3 }));
    open(c);
    expect(await screen.findByText('Unpublished changes')).toBeTruthy();
    await click('Publish');
    await waitFor(() => expect(c.log).toEqual([expect.stringMatching(/^publishChanges:Update site · /)]));
  });

  it('53. another GitHub destination on the linked repo → type check → setHost → publishChanges', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages' }));
    open(c);
    await pick('Netlify');
    await click('Publish to Netlify');
    await waitFor(() => expect(c.log).toEqual([expect.stringMatching(/^setHost:netlify,Update site · /), expect.stringMatching(/^publishChanges:Update site · /)]));
    expect(c.typeCheck).toHaveBeenCalled();
  });

  it('54/28. from Cloudflare, a GitHub destination says the Cloudflare site stays online', async () => {
    open(fakeClient(status({ ...REPO, host: 'cloudflare' }), { cloudflareStatus: vi.fn(async () => CF_LIVE) }));
    expect(await screen.findByText('my-site.oleg.workers.dev')).toBeTruthy();
    await pick('GitHub Pages');
    expect(status$()).toBe('Your Cloudflare site stays online.');
    expect(await button('Publish to GitHub Pages')).toBeTruthy();
  });

  it('61/62. GitHub is ahead → Get latest; conflicts → Resolve in Versions; a merge blocks Publish — all on GitHub\'s layer', async () => {
    const onOpenVersions = vi.fn();
    const c = fakeClient(status({ ...REPO, host: 'netlify', ahead: 1 }), {
      publishChanges: vi.fn(async () => { c.set(status({ ...REPO, host: 'netlify', ahead: 1, behind: 1 })); throw new GitError('behind', 'Pull first'); }),
      pull: vi.fn(async () => { c.set(status({ ...REPO, host: 'netlify', ahead: 1, behind: 1, merging: true })); return { conflicts: ['src/pages/index.astro'] }; }) });
    open(c, onOpenVersions);
    await click('Publish');
    const gh = await screen.findByRole('group', { name: 'GitHub settings' });
    expect(await within(gh).findByText('GitHub has 1 newer version')).toBeTruthy();
    await click('Get latest');
    expect(await within(gh).findByText('Some files changed both here and on GitHub')).toBeTruthy();
    expect(screen.getAllByText('Some files changed both here and on GitHub')).toHaveLength(1);
    expect(within(screen.getByRole('group', { name: 'Netlify settings' })).queryByText(/GitHub/)).toBeNull();
    await click('Resolve in Versions');
    expect(onOpenVersions).toHaveBeenCalled();
    const view = open(fakeClient(status({ ...REPO, host: 'netlify', ahead: 1, merging: true })));
    await waitFor(() => expect(view.getAllByText('Some files changed both here and on GitHub').length).toBeGreaterThan(0));
    expect((within(view.container).getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('60/63. repo gone → Publish again disconnects; signed out → Sign in again; offline → Retry re-reads', async () => {
    const c = fakeClient(status({ ...REPO, host: 'vercel', ahead: 1 }), { publishChanges: vi.fn()
      .mockRejectedValueOnce(new GitError('repo-gone', 'gone')).mockRejectedValueOnce(new GitError('signed-out', 'x')).mockRejectedValueOnce(new GitError('offline', 'x')) });
    open(c);
    await click('Publish');
    await click('Publish again');
    await waitFor(() => expect(c.disconnect).toHaveBeenCalled());
    fireEvent.click(await enabled('Publish'));
    await click('Sign in again');
    await waitFor(() => expect(c.signOut).toHaveBeenCalled());
    fireEvent.click(await enabled('Publish'));
    expect(await screen.findByText("You're offline.")).toBeTruthy();
    const reads = c.status.mock.calls.length;
    await click('Retry');
    await waitFor(() => expect(c.status.mock.calls.length).toBeGreaterThan(reads));
  });

  it('45. Netlify, nothing deployed yet → Waiting + "Connect" opens their import page (the steps in the tooltip)', async () => {
    open(fakeClient(status({ ...REPO, host: 'netlify' })));
    expect(await screen.findByRole('img', { name: 'Waiting' })).toBeTruthy();
    expect(screen.getByText('Not connected yet')).toBeTruthy();
    expect(screen.getByTitle('On Netlify, choose GitHub, then pick oleg/site. Build settings are detected.')).toBeTruthy();
    await click('Connect');
    expect(opened()).toEqual(['https://app.netlify.com/start']);
  });

  it('49. success without a site address → "Live on Vercel" + View deploy', async () => {
    open(fakeClient(status({ ...REPO, host: 'vercel' }), {}, [D({ state: 'success', url: 'https://vercel.com/oleg/site/x', liveUrl: null })]));
    expect(await screen.findByText('Live on Vercel')).toBeTruthy();
    await click('View deploy');
    expect(opened()).toEqual(['https://vercel.com/oleg/site/x']);
  });

  it('47. a failed build → the notice + Build log; Pages keeps the last good version online', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'failure', url: 'https://github.com/oleg/site/actions/runs/9', liveUrl: 'https://oleg.github.io/site/' })]));
    expect(await screen.findByText('The last build failed.')).toBeTruthy();
    expect(screen.getByText('GitHub Pages keeps the last good version online.')).toBeTruthy();
    await click('Build log');
    expect(opened()).toEqual(['https://github.com/oleg/site/actions/runs/9']);
  });

  it('owner 2026-10-22: logging in on GitHub Pages deploys nothing — nothing saved or pushed, no "Building"; Publish waits for an edit', async () => {
    let c!: ReturnType<typeof fakeClient>;
    c = fakeClient(status({ ...REPO, host: 'pages', user: null }), {
      signInWait: vi.fn(async () => { c.set(status({ ...REPO, host: 'pages' })); return USER; }) });
    open(c);
    await click('Log in');
    expect(await screen.findByRole('combobox', { name: 'Branch' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
    await waitFor(() => expect(c.deployStatus).toHaveBeenCalled());
    expect(c.log).toEqual([]); // no setHost · publishChanges · publish
    expect(screen.queryByRole('img', { name: 'Building' })).toBeNull(); // GitHub reports no build for this version (state none)
    expect(await screen.findByText('Everything is published')).toBeTruthy();
    expect(await button('Publish')).toBeDisabled();
  });

  it('48. polls every 10 s while building and stops once the host settles', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'pending', liveUrl: 'https://oleg.github.io/site/' }), D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' })]);
    open(c);
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await waitFor(() => expect(screen.getByRole('img', { name: 'Live' })).toBeTruthy());
    const calls = c.deployStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(c.deployStatus.mock.calls.length).toBe(calls);
  });

  it('usage numbers (TELEMETRY.md): a build pushed from this window that goes live counts a publish; one live on open does not', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(countWeekly).mockClear(); vi.mocked(countOnce).mockClear();
    let build = D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' });
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { deployStatus: vi.fn(async () => build) });
    open(c);
    expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
    expect(countWeekly).not.toHaveBeenCalled();
    build = D({ state: 'pending', liveUrl: 'https://oleg.github.io/site/' });
    await click('Publish');
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    build = D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await waitFor(() => expect(countWeekly).toHaveBeenCalledWith('Published'));
    expect(countOnce).toHaveBeenCalledWith('First Publish');
  });

  describe('usage numbers: only the build this window pushed is counted', () => {
    const live = 'https://oleg.github.io/site/';
    let build: DeployStatus;
    let c: ReturnType<typeof fakeClient>;
    /** Pages, live; Publish pushes and the build runs. */
    const publishAndBuild = async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(count).mockClear(); vi.mocked(countOnce).mockClear();
      build = D({ state: 'success', liveUrl: live });
      c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { deployStatus: vi.fn(async () => build) });
      open(c);
      expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
      build = D({ state: 'pending', liveUrl: live });
      c.set(status({ ...REPO, host: 'pages' })); // pushed: nothing unsaved now
      await click('Publish');
      expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    };
    const branch = () => screen.getByRole('combobox', { name: 'Branch' }) as HTMLSelectElement;
    const switchTo = async (name: string, state: DeployStatus['state']) => {
      build = D({ state, liveUrl: live });
      c.set(status({ ...REPO, host: 'pages', branch: name }));
      fireEvent.change(branch(), { target: { value: name } });
      await waitFor(() => expect(branch().value).toBe(name));
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    };
    it('a failed build switched away from and back to is counted once', async () => {
      await publishAndBuild();
      build = D({ state: 'failure', liveUrl: live });
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      await waitFor(() => expect(vi.mocked(count).mock.calls).toEqual([['Publish Failed']]));
      await switchTo('redesign', 'success'); // an old good build on this branch: no publish happened
      await switchTo('main', 'failure');
      expect(vi.mocked(count).mock.calls).toEqual([['Publish Failed']]);
      expect(countOnce).not.toHaveBeenCalled();
    });
    it('a switch while the pushed build runs: the other branch\'s old build is not counted', async () => {
      await publishAndBuild();
      await switchTo('redesign', 'success');
      expect(count).not.toHaveBeenCalled();
      expect(countOnce).not.toHaveBeenCalled();
    });
  });

  it('usage numbers: GitHub having newer versions on Publish is the Get latest step, not a failed publish', async () => {
    vi.mocked(count).mockClear();
    const c = fakeClient(status({ ...REPO, host: 'netlify', ahead: 1 }), {
      publishChanges: vi.fn(async () => { c.set(status({ ...REPO, host: 'netlify', ahead: 1, behind: 1 })); throw new GitError('behind', 'Pull first'); }) });
    open(c);
    await click('Publish');
    const gh = await screen.findByRole('group', { name: 'GitHub settings' });
    expect(await within(gh).findByText('GitHub has 1 newer version')).toBeTruthy();
    expect(count).not.toHaveBeenCalled();
  });

  it('48. never polls forever: after 10 minutes it stops and offers Check again; another destination picked stops it too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = fakeClient(status({ ...REPO, host: 'netlify' }));
    open(c);
    expect(await screen.findByRole('img', { name: 'Waiting' })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000 + 10_000); });
    const calls = c.deployStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(c.deployStatus.mock.calls.length).toBe(calls);
    await click('Check again');
    await waitFor(() => expect(c.deployStatus.mock.calls.length).toBeGreaterThan(calls));
    await pick('Vercel');
    const after = c.deployStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(c.deployStatus.mock.calls.length).toBe(after);
  });

  it('first-publish note: a build pushed from this window goes live → the note once; live on open → none', async () => {
    localStorage.removeItem('sq:first-publish-note');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let build = D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' });
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { deployStatus: vi.fn(async () => build) });
    open(c);
    expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
    expect(screen.queryByText('How did your first publish go?')).toBeNull(); // live on open: nothing published from here
    build = D({ state: 'pending', liveUrl: 'https://oleg.github.io/site/' });
    await click('Publish');
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    expect(screen.queryByText('How did your first publish go?')).toBeNull(); // pushed, not live yet
    build = D({ state: 'success', liveUrl: 'https://oleg.github.io/site/' });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(await screen.findByText('How did your first publish go?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tell us on Discord' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to showcase' })).toBeNull(); // owner 2026-12-12: nobody adds to it
    build = D({ state: 'pending', liveUrl: 'https://oleg.github.io/site/' });
    await click('Publish'); // the next publish: the note goes, and never comes back
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    expect(screen.queryByText('How did your first publish go?')).toBeNull();
  });

  it('first-publish note: a failed build, then a switch to a branch whose old build is live → no note', async () => {
    localStorage.removeItem('sq:first-publish-note');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const live = 'https://oleg.github.io/site/';
    let build = D({ state: 'success', liveUrl: live });
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { deployStatus: vi.fn(async () => build) });
    open(c);
    expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
    build = D({ state: 'pending', liveUrl: live });
    c.set(status({ ...REPO, host: 'pages' })); // pushed: nothing unsaved now
    await click('Publish');
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy();
    build = D({ state: 'failure', liveUrl: live });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(await screen.findByText('The last build failed.')).toBeTruthy();
    const branch = () => screen.getByRole('combobox', { name: 'Branch' }) as HTMLSelectElement;
    build = D({ state: 'success', liveUrl: live });
    c.set(status({ ...REPO, host: 'pages', branch: 'redesign' }));
    fireEvent.change(branch(), { target: { value: 'redesign' } });
    await waitFor(() => expect(branch().value).toBe('redesign'));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.queryByText('How did your first publish go?')).toBeNull();
    expect(localStorage.getItem('sq:first-publish-note')).toBeNull(); // still unclaimed: the real first publish gets it
  });

  it('46. no build 2 minutes after a push → the hint + Open Actions', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open(fakeClient(status({ ...REPO, host: 'pages', changed: 1 })));
    fireEvent.click(await enabled('Publish'));
    expect(await screen.findByRole('img', { name: 'Building' })).toBeTruthy(); // the push, before GitHub registers its run
    await act(async () => { await vi.advanceTimersByTimeAsync(130_000); });
    expect(await screen.findByText("GitHub hasn't started the build yet.")).toBeTruthy();
    await click('Open Actions');
    expect(opened()).toEqual(['https://github.com/oleg/site/actions']);
  });

  it('50. a stale Pages setup counts as unpublished', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages', pagesStale: true }), {}, [D({ liveUrl: 'https://oleg.github.io/site/' })]);
    open(c);
    expect(await screen.findByText('Unpublished changes')).toBeTruthy();
    await click('Publish');
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
  });

  it('44. Vercel off the live branch → the Branch field says what it builds; the pull request (live...branch) is in the repository menu', async () => {
    open(fakeClient(status({ ...REPO, host: 'vercel', branch: 'starquix' }), {}, [D({ liveBranch: 'main' })]));
    expect(await screen.findByText('Vercel builds main')).toBeTruthy();
    await menu();
    fireEvent.click(await screen.findByText('Open pull request'));
    expect(opened()).toEqual(['https://github.com/oleg/site/compare/main...starquix?expand=1']);
  });
});

describe('PublishFlow — the Pages site branch (B4, site ledger)', () => {
  // Owner, 2026-10-20, trying the build on personal-site (on debugging = default = site): "can't select anything".
  it('site 1. the field always says which branch the site shows; with nothing to switch its menu has only that one, checked', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'success' })]));
    expect(await screen.findByRole('img', { name: 'Live' })).toBeTruthy();
    const row = screen.getByTestId('site-branch');
    expect(text(row)).toContain('Site branch');
    expect(text(row)).toContain('main');
    expect(await siteItems()).toEqual([['main', 'off']]);
  });

  it('site 2. on another branch → the field shows main; ⌄ → redesign publishes it there (no badge for a build of another branch)', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages', branch: 'redesign' }), {}, [D({ liveBranch: 'main' })]);
    open(c);
    const row = await screen.findByTestId('site-branch');
    expect(text(row)).toContain('main');
    expect(screen.queryByRole('img', { name: 'Building' })).toBeNull();
    await showOnSite('redesign');
    await waitFor(() => expect(c.log).toEqual([expect.stringMatching(/^pagesBranch:redesign,Update site · /)]));
  });

  it('site 3/4/5. the menu offers the default branch and the one you are on — never the one already shown (a third: shown, off)', async () => {
    const cases: [string, string, string[][]][] = [
      ['debugging', 'debugging', [['main', 'on'], ['debugging', 'off']]],
      ['main', 'debugging', [['main', 'on'], ['debugging', 'off']]],
      ['other', 'debugging', [['main', 'on'], ['other', 'on'], ['debugging', 'off']]]];
    for (const [branch, site, items] of cases) {
      const view = open(fakeClient(status({ ...REPO, host: 'pages', branch }), {}, [D({ liveBranch: site })]));
      await view.findByTestId('site-branch');
      expect(await siteItems()).toEqual(items);
      view.unmount();
    }
  });

  it('site 6. the repo\'s own Pages workflow → no row; off its branch → the Branch row', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages', branch: 'x', pagesWorkflow: 'deploy.yml' }), {}, [D({ liveBranch: 'main' })]));
    expect(await screen.findByText('GitHub Pages builds main')).toBeTruthy();
    expect(screen.queryByTestId('site-branch')).toBeNull();
  });

  it('site 8. a long branch name is shortened; the full name is the tooltip', async () => {
    const long = 'feature/very-long-branch-name-here';
    open(fakeClient(status({ ...REPO, host: 'pages', branch: long }), {}, [D({ liveBranch: 'main' })]));
    await click('Site branch options');
    const item = (await screen.findAllByRole('menuitem')).find(i => i.title === long)!;
    expect(item.textContent).toContain('feature/very-long-branc…');
  });

  it('the Repository field is a dropdown (the owner\'s Figma): a click on the field opens its menu', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' }), {}, [D({ state: 'success' })]));
    fireEvent.click(await screen.findByDisplayValue('oleg/site'));
    expect(await screen.findByText('Use another repository')).toBeTruthy();
  });

  it('site 24/R12. a merge in progress disables the switch and the repository ⋯', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages', branch: 'redesign', merging: true }), {}, [D({ liveBranch: 'main' })]));
    expect((await button('Site branch options')).disabled).toBe(true);
    expect((await button('Repository options')).disabled).toBe(true);
  });

  it('site 15/16/22/27. refusals → main\'s sentence + where to fix it', async () => {
    const onOpenVersions = vi.fn();
    const c = fakeClient(status({ ...REPO, host: 'pages', branch: 'redesign' }), { pagesBranch: vi.fn()
      .mockRejectedValueOnce(new GitError('pages-protected', 'GitHub Pages deploys only protected branches here.', { settingsUrl: 'https://github.com/oleg/site/settings/environments' }))
      .mockRejectedValueOnce(new GitError('pages-not-started', "GitHub didn't start the build.", { settingsUrl: 'https://github.com/oleg/site/actions' }))
      .mockRejectedValueOnce(new GitError('pages-not-set-up', 'main has no Pages setup yet.')) }, [D({ liveBranch: 'main' })]);
    open(c, onOpenVersions);
    await showOnSite('redesign');
    expect(await screen.findByText('Protect the branch on GitHub, or allow it in the github-pages environment.')).toBeTruthy();
    await click('Open environment settings');
    await enabled('Site branch options');
    await showOnSite('redesign');
    expect(await screen.findByText('The site switches on its next build.')).toBeTruthy();
    await click('Run it in Actions');
    await enabled('Site branch options');
    await showOnSite('redesign');
    await click('Open Versions');
    expect(onOpenVersions).toHaveBeenCalled();
    expect(opened()).toEqual(['https://github.com/oleg/site/settings/environments', 'https://github.com/oleg/site/actions']);
  });

  it('site 48. GitHub refuses the site branch → the row says so even when you are on it; Show it here repairs it', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages', branch: 'debugging' }), {}, [D({ liveBranch: 'debugging', siteBlocked: true })]);
    open(c);
    expect(await screen.findByText("GitHub won't deploy it yet")).toBeTruthy();
    expect(await siteItems()).toEqual([['main', 'on'], ['debugging', 'on']]); // the shown one stays pickable while refused
    fireEvent.click((await screen.findAllByRole('menuitem')).find(i => i.title === 'debugging')!);
    await waitFor(() => expect(c.log[0]).toMatch(/^pagesBranch:debugging,/));
  });
});

describe('PublishFlow — another repository / Disconnect (R1–R11, sheet 56–59)', () => {
  it('56. ⋯ → Open on GitHub; Open pull request only off the default branch', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages', branch: 'redesign' }), {}, [D({ liveBranch: 'main' })]));
    await menu();
    fireEvent.click(await screen.findByText('Open pull request'));
    await menu();
    fireEvent.click(await screen.findByText('Open on GitHub'));
    expect(opened()).toEqual(['https://github.com/oleg/site/compare/main...redesign?expand=1', 'https://github.com/oleg/site']);
  });

  it('57/R2/R3/R4. Use another repository → the rows switch in place (the old one stays); Cancel keeps it; Publish: disconnect → publish → the same host', async () => {
    const c = fakeClient(status({ ...REPO, host: 'netlify' }));
    open(c);
    await menu();
    fireEvent.click(await screen.findByText('Use another repository'));
    expect((screen.getByLabelText('Repository name') as HTMLInputElement).value).toBe('my-site');
    expect(status$()).toBe('oleg/site stays on GitHub as it is.');
    await click('Cancel');
    expect(screen.queryByLabelText('Repository name')).toBeNull();
    await menu();
    fireEvent.click(await screen.findByText('Use another repository'));
    await repoMenu('Find a repository…');
    expect(await screen.findByRole('radio', { name: 'acme/docs' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'oleg/site' })).toBeNull(); // R2: not the one in use
    await click('Back');
    await click('Publish to Netlify');
    await waitFor(() => expect(c.log).toEqual(['disconnect', 'publish:my-site,false,Publish site', expect.stringMatching(/^setHost:netlify,/)]));
  });

  it('58/R6. a publish failing after the disconnect keeps its notice; the rows show no repository', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages' }), { publish: vi.fn(async () => { c.set(status({ host: 'pages' })); throw new GitError('offline', 'x'); }) });
    open(c);
    await menu();
    fireEvent.click(await screen.findByText('Use another repository'));
    await click('Publish to GitHub Pages');
    expect(await screen.findByText("You're offline.")).toBeTruthy();
    expect(screen.queryByDisplayValue('oleg/site')).toBeNull(); // the linked repository is gone
    expect(screen.getByLabelText('Repository name')).toBeTruthy();
  });

  it('59/R9. the menu has no Disconnect: Push to GitHub off is the way (the two layers)', async () => {
    open(fakeClient(status({ ...REPO, host: 'pages' })));
    await menu();
    expect(await screen.findByText('Use another repository')).toBeTruthy();
    expect(screen.queryByText('Disconnect')).toBeNull();
  });
});

const ERR = (file: string, line: number, message: string) => ({ file, line, column: 9, code: 'ts(2339)', message });
const FAILS = { ran: true, total: 2, errors: [ERR('src/components/BlogCard.astro', 22, "Property 'collection' does not exist on type 'X'."),
  ERR('src/layouts/Post.astro', 15, "Property 'backHref' does not exist on type 'Props'.")] };

describe('PublishFlow — the site\'s own type check (prepublish)', () => {
  it('1/19/22. errors stop Publish before anything is saved or pushed; a row per error; Publish anyway publishes', async () => {
    const c = fakeClient(status({ ...REPO, host: 'netlify', changed: 1 }), { typeCheck: vi.fn(async () => FAILS) });
    open(c);
    await click('Publish');
    expect(await screen.findByText("The site's build will fail.")).toBeTruthy();
    expect(screen.getByText('2 errors stop it. Fix them, then publish.')).toBeTruthy();
    expect(screen.getByText('BlogCard.astro:22')).toBeTruthy();
    expect(c.publishChanges).not.toHaveBeenCalled();
    await click('Publish anyway');
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
  });

  it('17/20/24. a check that couldn\'t run never blocks; more errors than sent → "N more"; while it checks, the footer says so', async () => {
    let release!: (v: unknown) => void;
    const c = fakeClient(status({ ...REPO, host: 'vercel', changed: 1 }), { typeCheck: vi.fn(() => new Promise(r => { release = r; })) });
    open(c);
    await click('Publish');
    expect(await screen.findByText('Checking the site…')).toBeTruthy();
    await act(async () => { release({ ...FAILS, total: 5 }); });
    expect(await screen.findByText('3 more')).toBeTruthy();
    c.typeCheck.mockRejectedValueOnce(new Error('no runtime'));
    await click('Publish');
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
  });

  it('3. GitHub Pages never checks', async () => {
    const c = fakeClient(status({ ...REPO, host: 'pages', changed: 1 }), { typeCheck: vi.fn(async () => FAILS) });
    open(c);
    await click('Publish');
    await waitFor(() => expect(c.publishChanges).toHaveBeenCalled());
    expect(c.typeCheck).not.toHaveBeenCalled();
  });
});
