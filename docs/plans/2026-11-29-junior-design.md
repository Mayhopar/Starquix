# Junior — change your site by chat (design)

Goal: you, or your client, write to a chat bot ("change the title", "add a post about X"). The bot makes the change as
a draft, sends a preview link, and the owner taps **Publish**. The bot is called **junior**.

Status: agreed with the owner 2026-11-29 (brainstorm). Not built. It replaces parts of
[`2026-11-22-telegram-studio-design.md`](2026-11-22-telegram-studio-design.md) (see "What changes from the studio
design"). Items marked **(proposed)** were not discussed with the owner. Items marked **unverified** need a check
before they are built on.

## The model: one stem

```
Starquix (your computer, versions always on)
   │
   ├─ without GitHub ──→ Cloudflare (direct upload)
   │
   └─ Back up to GitHub ──→ GitHub ──→ Cloudflare / Vercel / Netlify / GitHub Pages
                               ↑
                             junior
```

- **Versions are always on**, saved on your computer. This is how Starquix works today ("Save version",
  `app/src/components/VersionPanel/VersionPanel.tsx:194`).
- **GitHub is optional.** It is off by default. Turning it on is the safer, proper setup: an online copy, Pull/Push,
  and more hosts.
- **Junior works through GitHub only.** It is a teammate that changes the GitHub copy, the same way you do.

## Decisions

| # | Decision | Why | Rejected |
|---|---|---|---|
| J1 | Versions are always on. The switch is "**Back up to GitHub**", not "Versioning on/off". | Nothing turns off. Users without GitHub can still go back to an older version. | No versions without GitHub: simpler, but removes a working feature and leaves only ⌘Z. |
| J2 | With GitHub on, **every host publishes from GitHub**. | One stem: all hosts already build from GitHub. One place holds the truth. | Junior on Cloudflare's own git storage (Artifacts): unproven, Vercel/Netlify can't build from it, and it makes junior a side path. |
| J3 | **One project, one way to go live.** Without GitHub: direct upload to Cloudflare. With GitHub: the host builds from GitHub. Never both. | Two ways to go live means one overwrites the other. | Keeping direct upload available on GitHub projects. |
| J4 | Direct upload is a **shortcut**, labeled honestly: no online backup, no junior, updates only from this computer. | Fine for a first publish or a test; not a long-term home. | Hiding it; making it the default. |
| J5 | Publishing and GitHub live in **one tab**: Project Settings → **Publishing**, drawn as layers (Starquix → GitHub → host). | Today Versions and Publish are two separate windows (`Footer.tsx` `onVersions` / `onDeploy`); they are one chain. | Keeping two windows. |
| J6 | Junior has **its own tab**: Project Settings → **Junior**. | It is set up on the side; it is not part of publishing. | Putting junior inside the Publishing tab. |
| J7 | Junior **runs in the user's own Cloudflare account**, whatever host their sites use. One bot per user serves all their projects. | Cloudflare gives the bot memory (Durable Objects), AI (Workers AI) and long jobs in one account. Starquix runs nothing. | Vercel: needs a separate database, scheduler and AI key; a rewrite. GitHub can't run an always-on bot. |
| J8 | Junior is **installed from the app**, using Starquix's Cloudflare sign-in. No command line, no GitHub step for the bot itself. | Seamless: one click after sign-in. | The "Deploy to Cloudflare" button: forces a GitHub copy of the bot. The `studio` CLI: not for end users. |
| J9 | The user **pays Cloudflare directly**, and the screen says so. | Starquix charges nothing for junior. The money question must be obvious. | An "Upgrade" step that looks like our paywall. |
| J10 | Chat apps: **Telegram and Slack**. | The owner's choice. | Discord: free-text messages need an always-on connection. |
| J11 | **Only the owner publishes.** Junior never makes anything live by itself. | The live site never depends on how the model reads "ok". (Carries over studio D6.) | Letting a client publish. |
| J12 | Junior gets **its own GitHub access**, limited to the repos the user picks. | Starquix's GitHub sign-in can write to all of the user's repos (`desktop/src/git/auth.mjs:21`, scope `repo`); a chat bot must not hold that. | Passing the desktop token to the bot. |
| J13 | Junior's changes reach Starquix like any teammate's: **"N new · Pull"**. No silent pulling. | You see that a newer version exists, and you decide. | Pulling automatically when the project opens. |
| J14 | Junior is free and self-installed. **(proposed)** A paid "we run it for you" version is a later option. | The code is public under MIT, so the code itself can't be sold. | Charging for self-install. |

## Project Settings → Publishing tab

Drawn as three layers, left to right.

1. **Starquix:** versions on your computer. Always there.
2. **GitHub:** off by default.
   - **Back up to GitHub:** sign in to GitHub, then pick or create a repo. Starquix already does both
     (`app/src/components/DeployModal/RepoChooser.tsx`).
   - When on: Pull/Push and the "X to push · Y to pull" count (`VersionPanel.tsx:171`), plus all hosts.
3. **Host:**
   - Without GitHub: Cloudflare only (direct upload, `app/src/components/DeployModal/CloudflarePublish.tsx`).
   - With GitHub: Cloudflare, Vercel, Netlify or GitHub Pages, each building from GitHub.
   - Each host needs a one-time "connect your GitHub repo" step on its own site. **Unverified** for Cloudflare with
     a GitHub repo: the 2026-11-22 notes only confirmed there is no API for connecting Artifacts.

### Switching

- **Turning GitHub on** for a site already published directly to Cloudflare: the same Cloudflare site starts building
  from GitHub, and the address stays. **Unverified:** that a Worker created by direct upload can be connected to
  Workers Builds afterwards.
- **Turning GitHub off:** Cloudflare goes back to direct upload, and junior turns off for this project. **(proposed)**
  If the host is Vercel, Netlify or GitHub Pages, warn first: that host stops updating, and offer Cloudflare instead.
- **Existing projects:** a project that already has a GitHub repo starts with GitHub on. A project with only local
  versions keeps them; they are pushed when GitHub is turned on.

## Project Settings → Junior tab

- **GitHub off:** the tab explains that junior works through GitHub and shows one button: **Back up to GitHub**.
- **Junior not installed yet** (once per user):
  1. Sign in to Cloudflare (skipped if already signed in for Publish).
  2. Cost screen: "Junior runs in your own Cloudflare account. Cloudflare charges about $5/month for this. You pay
     Cloudflare directly. Starquix charges nothing." Plus the daily AI cap, and [Open Cloudflare billing].
  3. **Deploy**: Starquix uploads the bot.
  4. Connect a chat app, with one screenshot per step, and check the token at once ("Connected ✓" or what's wrong):
     - **Telegram:** create a bot in BotFather, paste the token.
     - **Slack:** a prefilled link creates the Slack app from a manifest, install it, paste the token.
       **Unverified:** the prefilled-manifest link.
  5. The owner types the name clients will see, then sends the bot one message to register as the owner.
- **Installed, per project:**
  - Junior **on/off** for this project.
  - **Give junior access to this repo** (J12).
  - **Who can ask:** **Only me** or **Me + client**. For a client: an invite link and a QR code.

## Using junior

1. Someone allowed to ask writes a request (text, photos allowed).
2. Junior makes a draft: a new branch in GitHub with its commit.
3. The host builds a preview of that branch. Junior sends the preview link, a one-line summary and buttons.
4. Approval:
   - **Only me:** the owner gets **[Publish] [Change something]**.
   - **Me + client:** the client sees the preview and **[Change something]**. The owner gets **[Publish]**. The
     client gets "Sent to {owner name} for approval", then "Live ✅".
5. **Publish** merges the draft into the main branch. The host publishes it.
6. **Undo** in the chat reverts the latest published change while it is still the newest. **(proposed)** Owner only.
7. **Several projects:** **(proposed)** when the owner writes, the bot asks "Which site?" with buttons and remembers
   the last one. A client is paired to one site.

In Starquix:
- The Version panel shows "**N new · Pull**". Pulling is the user's choice.
- History shows junior's changes as **junior**, with who asked. **(proposed)** Commit author "junior", the message
  says who asked.
- **⌘Z** undoes only your own edits in the editor. It never undoes a pull (`app/src/core/state/yjsStore.ts:118-119`,
  undo tracks the `local` origin only).
- To go back further: Versions → **Restore**. A restore is saved as a new version (`VersionPanel.tsx:175`).
- If you and junior changed the same file, Starquix asks which one to keep (`desktop/src/git/engine.mjs:186`).

## Security and edge cases

Carried over from the studio design:
- **Unknown chat user:** "This bot is private." Nothing else happens.
- **Invite codes:** 128-bit, single use, expire after 7 days, stored hashed.
- **Daily AI cap** per site. When reached: "back tomorrow", and the owner is told.
- **Preview links are public** but hard to guess. Acceptable for site content.
- **Chat retries** (Telegram `update_id`, Slack retries) are ignored when already seen.
- **Prompt injection:** junior only edits files in one repo and has no web tool.

New:
- Junior's GitHub access covers only the repos the user picked (J12).
- A client can never publish or undo (J11).
- Secrets (chat token, GitHub key, webhook secret) are Worker secrets in the user's own Cloudflare account.

## Who pays

- **Cloudflare (user pays Cloudflare):** Workers Paid, $5/month, needed for the bot's long jobs. Workers AI above the
  free daily amount. The cost per edit is not measured yet.
- **The host** (Vercel, Netlify, …): their own plans, unchanged.
- **Starquix:** nothing.

## What exists vs what's new

Exists:
- Versions on your computer, Restore, branches (`VersionPanel.tsx`).
- GitHub sign-in, create/pick repo, Push/Pull, ahead/behind counts, choosing between conflicting files
  (`desktop/src/git/`).
- Cloudflare sign-in and direct upload (`desktop/src/cloudflare.mjs`, `CloudflarePublish.tsx`).
- Host list: Cloudflare, GitHub Pages, Netlify, Vercel (`DeployModal/publishParts.tsx:29-38`).
- A working Telegram bot prototype: draft → preview → Publish → Undo, on Cloudflare's own git storage (`studio/`).

New:
- Project Settings window with **Publishing** and **Junior** tabs (no settings window exists today).
- The bot works on GitHub instead of Cloudflare's git storage, with Cloudflare, Vercel and Netlify previews.
- Installing the bot from the app instead of the command line.
- Slack.
- Owner approval routing (Only me / Me + client) and the owner's display name.
- Junior's own GitHub access (J12).

## What changes from the studio design

- **Kept:** studio D1 (runs in the user's Cloudflare), D2 (one bot per user), D3 (Workers AI), D6 (only buttons
  publish), and the security list.
- **Replaced:** D4 (CLI setup) → install from the app (J8). D5 (git flow on Artifacts + Workers Builds) → GitHub +
  the user's host (J2).
- **Dropped:** `studio add` creating a repo and site Worker per client; Starquix's Publishing tab does that now.

## Limits

- **GitHub Pages makes no branch previews.** Junior needs Cloudflare, Vercel or Netlify as the host. With GitHub Pages
  the Junior tab says so.
- **Cloudflare's sign-in for Starquix is private today:** only members of the owner's Cloudflare account can sign in
  (`desktop/src/cloudflare.mjs:8-9`). Cloudflare must approve it before anyone else can install junior.
- Installing the bot needs more Cloudflare permissions than Publish has today (Durable Objects, Workers AI, secrets).
  **Unverified** which ones the OAuth client form offers.

## Spikes (in order)

| # | Spike | Pass | If it fails |
|---|---|---|---|
| J-S1 | Workers AI edits 10 typical requests on a real Starquix site (studio S1) | ≥ 8/10 previews right the first time; cost per edit noted | Claude via the user's own API key |
| J-S2 | Read the preview link for a branch from GitHub, for Cloudflare, Vercel and Netlify | Each host reports the link on the commit | Ask each host's API for it |
| J-S3 | Give junior repo-limited GitHub access in one click from the bot (a GitHub App created from a manifest) | The user picks repos; the bot can push only there | A fine-grained token the user creates by hand (one extra step) |
| J-S4 | Upload the bot to Cloudflare with Starquix's OAuth sign-in | Deploys with Durable Objects, Workers AI and secrets | Ask for more scopes; last resort the `studio` CLI |
| J-S5 | Connect an existing direct-upload Worker to Workers Builds from GitHub | Same address keeps working | A new Worker, then move the address |

The claim most likely to be wrong: **J-S1**, the quality of Workers AI edits on real sites.

## Out of scope (v1)

- Discord. Running junior anywhere but Cloudflare. A paid hosted junior.
- Direct upload to Vercel or Netlify without GitHub.
- Voice messages. Gating previews behind a login.
