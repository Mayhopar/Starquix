import { useReducer, useState } from 'react';
import { Button, Row } from '@/components/ui';
import { ArrowUpRightIcon, CheckIcon, ChevronTreeIcon, CloseIcon, DiscordIcon } from '@/assets/icons';
import { Block, CONTROL_ROW, Pane, Spacer, Window } from '@/components/DeployModal/publishParts';
import { setShare, sharing, shouldAsk } from '@/services/numbers';
import { DISCORD_URL, openExternal } from '@/utils/supportLinks';
import olegPhoto from '@/assets/images/people/oleg.webp';

// The owner's copy, 12 December 2026: change nothing without him.
// Opt-in only: these lines are everything a yes sends, each event and field in TELEMETRY.md. A new event or field
// needs a new line here and COPY bumped in numbers.ts, so everyone is asked again.
const SENT = [
  'You opened the app', // First Run, Still Here
  'You made a project', // First Project
  'You used AI', // Used AI
  'You published a site, or a publish failed', // First Publish, Published, Publish Failed
  'You imported a website by its address, and if it worked', // WordPress Import Started / Finished / Failed
  "The desktop app's version, and Mac, Windows, Linux or other", // version, os, surface
  'The week you said yes, how many weeks ago that was, and a random ID (not your name)', // cohort, week, install
];
// Owner, 12 December: who you are comes first, it is what people fear most. True: the app never asks, and the
// collector keeps no IP, so a random ID never leads back to a person.
const NEVER = ['Who you are: we never ask your name or email', 'Your sites and files', 'What you write', 'Your AI chats and keys'];
// The site's privacy page, not GitHub: plain words, and it works before a push (owner, 12 December). Keep in step with TELEMETRY.md.
const PRIVACY_URL = 'https://starquix.app/privacy/#app';

const CHIP = 'flex size-6 shrink-0 items-center justify-center rounded-full';
/** One list as an accordion (owner, 12 December): closed at first, the heading opens it, chevron on the left. The hover
 * fill reaches 8px past the text (-mx-2 px-2), so the text stays in line with the rest. Each line a little dimmer than
 * the heading, behind a round chip (green tick: shared; red cross: never shared). Rows don't wrap. */
function List({ title, lines, yes }: { title: string; lines: string[]; yes: boolean }) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen(o => !o);
  return (
    <div>
      {/* The chevron sits in the same 24px column as the chips below, so both share one centre and the texts line up. */}
      <Row size="sm" className="-mx-2 px-2 h-8 rounded-md" onClick={toggle}
        rowProps={{ role: 'button', tabIndex: 0, 'aria-expanded': open, onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } }}
        left={[{ type: 'custom', unboxed: true, node: <span className={`${CHIP} text-text-secondary`}>
          <ChevronTreeIcon className={`w-4 h-4 transition-transform duration-150 ${open ? '' : '-rotate-90'}`} /></span> }]}
        title={<span className="text-sm-medium text-text">{title}</span>} />
      {/* A custom slot, not an icon slot: the icon box is 16px wide and squeezes the 24px chip into an oval. */}
      {open && lines.map(line => <Row key={line} className="px-0 h-8" hover={false} title={<span className="text-text/75">{line}</span>} left={[{ type: 'custom', unboxed: true, node: yes
        ? <span className={`${CHIP} bg-success-subtle text-success`}><CheckIcon className="w-4 h-4" /></span>
        : <span className={`${CHIP} bg-error-subtle text-error`}><CloseIcon className="w-4 h-4" /></span> }]} />)}
    </div>
  );
}
/** Dimmed ink like LoggedIn's link: the kit's yellow link is hard to read on the light window. */
const Link = ({ label, url }: { label: string; url: string }) =>
  <Button variant="link" size="sm" className="text-text-secondary hover:text-text" label={label} onClick={() => openExternal(url)} />;

