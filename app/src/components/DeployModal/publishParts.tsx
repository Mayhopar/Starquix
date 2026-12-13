/** What the Publish and Versions windows share (docs/plans/2026-10-20-publish-sheet-design.md, drawn as the owner's Figma —
 *  docs/plans/2026-10-21-publish-figma-ledger.md; Publish's two layers: the owner's drawing, 2026-11-29): the window shell,
 *  the body/footer layout, the layers with their items (label on top), the footer's confirms and status line, type errors,
 *  polling. */
import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, ArrowUpRightIcon, CheckIcon, ChevronDownIcon, CircleBigIcon, CircleDashedIcon, CloseIcon } from '@/assets/icons';
import { Button, cx, Field, InputGroup, Labeled, Menu, MenuItem, Modal, OperationNotice, Row, SkeletonText, Spinner, type RowSlotSpec } from '@/components/ui';
import type { GitClient, GitError, Host, TypeCheck } from '@/services/git/gitClient';
import { DISCORD_URL } from '@/utils/supportLinks';

const POLL_MS = 10_000;
/** Watch this long after a publish / choice / open, then "Check again" — never poll forever. */
/** SEO (task-248, owner D5): a site's live address becomes its `site:` when none is set. Written BEFORE the build where the
 *  address is known up front (Cloudflare, GitHub Pages — owner 2026-11-17), so the publish carries it and the folder stays
 *  clean; a failed write never blocks a publish. */
export const adoptSiteAddress = (url: string | null | undefined): Promise<void> =>
  url ? import('@/store/seo/seoFiles').then((m) => m.ensureSiteAddress(url)).catch(() => {}) : Promise.resolve();
/** Netlify / Vercel name the address only after their first build: adopted once it is live (the next Publish carries it). */
export function useAdoptSiteAddress(liveUrl: string | null | undefined): void {
  useEffect(() => { void adoptSiteAddress(liveUrl); }, [liveUrl]);
}

