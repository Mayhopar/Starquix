# starquix

A visual editor for your Astro site. It runs on your machine, opens in your browser, and writes edits straight into
your repo's files, so you review and commit them with your own git.

> Proof of concept, not published yet. See `docs/plans/2026-12-21-npm-package-design.md`.

## Use

```bash
npm i -D starquix
npx starquix            # or: npx starquix path/to/site --port 4800 --no-open
```

Each project gets its own port (4800–4999, from its path), the same on every run: the editor keeps a copy of your
files and its history in browser storage, which is per port. If that port is taken, it uses a free one for that run
and says so. The browser copy never includes `.env*` files, files your `.gitignore` excludes, build folders
(`dist`, `.astro`, `.vercel`, `.netlify`, …) or files over 20 MB; a project with over 200 MB left after that is
refused.

`npx starquix check [--json] <files>` reports markup in `.astro` files the editor can't edit. Coding agents run it
after writing Astro files (exit 0: all editable, 1: see the report).

You need Astro 5 or newer, installed in the project. Starquix uses your `node_modules` and your `astro.config` as they
are.

## What it writes

- Your source files, but only when you edit something.
- `.sq/`: its own files, with a `.gitignore` that ignores the whole folder.

Nothing else. It doesn't change `astro.config`, `package.json` or your lockfile.

## Security

The editor server listens on `127.0.0.1` only. The link it prints carries a one-time token; without it, every request
is refused. Don't share the link: anyone who opens it can edit your files while Starquix runs.

## SSR projects

Starquix runs `astro dev`, which renders every page on request whatever `output` you set. Sites with
`output: 'server'` or `export const prerender = false` work as they do in dev, with your adapter and your `.env`.

Things to know:

- **Your pages really run.** The canvas loads your pages from your dev server against your real dev database, APIs and
  services. It loads them more often than you would by hand: when the editor opens, when you switch pages and after
  each edit. Pages that do something on every visit (count views, send email, write to a database) will do it each
  time. Keep side effects in POST handlers or actions, or point dev at a test database.
- **Data from the server isn't editable.** Text that comes from a database, an API or the session (`{post.title}`)
  shows on the canvas but can't be edited there. Edit it where it lives. The markup around it, in your `.astro` files,
  is editable.
- **Dynamic routes** (`[slug].astro`). Starquix lists a route's pages from links on your other pages and from
  `getStaticPaths`. A page nothing links to shows as the bare route (`/products/[id]`), rendered with the literal
  parameter. If your page looks that parameter up, it shows your 404 or redirect there. An "open at address" action
  is planned; until then, link the page from somewhere, even temporarily.
- **Server islands** (`server:defer`) load on the canvas and can be edited. A text edit inside one is saved as a prop
  on that usage, as with any component.
- **Local Node rendering only.** Adapters that render in their own runtime during dev, such as `@astrojs/cloudflare`
  with workerd, aren't supported yet.