/** The one first-run question (TELEMETRY.md). Closing it is a No, and nobody is asked twice. */
export function NumbersQuestion() {
  const [open, setOpen] = useState(shouldAsk); // nothing is sent while it is shown
  const answer = (yes: boolean) => { setShare(yes); setOpen(false); };
  const [nudge, setNudge] = useState(false); // the photo is hovered: the Discord button lights up
  return (
    <Window isOpen={open} onClose={() => answer(false)} title="Help us fix the bugs" closeButton>
      <Pane footer={<>
        <Link label="See everything that's sent" url={PRIVACY_URL} />
        <Spacer />
        {/* Owner, 12 December 2026: Yes is the yellow button, No the plain one. Same size, so a No stays one click. */}
        <Button variant="plain" size="lg" label="No thanks" onClick={() => answer(false)} />
        <Button variant="primary" size="lg" label="Yes, help out" onClick={() => answer(true)} />
      </>}>
        <div className="flex flex-col gap-4 p-4">
          <div className="text-sm leading-6 text-text">
            We can't read your mind. Knowing which features you use and what breaks is how we know what to fix next.
          </div>
          <List title="What you can share" lines={SENT} yes />
          <List title="What you never share" lines={NEVER} yes={false} />
          {/* Owner, 12 December 2026: his own face next to the ask. */}
          <div className="flex flex-col items-start gap-2 border-t border-stroke pt-4">
            <div className="text-sm leading-6 text-text">
              Rather not? That's fine. Tell{' '}
              {/* A pill like a tag (24px photo + name). Not a link; hovering it lights up the Discord button. */}
              <span onMouseEnter={() => setNudge(true)} onMouseLeave={() => setNudge(false)}
                className="-my-1 inline-flex items-center gap-1 rounded-full bg-btn-secondary-fill-default py-0.5 pl-0.5 pr-2 align-middle">
                <img src={olegPhoto} alt="" className="size-6 rounded-full" />
                Oleg
              </span>
              {' '}on Discord what's not working.
            </div>
            <Button variant="outline" size="md" icon={<DiscordIcon className="w-4 h-4" />} label="Join Starquix's Discord"
              className={nudge ? 'bg-bg-hover ring-2 ring-accent' : undefined} onClick={() => openExternal(DISCORD_URL)} />
          </div>
          {/* The consent rules: what a no does, where it is kept, how long, and how to take it back. */}
          <div className="text-xs leading-5 text-text-secondary">
            If you say no, nothing is sent. If you say yes, we keep what you share for 12 months, in our own database at
            Cloudflare in the EU. Change your mind in Settings, and we delete it.
          </div>
        </div>
      </Pane>
    </Window>
  );
}

/** Settings on the project list: the one switch, app-wide (never in a project's settings). Off deletes what was sent. */
export function NumbersSettings({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const on = sharing(); // read each render: the first-run answer may have changed it
  return (
    <Window isOpen={isOpen} onClose={onClose} title="Settings" closeButton>
      <Block>
        {/* One row (owner, 12 December): the switch, 16px, the name in body size, and on the right the privacy page as a link (↗).
            Name and link share one line box (items-baseline): centred in separate boxes, 14px and 12px text sit 1px apart. */}
        <Row size="sm" className={CONTROL_ROW} hover={false} titleGap="ml-4"
          left={[{ type: 'toggle', value: on, 'aria-label': 'Share usage counts', onChange: yes => { setShare(yes); refresh(); } }]}
          title={<span className="flex items-baseline justify-between gap-2">
            <span className="text-sm">Share usage counts</span>
            <Button variant="link" size="sm" className="h-auto gap-1 mr-1 text-xs text-text-secondary hover:text-text"
              aria-label="See everything that's sent (opens in a new tab)" onClick={() => openExternal(PRIVACY_URL)}
              iconRight={<ArrowUpRightIcon className="w-4 h-4 shrink-0" />}>See everything that's sent</Button>
          </span>} />
      </Block>
    </Window>
  );
}