export const WATCH_MS = 10 * 60_000;
export const stamp = () => `Update site · ${new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
export const bare = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
/** Opens a page in the user's browser (desktop main hands http(s) window.open to the system browser). */
export const open = (href: string) => { window.open(href, '_blank', 'noopener,noreferrer'); };
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-site';

/** Where a site can live (S5): one line each; `free` = the address it gives (the Address placeholder). GitHub's "code only" is Versions → Back up. */
export type Destination = Exclude<Host, 'github'>;
export const DESTINATIONS: { value: Destination; title: string; free: string; connectUrl?: string }[] = [
  { value: 'cloudflare', title: 'Cloudflare', free: 'workers.dev' },
  { value: 'pages', title: 'GitHub Pages', free: 'github.io' },
  // GitHub case 26: their plain import page (no repo deep-link params).
  { value: 'netlify', title: 'Netlify', free: 'netlify.app', connectUrl: 'https://app.netlify.com/start' },
  { value: 'vercel', title: 'Vercel', free: 'vercel.app', connectUrl: 'https://vercel.com/new' },
];
export const destination = (h: Destination) => DESTINATIONS.find(d => d.value === h)!;
export const isDestination = (h: Host | null | undefined): h is Destination => !!h && h !== 'github';
export type StateBadge = { label: string; variant: 'success' | 'error' | 'warning' | 'info' | 'default' };

/** The window's close, for its footer's Cancel. */
const WindowClose = createContext<(() => void) | null>(null);
type HeaderView = { title: string; back: () => void; backDisabled: boolean };
/** A sub-view's claim on the window's header (`useWindowView`). */
const WindowHeader = createContext<((v: HeaderView | null) => void) | null>(null);
/** A sub-view of a window (Buy a domain) takes its header while it shows: its title after a back arrow — no Back in the
 *  footer (owner 2026-11-30). The header is the window's again once the view leaves. */
export function useWindowView(title: string, onBack: () => void, backDisabled = false) {
  const set = useContext(WindowHeader);
  const latest = useRef(onBack);
  useEffect(() => { latest.current = onBack; });
  useEffect(() => { set?.({ title, back: () => latest.current(), backDisabled }); }, [set, title, backDisabled]);
  useEffect(() => () => set?.(null), [set]);
}

/** A window (the Figma window, culture.md): the kit Modal + a 56px header with its name (text-lg medium) only — the
 *  footer's `Cancel` closes it (owner 2026-10-22: no ✕), as do Esc and a click outside. `closeButton` puts the ✕ back for
 *  a window not yet on that recipe (Versions). */
export function Window({ isOpen, onClose, title, closeButton = false, closeDisabled = false, control, image, imagePosition = 'center', children }: {
  isOpen: boolean; onClose: () => void; title: string; closeButton?: boolean;
  /** The ✕ waits (a running import that can't be stopped): onClose must refuse Esc and outside clicks too. */
  closeDisabled?: boolean;
  /** The one switch above everything (Agent, owner 2026-11-30): on the header's right, before the ✕. */
  control?: RowSlotSpec;
  /** A picture header (Import, Publish): 136px, the title and ✕ white on it; `imagePosition` = its crop (background-position). */
  image?: string; imagePosition?: string; children: ReactNode;
}) {
  const [view, setView] = useState<HeaderView | null>(null);
  const onImage = image ? 'text-text-on-image' : undefined; // white header type on the picture
  const closeInRow = closeButton && !image; // on a picture the ✕ sits in its top-right corner (PictureClose)
  const close: RowSlotSpec = { type: 'custom', unboxed: true, node: (
    <Button variant="ghost" size="lg" iconOnly aria-label="Close" title="Close" disabled={closeDisabled} icon={<CloseIcon className="w-4 h-4" />} onClick={onClose} />) };
  const right = [...(control ? [control] : []), ...(closeInRow ? [close] : [])];
  const header = (
    <Row title={<span className={image ? 'text-image-title text-text-on-image' : 'text-lg text-text'}>{view?.title ?? title}</span>} hover={false}
      className={cx('shrink-0 pr-2', !image && 'border-b border-stroke', view ? 'pl-2' : 'pl-4', right.length || view ? 'py-2' : 'py-3.5', // 56px either way
        image && '[&_.text-text-secondary]:text-text-on-image')} // no dimmed type on a picture: the switch's Off/On turn white (Agent)
      left={view ? [{ type: 'custom', unboxed: true, node: (
        <Button variant="ghost" size="lg" iconOnly aria-label="Back" title="Back" className={onImage} disabled={view.backDisabled} icon={<ArrowLeftIcon className="w-4 h-4" />} onClick={view.back} />) }] : undefined}
      right={right.length ? right : undefined} />
  );
  return (
    <Modal isOpen={isOpen} onClose={onClose} aria-label={view?.title ?? title} size="md" className="relative flex flex-col overflow-hidden">
      {image ? ( // a 136px picture strip under the header, white type on it (owner 2026-12-01)
        <div className="relative shrink-0 h-34 flex flex-col justify-end bg-cover" style={{ backgroundImage: `url(${image})`, backgroundPosition: imagePosition }}>
          {header}
          {closeButton && <PictureClose onClick={onClose} disabled={closeDisabled} />}
        </div>
      ) : header}
      <WindowHeader.Provider value={setView}><WindowClose.Provider value={onClose}>{children}</WindowClose.Provider></WindowHeader.Provider>
    </Modal>
  );
}
/** The ✕ on a window's picture header (owner 2026-12-01): its top-right corner, white, a 24px cross with 2px strokes in a
 *  32px button. shortcut: the kit has no 24px/2px md glyph — sq-icon-size-24 wins over md's 16 by its later place in
 *  theme.css and an inline strokeWidth beats the 1px default (unlayered, so a stroke-2 utility loses); give Button a glyph size if a second icon needs this. */
const PictureClose = ({ onClick, disabled }: { onClick: () => void; disabled: boolean }) => (
  <Button variant="ghost" size="md" iconOnly aria-label="Close" title="Close" disabled={disabled} className="absolute top-2 right-2 p-1 sq-icon-size-24 text-text-on-image"
    icon={<CloseIcon className="w-6 h-6" style={{ strokeWidth: 2 }} />} onClick={onClick} />
);
/** The footer's Cancel (the Figma window): secondary lg, right before the primary. It closes the window — unless `onClick`
 *  cancels something pending first (a confirm, a repository switch). */
export function Cancel({ onClick, disabled = false }: { onClick?: () => void; disabled?: boolean }) {
  const close = useContext(WindowClose);
  return <Button variant="secondary" size="lg" label="Cancel" disabled={disabled} onClick={onClick ?? close ?? undefined} />;
}
/** A view's footer while its data loads (owner 2026-10-22: "cancel is shown and publish is shown but disabled – so cancel
 *  doesn't jump left"): Cancel and the primary, disabled, already in their loaded places. The primary is a placeholder
 *  like the skeleton rows (aria-hidden): the real one replaces it once the data is in. */
export const LoadingFooter = ({ primary = 'Publish' }: { primary?: string }) => (
  <><Spacer /><Button aria-hidden variant="primary" size="lg" label={primary} disabled /></>
);

/** One view of a window: the body scrolls, the footer stays — the status line (or a question) on the left, the secondary
 *  actions and the one primary on the right, 8px from the edge (lg buttons: a 56px footer). */
export function Pane({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
      {footer && <div className="shrink-0 border-t border-stroke pl-4 pr-2 py-2 flex items-center gap-2">{footer}</div>}
    </>
  );
}
/** A form in a window body (a sub-view's fields): items 16px apart, on the 16px edge. */
export const Form = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-4 p-4">{children}</div>;
/** A section of a body: its rows (px-2 each) put every label on the window's 16px edge; `rule` = a full-width line above. */
export const Block = ({ children, rule = false }: { children: ReactNode; rule?: boolean }) => (
  <div className={cx('px-2 py-2', rule && 'border-t border-stroke')}>{children}</div>
);
/** Notices under a block's rows, 8px apart (nothing when there are none); `flush` in a group (its gap spaces them). */
export const Notices = ({ children, flush = false }: { children: ReactNode; flush?: boolean }) => (
  Children.toArray(children).length ? <div className={cx('space-y-2', !flush && 'pt-2')}>{children}</div> : null
);
export const Spacer = () => <div className="flex-1" />;
/** A row holding a 24–28px control (or a bordered badge) stays 32px like every other row (culture.md spacing spec). */
export const CONTROL_ROW = 'px-2 h-8 py-0';

/** One option of a pick-one list: the ink radio 8px from its title, the soft highlight on the picked one (owner, 2026-10-18);
 *  on the right a badge (state) or meta text. */
export function ChoiceRow({ title, meta, badge, checked, onPick, label, disabled = false, tooltip, skeleton = false }: {
  title: ReactNode; meta?: string; badge?: StateBadge | null; checked: boolean; onPick: () => void; label: string; disabled?: boolean; tooltip?: string;
  /** The loading state (Row `skeleton`): pass a typical title/meta — their bars take the words' width. */
  skeleton?: boolean;
}) {
  return (
    <Row size="sm" skeleton={skeleton} disabled={disabled} onClick={disabled ? undefined : onPick} title={<span className="text-text">{title}</span>} rightText={meta}
      className={cx('rounded-outer', CONTROL_ROW, checked && 'bg-bg-contrast hover:bg-bg-contrast')} rowProps={tooltip ? { title: tooltip } : undefined}
      left={[{ type: 'radio', checked, onChange: onPick, 'aria-label': label, disabled }]}
      right={badge ? [{ type: 'badge', label: badge.label, variant: badge.variant }] : undefined} />
  );
}

export type StepState = 'idle' | 'running' | 'done' | 'failed';
/** The step circle's check / cross (owner 2026-11-30): 2px like the circle, a bit smaller than it — the 16px icon drawn in
 *  its 14px middle (`p-px`), the stroke kept at 2px on screen. `!`: the icons' base rules are unlayered. */
const MARK = 'w-4 h-4 p-px! stroke-2! [&_path]:[vector-effect:non-scaling-stroke]';
/** The Publish window's layers (the owner's drawing, 2026-11-29): Push to GitHub, then Deploy to — 16px from the header,
 *  16px apart, 24px above the footer. `skeleton`: the window's first read is pending (the layers in their loading state). */
export const Layers = ({ skeleton = false, children }: { skeleton?: boolean; children: ReactNode }) => (
  <div role={skeleton ? 'status' : undefined} aria-label={skeleton ? 'Loading' : undefined} className="flex flex-col gap-4 pt-4 pb-6">{children}</div>
);
/** One layer: a 40px option row — its icon on the 16px edge (a dashed circle while the layer is off), the name at 48px in
 *  ink (dimmed while off), `control` (a 32px field) 8px after it, the account right after them (`account`: LoggedIn — the
 *  owner's drawing, 2026-11-29: "Push to GitHub as oleg", "Deploy to [Cloudflare] as oleg"; or a dimmed word: "Recommended"), `right` (a toggle, a badge)
 *  on the same line; the subline under it (`caption`) — and the layer's items right under it: 48px in, 24px from the right,
 *  8px below, 16px apart (`<name> settings`). `skeleton`: the row's loading state (a typical title; items may be skeletons). */
export function Layer({ name, on = true, step = 'idle', stateLabel, title, control, account, caption, right, skeleton = false, children }: {
  name: string; on?: boolean;
  /** Its circle (owner 2026-11-30): idle = dimmed (disabled) until the step has gone out; running = the kit Spinner while it
   *  runs (pushing, uploading, building); done = filled, with a check (GitHub: a repository linked; Deploy: live there);
   *  failed = filled red, with a cross (`MARK`). */
  step?: StepState;
  /** The site's state in words (Live, Building, Going live, Build failed, Waiting, Offline): the circle's name and its
   *  tooltip — the circle alone shows it (owner 2026-11-30: "circle only"). */
  stateLabel?: string | null;
  title: string; control?: ReactNode; account?: ReactNode; caption?: ReactNode; right?: RowSlotSpec[];
  skeleton?: boolean; children?: ReactNode;
}) {
  const live = !skeleton;
  return (
    <div>
      <div className="group/layer">{/* one hover group: the account's Log out */}
        <Row skeleton={skeleton} hover={false} right={right} className={cx('pl-4 pr-6', !!caption && 'pb-0', live && !!control && !caption && 'py-1')}
          left={[{ type: 'icon', className: cx('mr-2.5', step === 'idle' ? 'text-text-disabled' : 'text-text-muted'),
            icon: <span role="img" aria-label={stateLabel ?? undefined} title={stateLabel ?? undefined} className="contents">{step === 'running' ? <Spinner />
              : step === 'done' ? <span className="flex w-4 h-4 items-center justify-center rounded-full bg-text-muted text-bg"><CheckIcon className={MARK} /></span>
              : step === 'failed' ? <span className="flex w-4 h-4 items-center justify-center rounded-full bg-error text-bg"><CloseIcon className={MARK} /></span>
              : on ? <CircleBigIcon className="w-4 h-4" /> : <CircleDashedIcon className="w-4 h-4" />}</span> }]}
          title={live && control ? ( // a field in the line: 8px either side of it; the name medium, the account regular (owner 2026-11-29)
            <span className={cx('flex items-center gap-2', on ? 'text-text' : 'text-text-secondary')}><span className="text-sm-medium">{title}</span>{control}{account}</span>
          ) : <span className={on ? 'text-text' : 'text-text-secondary'}><span className="text-sm-medium">{title}</span>{live && account && <> {account}</>}</span>} />
        {caption && <div className="pl-12 pr-6 pb-2.5 text-xs text-text-secondary truncate">{skeleton ? <SkeletonText line="h-4" bar="h-2.5">{caption}</SkeletonText> : caption}</div>}
      </div>
      {Children.toArray(children).length > 0 && (
        <div role="group" aria-label={`${name} settings`} className="flex flex-col gap-4 pl-12 pr-6 pt-2">{children}</div>
      )}
    </div>
  );
}

/** A layer's account, on its line (the owner's drawing, 2026-11-29): "as oleg", dimmed, in the line's type; its chevron —
 *  shown only while "as oleg" is hovered (owner 2026-11-30), focused or its menu is open — opens a Menu with Log out. */
/** An account's name, short (owner 2026-11-30): Cloudflare's default "<email>'s Account" loses "'s Account", and an
 *  email keeps 8 letters before the … and its whole domain (pat.exam…@example.com). */
const shortName = (name: string) => {
  const n = name.replace(/'s account$/i, '');
  const at = n.lastIndexOf('@');
  return at > 8 ? `${n.slice(0, 8)}…${n.slice(at)}` : n;
};
export function LoggedIn({ name, onLogOut, busy = false }: { name: string; onLogOut: () => void; busy?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <span data-testid="account" className="group/account inline-flex items-center gap-1 text-text-secondary">
      <span title={shortName(name) === name ? undefined : name}>as {shortName(name)}</span>
      <Button ref={ref} variant="link" size="md" iconOnly aria-label="Account options" title="Account options" aria-haspopup="menu" aria-expanded={open}
        disabled={busy} icon={<ChevronDownIcon className="w-4 h-4" />} onClick={() => setOpen(o => !o)}
        // 2px down: centered on the lowercase letters ("as oleg"), not the line box (measured 2026-11-30: 1.7px high)
        className={cx('translate-y-0.5 text-text-secondary hover:text-text transition-opacity', !open && 'opacity-0 group-hover/account:opacity-100 focus-visible:opacity-100')} />
      <Menu isOpen={open} onClose={() => setOpen(false)} triggerRef={ref} placement="bottom-start">
        <MenuItem label="Log out" onSelect={() => { setOpen(false); onLogOut(); }} />
      </Menu>
    </span>
  );
}

const noop = () => {};
/** An item of a window form (the Figma Input): the label on top; a read-only value — or a placeholder — with its icon
 *  actions inside the field (`icons`); text actions after it as outline buttons (`actions`); the helper line under it.
 *  `onOpen`: a click on the field opens its menu (the chevron in `icons` is the keyboard way). */
export function Prop({ label, value, placeholder, icons, actions, caption, testId, tooltip, onOpen, skeleton = false }: {
  label: string; value?: string | null; placeholder?: string | null; icons?: ReactNode; actions?: ReactNode; caption?: string | null;
  testId?: string; tooltip?: string; onOpen?: () => void;
  /** The loading state: the label as a bar of its width over the field's own box (Labeled + Field `skeleton`). */
  skeleton?: boolean;
}) {
  if (skeleton) return <Labeled label={label} skeleton><Field size="lg" skeleton value="" onChange={noop} /></Labeled>;
  const field = value != null || placeholder != null || icons != null;
  return (
    <Labeled label={label} caption={caption} data-testid={testId} title={tooltip}>
      <InputGroup layout="row" gap={2}>
        {field && <Field size="lg" readOnly value={value ?? ''} placeholder={placeholder ?? undefined} onChange={noop} aria-label={label}
          title={tooltip ? undefined : value ?? undefined} onClick={onOpen} trailing={icons} className="flex-1" />}
        {actions}
      </InputGroup>
    </Labeled>
  );
}
/** A row action: a ghost sm button. */
export const act = (label: string, onClick: () => void, o: { disabled?: boolean; loading?: boolean; title?: string } = {}): RowSlotSpec => ({
  type: 'custom', unboxed: true,
  node: <Button variant="ghost" size="sm" label={label} title={o.title} disabled={o.disabled} loading={o.loading} onClick={onClick} />,
});
/** The site's address as a row (owner 2026-11-30): the state in small words over the address — "Live at" /
 *  website-name.oleg.workers.dev, the words green while live — the address a link (↗) that opens it; `pending`: the kit
 *  spinner beside it (going live, a domain setting up); `right`: the domain's menu. */
/** A page outside the app: ink text and a dimmed ↗, opened in the browser. */
const OutLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Button variant="link" size="sm" title={href} className="h-5 min-w-0 shrink gap-1.5 text-sm text-text" onClick={() => open(href)}
    iconRight={<ArrowUpRightIcon className="w-4 h-4 shrink-0 text-text-secondary" />}>{children}</Button>
);
export function SiteRow({ title, address, href = null, live = false, pending = false, right, testId = 'publish-state' }: {
  title: string; address: string; href?: string | null; live?: boolean; pending?: boolean; right?: ReactNode; testId?: string;
}) {
  const text = <span className="truncate">{address}</span>;
  return (
    <div data-testid={testId}>
      <Row hover={false} className="px-0"
        eyebrow={<span className={live ? 'text-success' : undefined}>{title}</span>}
        // pr-4: 16 px between the address and the button beside it (owner 2026-12-13)
        title={<span className={`flex items-center gap-1.5 min-w-0 text-text${right ? ' pr-4' : ''}`}>
          {href ? <OutLink href={href}>{text}</OutLink> : text}
          {pending && <Spinner className="w-4 h-4 shrink-0" />}
        </span>}
        right={right ? [{ type: 'custom', unboxed: true, node: right }] : undefined} />
    </div>
  );
}

/** The footer asking before an action (Unpublish, Disconnect, Restore, a dirty branch switch): the question, then the verbs. */
export const FooterConfirm = ({ question, actions }: { question: string; actions: ReactNode }) => (
  <><span className="flex-1 min-w-0 text-xs text-text">{question}</span>{actions}</>
);
export const unsaved = (n: number) => `${n} unsaved change${n === 1 ? '' : 's'}`;
/** A branch switch with unsaved changes (Versions, Publish) — the one question a footer holds (culture.md Law 6): keep them
 *  as a version, or discard them; `onSwitch` runs the switch as the window's op. `cancel` = the window's own Cancel. */
export function SwitchConfirm({ client, changed, to, size, cancel, onSwitch }: {
  client: GitClient; changed: number; to: string; size: 'md' | 'lg'; cancel: ReactNode; onSwitch: (op: () => Promise<void>) => void;
}) {
  const go = (keep: boolean) => onSwitch(async () => {
    if (keep) await client.save(`Before switching to ${to}`); else await client.discard();
    await client.switchBranch(to);
  });
  return (
    <FooterConfirm question={`You have ${unsaved(changed)}. Save or discard them before switching to ${to}.`} actions={<>
      {cancel}
      <Button variant="danger" size={size} label="Discard & switch" onClick={() => go(false)} />
      <Button variant="primary" size={size} label="Save version & switch" onClick={() => go(true)} />
    </>} />
  );
}
/** The footer's one status sentence on its left edge; it takes the free width, so the buttons sit right (empty = a spacer).
 *  `working`: it says what is being done right now — a shimmer sweeps it (owner 2026-11-30). */
export const Status = ({ children, working = false }: { children: ReactNode; working?: boolean }) => (
  <span className={cx('flex-1 min-w-0 truncate text-xs text-text-secondary', working && 'sq-text-shimmer')} data-testid="unpublished">{children}</span>
);

/** The site's own `astro check` failed (docs/plans/2026-10-20-prepublish-type-check-design.md 19–21): the notice says what
 *  (no paths in a notice), then one row per error — its message, `file:line` on the right, the full location as tooltip. */
export function TypeErrors({ check }: { check: TypeCheck }) {
  const n = check.total;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest' }); }, [check]); // the answer to the click: never below the fold
  return (
    <div ref={box}>
      <OperationNotice title="The site's build will fail." detail={n === 1 ? '1 error stops it. Fix it, then publish.' : `${n} errors stop it. Fix them, then publish.`} />
      {check.errors.map((e, i) => (
        <Row key={i} size="sm" className="px-2" hover={false} title={e.message} rightText={`${e.file.split('/').pop()}:${e.line}`}
          rowProps={{ title: `${e.file}:${e.line}:${e.column} ${e.message}` }} />
      ))}
      {n > check.errors.length && <Row size="sm" className="px-2" hover={false} title={`${n - check.errors.length} more`} />}
    </div>
  );
}

export interface Notice { title: string; detail?: string; action?: { label: string; onClick: () => void; busy?: boolean }; links?: { href: string; label: string }[] }
/** Publish into, ledger 31 (docs/plans/2026-10-18-publish-into-existing-repo-design.md): another owner's repo may be an
 *  organization that hasn't approved Starquix. */
export const noAccess = (e: GitError, owner: string, login: string): Notice => (owner && owner !== login
  ? { title: e.message, detail: `If ${owner} is an organization, ask an owner to approve Starquix, or request access.`,
    links: [{ href: 'https://github.com/settings/applications', label: 'Request access' }] }
  : { title: e.message });
/** An error no window has words for: plain words, the raw message only behind Copy details (owner 2026-12-12: a raw
 *  "Unexpected token '/' … is not valid JSON" reached the Publish window). */
export const unexpectedNotice = (e: GitError): Notice => ({
  title: "That didn't work.", detail: 'Something unexpected went wrong. Try again, and if it keeps happening, tell us on Discord.',
  action: { label: 'Copy details', onClick: () => void navigator.clipboard?.writeText(`${e.code}: ${e.message}`).catch(() => {}) },
  links: [{ href: DISCORD_URL, label: 'Tell us on Discord' }],
});
export const NoticeView = ({ notice }: { notice: Notice }) => (
  <OperationNotice title={notice.title} detail={notice.detail} action={notice.action} links={notice.links} />
);
/** The one-time note after a first successful publish (owner 2026-12-12): drawn like the site row above it, a dimmed
 *  question over a ↗ link. The app sends nothing: the link opens the browser. No showcase link (owner 2026-12-12: nobody adds to it). */
export const FirstPublishNote = () => (
  <div role="status">
    <Row hover={false} className="px-0" eyebrow="How did your first publish go?"
      title={<OutLink href={DISCORD_URL}>Tell us on Discord</OutLink>} />
  </div>
);
const NOTE_KEY = 'sq:first-publish-note';
/** true once per install. The record is written first, so storage that fails shows the note never, not on every publish. */
export function claimFirstPublishNote(): boolean {
  try {
    if (localStorage.getItem(NOTE_KEY)) return false;
    localStorage.setItem(NOTE_KEY, '1');
    return true;
  } catch { return false; }
}
/** A row with a spinner: loading, checking. */
export const Busy = ({ label }: { label: string }) => (
  <div role="status"><Row size="sm" className="px-2" hover={false} title={label} left={[{ type: 'spinner' }]} /></div>
);

/** `tick` every 10 s while `active` — the next only once the last settled (a slow answer never piles up calls in main's
 *  project lane); a hidden window asks nothing. */
export function usePoll(active: boolean, tick: () => Promise<unknown>) {
  const latest = useRef(tick);
  useEffect(() => { latest.current = tick; });
  useEffect(() => {
    if (!active) return;
    let alive = true; let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => { if (alive) timer = setTimeout(() => void (document.hidden ? Promise.resolve() : latest.current()).catch(() => {}).finally(next), POLL_MS); };
    next();
    return () => { alive = false; clearTimeout(timer); };
  }, [active]);
}

/** Reports a running op to the window (its ⋯ waits — one op at a time). */
export function useReportBusy(busy: boolean, onBusy?: (busy: boolean) => void) {
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  useEffect(() => () => onBusy?.(false), [onBusy]);
}
