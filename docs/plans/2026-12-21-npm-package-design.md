# Spec: Starquix as an npm package for existing Astro repos

## Context

Today Starquix is a desktop app. It owns its projects (`~/Starquix/<id>/`), provides Astro from a shared runtime
(`desktop/runtime-deps`) and runs each project's `astro dev` from Electron main. Developers who already have an Astro
repo should be able to install Starquix into it and edit that repo visually:

```bash
npm i -D starquix
npx starquix        # opens the editor in the browser on this repo
```

Edits go straight to their working tree, so they review and commit them with their own git.

Most of the hard parts already exist:
- **The editor runs in a plain browser.** The web demo (#177) has the editor reach a Node host over HTTP
  (`app/src/services/webDesktop.ts` implements `SqDesktop`). The host side is `desktop/src/web-host.mjs`, which is
  `main.mjs` without Electron.
- **User configs are already wrapped.** `desktop/src/wrapper.mjs` and `preview-template/src/plugins/sq-wrapper-config.js`
  run a project's own `astro.config` with our plugins added, without editing the file.
- **The Astro-side core is plain JS.** `preview-template/src/plugins/*` (about 8k lines: source tagging, `/__sq/local/*`
  file routes, writers), plus `public/scripts/bridge.js` and the `Sq*.astro` views.

So the work is mostly packaging and a "repo mode" that turns off the desktop's app-owned-project behaviour.

## Why the package has a `bin`

`bin` is the `package.json` field that turns a package into a command. With
`"bin": { "starquix": "./bin/starquix.mjs" }`, `npx starquix` (or `"scripts": { "edit": "starquix" }`) works after
`npm i -D starquix`.

Something has to start a long-running Node process that spawns `astro dev` and serves the editor. The choices are:
- **a bin**: one small file, the standard npm way, the same as `astro dev` itself;
- **an Astro integration**: our code runs inside their dev server, and they edit their config;
- **telling users to run `node node_modules/starquix/dist/cli.mjs`**.

The bin is the least intrusive of the three. It doesn't add a dependency, it's just the entry file.

## Package layout

New workspace folder `packages/` in the app repo, with two published packages.

| Package | Contents | Runs in | Deps the user gets |
|---|---|---|---|
| `@starquix/core` | Astro-side: the Vite and rehype plugins, wrapper-config renderer, `bridge.js`, the `Sq*.astro` views (moved from `preview-template/src/plugins`, `public/scripts`, `src/components`). Host-side: sessions, supervisor, projects, ipc, http-guard (moved from `desktop/src`, no Electron) | the user's `astro dev`, and the host | `@astrojs/compiler`, `@babel/parser` and the few others those files import. No React, no editor deps |
| `starquix` | `bin/starquix.mjs`, the HTTP host (generalised `web-host.mjs`), and the **prebuilt editor SPA** (`app/dist`) as static files | the user's Node | `@starquix/core` only. React, TipTap, the AI SDK and the rest are bundled into the static editor build, so none of them reach `node_modules` |

- **Peer dependencies:** `astro`, plus `@astrojs/mdx` as an optional peer. The user's own versions are used; we never
  install or link a runtime.
- **Desktop and web demo** switch to importing `@starquix/core` (a workspace dependency), so there is one copy of the
  code. `preview-template` keeps its template files and imports the plugins from core.
- **Size:** the editor dist is 21 MB today, of which `astro-snapshot.json` is 3.9 MB and `assets/` 17 MB. Drop the
  snapshot (demo only), the component previews and unused fonts from the npm build. Target under 10 MB packed.

## Repo mode (what changes from the desktop behaviour)

| Desktop does | Repo mode does |
|---|---|
| Project = `~/Starquix/<id>`, seeded from Dexie (`projects.mjs` `seed`, `.sq/seed-complete.json`) | One project = `cwd`, or the nearest folder with `astro.config.*`. A `createRepoProject(dir)` with the same `exists/snapshot/read/serial` interface. `exists` is true, and `seed` refuses. |
| Links the shared `node_modules` and installs missing packages (`deps.mjs`) | Uses the repo's own `node_modules`. Preflight: `astro` resolves and its major version is supported, otherwise exit with a clear message |
| `upgradeSite` (`astro-upgrade.mjs`) rewrites old sites | Never runs. Report "unsupported Astro version" instead |
| `installSqFiles` may write `astro.config.mjs` / `src/content/config.ts` | Writes only under `.sq/`, plus `.sq/.gitignore` containing `*`. Never touches user files except through edits |
| Editor opens on ProjectsPage, with Dexie as the project list | `?repo=1` boot (or a `VITE_SQ_REPO` build flag) opens the one project straight away; no project list, import or new-project UI |
| Electron IPC | `webDesktop.ts` over HTTP, as in the demo, minus the session gate and Turnstile |

- **Features in the PoC:** the web demo's set (canvas, design panel, text, pages, CMS, SEO, variables).
- **Later, all local and low risk:** git/versions (it's their repo), the terminal and agents, and the MCP relay. Publish
  stays desktop-only at first.

## Security

The CLI is a local HTTP server that writes files and spawns processes, so it is locked down:
- It binds `127.0.0.1` only, and checks `Host` and `Origin` (guards against DNS rebinding).
- A random token goes in the opened URL (`http://127.0.0.1:4321/?t=…`), as Jupyter does. It is set as an HttpOnly
  cookie, and every `/api/*` call requires it.
- Keep `desktopGuard`'s per-instance token on the Astro child (`http-guard.mjs`), with the same route allowlist
  (`ipc.mjs` `requestPath`) and header allowlist that web-host uses.

## SSR

In `astro dev`, every route is rendered on request whatever `output` says, so SSR projects need no special handling.
Our hooks don't depend on the output mode:
- source tagging is a Vite transform;
- the `/__sq/local/*` file routes are Vite dev-server middleware in the Node process;
- the token guard matches only those paths, so the user's own API routes and middleware are untouched.

The wrapper handles function-style configs and keeps the user's adapter.

**Scope: local Node rendering only.** Adapters that render in their own dev runtime (`@astrojs/cloudflare` with
workerd, and any other adapter using the Vite environment API) are out of scope for now. The known blocker there is that
the injected `SqComponentView`/`SqPostView` routes read files with `node:fs` inside the page render.

| Case | Status (tested 2026-12-21 on Astro 7.5.2, `@astrojs/node` 11.2.1) |
|---|---|
| `output: 'static'` | Works |
| `output: 'server'`, or per-route `prerender = false` with `@astrojs/node` | Works. The repo's `.env` loads because `cwd` is the repo |
| Dynamic route with no `getStaticPaths`, data from a DB (`blog/[slug]`) and linked from another page | Works. Discovery finds the instances from links on static and SSR pages and lists them under `/blog`. A text edit on a post lands in `[slug].astro` |
| Dynamic route nothing links to (`products/[id]`) | Listed as its own row. Opening it renders the literal URL `/products/[id]`, so the param is `"[id]"`. Fine for pages that only echo the param, broken for pages that look the param up (404, redirect or throw). See "Dynamic routes" below |
| Server island (`server:defer`) | Works. The island's markup is tagged (source plus usage), and the island loads on the canvas. A text edit inside it becomes a per-instance prop, as for any component: the component's text becomes `{Astro.props.h3Text ?? "Live stock"}` and the usage gets `h3Text="…"`. The island's inner nodes don't show in the Layers tree |
| Pages behind auth middleware | Not tested; kept as is. The editor and the Astro child are both on `127.0.0.1`, which is same-site, so a login inside the canvas should stick |
| Content from a DB or API | Renders as in dev; runtime values are non-editable (expression ownership). Documented for users |
| Side effects of rendering | The editor renders pages more often than a person would. In the test, each editor open rendered the first post about once, plus one render per open and per edit. Documented for users |

### Dynamic routes (plan)

What exists: `discoverDynamicInstances` (`app/src/hooks/useLocalInstance.ts`) collects instance URLs from links on
static pages plus the collection that `getStaticPaths` reads. `ensureLocalPage(doc, path)`
(`app/src/store/useProjectSync.ts`) creates a doc page for any address, and `resolveLocalPageFile` maps an address no
discovery listed to the dynamic route file that serves it. So a page opened at a typed address already edits the right
file. What's missing is a way to give it an address.

1. **"Open at address…" on dynamic route rows** (smallest, do first). A dynamic route row with no discovered instances
   opens an inline input prefilled with the route (`/products/`) instead of rendering `/products/[id]`. Enter runs
   `ensureLocalPage(doc, address)` and `setActivePage`. The new row persists in the doc like a discovered post. The
   same action goes in the row's context menu for routes that have instances, to open one that isn't linked. Check the
   address against `dynamicRoutePattern(route)` before opening.
2. **Don't render the literal pattern.** Until an address is given, show an empty state ("This page needs an address,
   e.g. /products/42") instead of loading `/products/[id]`, which runs the user's lookup with a bogus param.
3. **Follow links on the canvas (check first).** If preview mode (▶) navigates to an address that matches a dynamic
   route, add it as a page through `ensureLocalPage`. Find out what preview navigation does today before building
   anything.
4. **Team-shared sample addresses (later, if asked).** An optional `starquix.previewPaths` array in `package.json`,
   merged into discovery, so a repo can commit the addresses to open. Only if 1 proves too manual.

## Library components in a user's repo (name clashes)

Inserting a library component (⌘K) copies it to `src/components/<Name>.astro` and imports it into the page
(`planLibraryComponent` in `app/src/components/Editor/localComponentInsert.ts`). In the desktop, every file under
`src/components` came from us, so "same basename = our copy, reuse it" was safe. A user's repo already has its own
`Header`, `Hero`, `Video` and so on. Tested on 2026-12-22 against the playground plus an SSR clone:

| Case | Result |
|---|---|
| Themed component (`@theme` tag: Header, Hero, Feature, Footer…), user has an untagged `Header.astro` | Works. `themedComponentFile` sees that the existing file isn't our copy and writes `HeaderClassic.astro` |
| Selection inside a user component (their `Header`, a `Card`) | Works. The insert goes into the page next to the instance, never into their component |
| Untagged component (Video, Media, Embed, BlogCard, BlogSlot, BlogPost, the pagination parts), user has a file with the same basename | **Broken.** No file is written; the user's `Video.astro` is inserted as `<Video />` with no props. In the test it threw and the page didn't render |
| The page already imports the name from elsewhere (`import Hero from '../sections/Hero.astro'`) | **Broken.** The import write refuses with `import name Hero already used`, and nothing is added (`failInsert` shows an error toast; its wording not checked) |
| Library asset path (`public/assets/…`) already exists | The existing file is kept (never overwritten), so our component shows the user's image. Low risk; not fixed |

Done (2026-12-22, `feat/npm-package`):
1. **Only reuse what is provably ours.** The shared parts already carry `@name`; their copies keep it. A new
   `sharedComponentFile` (`app/src/utils/libraryThemes.ts`) reuses `<Name>.astro` only when its `@name` matches, else
   writes `<Name>Starquix.astro` (then `…Starquix2`). Dependencies follow the same rule (`BlogSlot` → `BlogCardStarquix`).
   `isProjectCopyOf` uses it too: before, ⌘K hid our Video behind the user's `Video.astro`, so only theirs could be
   picked. An untagged same-named file still counts as our copy outside repo mode (`services/repoFlag.ts`), because
   desktop copies made before the tag have none.
2. **Free import name.** `freeImportName` (`app/src/utils/localStructural.ts`) reads the page's frontmatter: it reuses
   the name of an existing import of the same file, else picks `Name`, `Name2`, … unbound by any import or
   declaration. `insertLocalComponent` applies it before the import write.

   Verified: unit tests, plus a live run on the SSR clone. The user's `Video.astro` and `sections/Hero.astro` stay; ours
   land as `VideoStarquix` and `Hero2` (`import Hero2 from '../components/Hero.astro'`), and the page renders.

Still open:
3. **Say what happened.** When a clash changes the file or import name, the success toast names the file that was
   written ("Added HeaderClassic, your Header.astro is untouched").
4. **Scan beyond `src/components`** (later). The user's `src/sections/Hero.astro` shows on the canvas as plain
   markup, not as a component, because the component scan only looks in `src/components`. Repo mode should read the
   folders the pages actually import from.

## PoC (first milestone)

Goal: in a fresh `npm create astro` repo with Tailwind, run `npm i -D <packed tgz>`, then `npx starquix`. The browser
opens, you change a heading's text and a class, and `git diff` shows the edit.

1. **`packages/core`**: move the plugins, `bridge.js`, the `Sq*` views and the host modules (`ipc`, `supervisor`,
   `projects`, `instance`, `wrapper`, `http-guard`, `abort-safe`). Re-export from the old paths so desktop keeps working.
   Run the desktop and app tests.
2. **`createRepoProject`** in core, plus a `repo` option on `createInstance` that skips `linkNodeModules`,
   `installPackages`, `upgradeSite` and the user-file writes in `installSqFiles`.
3. **`packages/starquix`**: `bin/starquix.mjs` parses `--port` and `--no-open`, preflights Astro, then starts the
   host. The host is `web-host.mjs`'s handlers (shared code moved into core: `encode`/`decode`, the fetch handler
   marked "shortcut" in web-host). It also serves the editor dist statically and opens the browser.
4. **Editor**: a repo boot path in `webDesktopEntry.ts`/`main.tsx` that skips the session gate and opens the one
   project. The project id comes from `GET /api/repo`.
5. **Build script**: `npm run build:package` builds the editor with `VITE_SQ_WEB=1` and `VITE_SQ_REPO=1` into
   `packages/starquix/editor/`, then runs `npm pack` for both packages.

## PoC status (2026-12-21, branch `feat/npm-package`)

The PoC was built in a different order from the list above: steps 2 to 5 came first, importing the desktop modules
where they are (`packages/starquix/src/paths.mjs`). Step 1, the move into `@starquix/core`, comes next.

It works end to end on a throwaway repo:
- **Setup:** Astro 7, Tailwind 3, its own config and git. The CLI starts, and the editor opens straight into the repo.
- **Edit:** changing the `h1` on the canvas writes `src/pages/index.astro`. `git status` shows that one line and
  nothing else.
- **SSR:** the same holds with `output: 'server'`, `@astrojs/node` and `prerender = false`.
- **Security:** an `/api/*` call without the token, with a foreign `Host`, or with a foreign `Origin` gets 403.

What the PoC changed:
- **Desktop:** `createInstance({ repo })` skips the package install and linking, `upgradeSite` and
  `ensureContentConfig`. `installSqFiles(…, { userFiles: false })` writes only `.sq/` plus `.sq/.gitignore`.
  `installDesktopConfig(…, { repo })` drops `preserveSymlinks`, which would break pnpm. `projects.mjs` exports
  `readTree` and `readChanged`.
- **`packages/starquix`:** the bin, `host.mjs` (the web-host protocol plus the token, Host and Origin checks, the file
  watcher for outside edits, the editor's static files, `GET /api/repo` and `/api/repo/files`) and `repo-project.mjs`.
- **Editor:** `services/repoMode.ts` (`VITE_SQ_REPO`). The `/` route opens the repo project, and the first run in a
  browser fills its files before mounting. Otherwise the editor invents a Home page and the canvas shows a 404.
- **Repo mode doesn't write on open.** On desktop, opening a project writes `AGENTS.md` and `CLAUDE.md`
  (`useAgentFiles`). It also writes `src/styles/sq-variables.css` with Starquix's `sq-base` layer (`flow-root` on every
  block) and imports it into the layout: that is the default-collection seed in `Editor.tsx`. Repo mode skips the agent
  files and seeds the collection only in the doc, so the CSS file waits for the user's first variable. Before release,
  audit every other write that happens on open.

Found along the way:
- **Bug already on `main`: two `@astrojs/compiler` copies in the editor bundle.** `app` has ^2.13 and
  `preview-template` has ^4.0. Each copy's browser build has a Go shim that defines `globalThis.fs`, so the second one
  to load throws `Cannot redefine property: fs`: text save fails after a selection scan. The desktop build bundles both
  copies too. Locally, `resolve.dedupe: ['@astrojs/compiler']` in `app/vite.config.ts` (picks app's 2.13) makes text
  save work. It is **not** in this branch: decide which version should win (probably upgrade `app` to ^4) and fix it on
  `main` in its own PR with a regression test. Until then the package has the bug too.
- **Auth refresh:** the editor calls `POST /auth/refresh`, which gets 405 from the host. The call should be skipped in
  repo mode.
- **A plain `npm install` repo is missing packages the plugins need.** This came from the playground
  (`../starquix-playground`, Astro 7.5.2 from npm); the earlier fixture borrowed `preview-template/node_modules` and
  hid it. Two problems:
  1. **`@astrojs/compiler`:** Astro 7 doesn't install it, so the plugins' imports fail from `.sq/` and tagging fails on
     every file. The canvas renders, but nothing can be selected. `@starquix/core` must depend on it and the plugins
     must resolve it from there, not from the project. The playground declares it as a stopgap.
  2. **`@astrojs/markdown-remark`:** Astro 7.5 refuses to start when `markdown.rehypePlugins` is set without it. In
     repo mode the wrapper now drops our markdown hook when the package doesn't resolve, and the fallback config is
     `{}`, because it used to import `@astrojs/mdx` and `@astrojs/tailwind`.
- **Tailwind 4 is the biggest unknown.** The desktop runtime and its scaffold are Tailwind 3 (`@astrojs/tailwind`), but
  most current Astro repos use Tailwind 4 (`@tailwindcss/vite`). The next fixture to run.
- **Large repos and secrets (done in #195 review):** the browser copy outlives the run, so `snapshotRepo`
  (`src/repo-project.mjs`) lists a git repo with `git ls-files --cached --others --exclude-standard` (its `.gitignore`),
  and always skips `.env*`, `.dev.vars`, `*.pem`/`*.key`, `.astro`, `.vercel`, `.netlify`, `.wrangler`, `.output` and
  `coverage` on top of `SKIP`. Files over 20 MB stay on disk only; over 200 MB in all, the first open answers 413 with a
  message. Outside edits (`read`) use the same name filter.
- **Stable port (done in #195 review):** IndexedDB is per origin, port included, so a random port lost the editor's
  state each run. The default is now `repoPort(dir)` (4800–4999 from the path), falling back to a free port with a
  printed note; an explicit `--port` that's taken is an error.
- **Package size:** the editor build is 28 MB, 5 MB of it `astro-snapshot.json`.

To try it: `cd packages/starquix && npm run build:editor`, then `node <path>/packages/starquix/bin/starquix.mjs` inside
an Astro repo.

## After the PoC

- Peer-version matrix and preflight messages (Astro majors, Tailwind v3 vs v4). Find out today what a non-desktop
  Tailwind 4 repo does on the canvas.
- pnpm (strict hoisting) and Yarn PnP: core must declare every import it makes.
- Enable git, terminal, agents and MCP in repo mode.
- Optional thin `@starquix/astro` integration that only prints "edit at …" and starts the host. Not a replacement for
  the bin.
- The web demo replaces its copied `web-host.mjs` with `starquix`'s host (cloud backlog
  `web-demo-converge-on-web-server.md`).
- Release: see Distribution.

## Distribution

**Decision (2026-12-22): publish from this repo**, as workspaces under `packages/`, not from a separate repo.

Why:
- **The package is built from code that lives here:** the editor build (`app/`), the Astro plugins
  (`preview-template/src/plugins`) and the host modules (`desktop/src`). The desktop app ships the same code. A
  separate repo would turn every editor fix into a release of `@starquix/core` from here, a version bump there and a
  second PR.
- **Versions move in step with the desktop app**, so one tag should release both.
- **The package smoke test** (Verification) needs the editor build and the plugins from the same commit.
- **Precedent:** `mcp/` is already a workspace here with its own package (`starquix-mcp`).
- **The repo is public and MIT-licensed**, so npm provenance and trusted publishing from GitHub Actions work as-is.

A separate repo would pay off only with a different license, separate maintainers or an independent cadence; none
apply. Example sites (the playground) are the exception: they work best as standalone repos people clone.

Shape:
- Root `package.json` workspaces: add `packages/*`.
- Published: `@starquix/core` (Astro plugins plus host modules) and `starquix` (the CLI, the host and the prebuilt
  editor). Both carry the desktop version.
- `starquix`'s `prepack` builds the editor into `packages/starquix/editor/` (gitignored) and fails if the build is
  missing or over the size budget.
- `release.yml`: a job on the same `v*` tag as the desktop build runs `npm publish --provenance --access public` for
  core, then `starquix`. It uses npm trusted publishing (OIDC from this repo's workflow), not a stored token. If the
  cadences drift apart, it moves to its own tag prefix (`npm-v*`).
- CI (`ci.yml`): pack both packages and run the package smoke test on every PR that touches `packages/`, `app/`,
  `preview-template/src/plugins` or the shared `desktop/src` modules.

Before the first publish:
- **Command clash: done on `feat/npm-package`.** `starquix-mcp` declared a `starquix` command (`dist/check-cli.js`,
  which only answers `starquix check …`), so installing it next to `starquix` made the two fight over the name. The
  agent guidance tells coding agents to run `starquix check <changed .astro files>` (`sq-editable-catalog.js`, the
  generated `editableFormats.generated.ts`, `docs/reference/editable-formats.md`, the desktop `editability-hook.mjs`),
  so the command must keep working. Now the `starquix` CLI answers `check` by calling mcp's `runCheck`
  (`starquix-mcp` is its dependency), with the same arguments and exit codes, and `starquix-mcp` no longer declares the
  command. `dist/check-cli.js` stays: the desktop build bundles it (`desktop/scripts/build-mcp.mjs`).
- **Names:** `starquix`, `starquix-mcp` and `@starquix/core` are unclaimed on npm (404 on 2026-12-22). The owner
  creates the `@starquix` npm org and publishes a placeholder `starquix` to hold the name, then configures trusted
  publishing for both packages on this repo and `release.yml`. These steps need the owner's npm account.

## Critical files

- `desktop/src/web-host.mjs`: the base of the CLI host
- `desktop/src/{ipc,supervisor,projects,instance,wrapper,deps,astro-upgrade,http-guard}.mjs`
- `preview-template/src/plugins/*`, `preview-template/public/scripts/bridge.js`, `preview-template/src/components/Sq*.astro`
- `app/src/services/{webDesktop,webDesktopEntry,desktopDriver}.ts`, `app/vite.config.ts`, `app/src/main.tsx`
- Root `package.json` workspaces: add `packages/*`

## Verification

- Existing suites stay green: `npm test` (app), the desktop tests, and the web demo's `dev-local.sh` smoke test.
- New: `scripts/package-smoke.mjs` packs both packages and installs them into temp copies of three fixtures:
  - a minimal static site with Tailwind;
  - a blog with content collections and MDX;
  - SSR with `@astrojs/node`: per-route `prerender = false`, a DB-style `blog/[slug]` linked from `/blog`, an
    unlinked `products/[id]`, and a `server:defer` island (the shape tested on 2026-12-21).
  For each, it starts `starquix --no-open` and uses Playwright to open the URL with the token, select an `h1`, change
  its text and add a class. It then checks the file on disk and `git status`: only the edited file and nothing outside
  `.sq/`.
- Security checks: an `/api/call` without the token gets 403; a request with a foreign `Host` gets 403.
- Size check: the packed `starquix` tgz is under 10 MB, and `npm ls` in the fixture shows no React or editor deps.
