#!/usr/bin/env node
// starquix-studio: set up the Telegram studio in the builder's Cloudflare account (docs/plans/2026-11-22-telegram-studio-design.md).
//   init          once: deploy the agent, connect the Telegram bot, register the owner
//   add [dir]     per client site: repo + site Worker + pairing link
//   link <id>     a new pairing link for a site
//   update        redeploy the agent (after upgrading this package)
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { BUILD_COMMAND, parseJson, remoteOf, settingsLink, siteWrangler, slug, startLink, tokenOf, workersDevUrl } from './lib.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(os.homedir(), '.config', 'starquix-studio', 'config.json');
const NAMESPACE = 'starquix';
const die = msg => { console.error(`\n✗ ${msg}`); process.exit(1); };
const step = msg => console.log(`\n→ ${msg}`);

/** wrangler from this package; stdout captured (and echoed unless quiet), stderr shown (hidden when silent).
 *  `interactive` hands it the terminal (login): with stdout piped, wrangler treats the session as non-interactive. */
function wrangler(args, { cwd = PKG, input, quiet = false, silent = false, interactive = false } = {}) {
  const bin = path.join(PKG, 'node_modules', '.bin', 'wrangler');
  const stdio = interactive ? 'inherit' : [input == null ? 'inherit' : 'pipe', 'pipe', silent ? 'pipe' : 'inherit'];
  const r = spawnSync(existsSync(bin) ? bin : 'npx', existsSync(bin) ? args : ['--yes', 'wrangler', ...args], { cwd, input, encoding: 'utf8', stdio });
  if (!quiet && r.stdout) process.stdout.write(r.stdout);
  return { ok: r.status === 0, out: r.stdout ?? '' };
}
function git(cwd, args, env) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.status !== 0) die(`git ${args[0]} failed:\n${r.stderr}`);
  return r.stdout.trim();
}
const loadConfig = () => { try { return JSON.parse(readFileSync(CONFIG, 'utf8')); } catch { return die('Run `starquix-studio init` first.'); } };
/** POST to the studio's admin API; `conflict` replaces the message for a 409. */
async function admin(cfg, pathname, body, conflict) {
  const r = await fetch(`${cfg.studioUrl}${pathname}`, { method: 'POST', headers: { authorization: `Bearer ${cfg.adminSecret}`, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) die(r.status === 409 && conflict ? conflict : `studio ${pathname}: ${j.error ?? r.status}`);
  return j;
}
async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) die(`Telegram ${method}: ${j.description ?? r.status}`);
  return j.result;
}

async function init() {
  step('Cloudflare sign-in (wrangler)');
  if (!wrangler(['whoami'], { quiet: true, silent: true }).out.includes('You are logged in')) {
    if (!wrangler(['login'], { interactive: true }).ok) die('wrangler login failed');
  }
  console.log('Needs the Workers Paid plan ($5/mo): Artifacts and the model require it.');

  step('Telegram bot');
  console.log('In Telegram, open @BotFather, send /newbot, pick a name (e.g. "Jane Studio"), copy the token.');
  process.stdout.write('Bot token (hidden): ');
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = () => {}; // don't echo the secret (readline has no public mute)
  const token = (await rl.question('')).trim(); rl.close(); process.stdout.write('\n');
  const me = await tg(token, 'getMe');

  step('Deploying the studio agent');
  const deployed = wrangler(['deploy']);
  const studioUrl = workersDevUrl(deployed.out);
  if (!deployed.ok || !studioUrl) die('Deploy failed (see above).');
  const webhookSecret = randomBytes(32).toString('base64url'); const adminSecret = randomBytes(32).toString('base64url');
  for (const [name, value] of [['BOT_TOKEN', token], ['WEBHOOK_SECRET', webhookSecret], ['ADMIN_SECRET', adminSecret]]) {
    if (!wrangler(['secret', 'put', name], { input: value, quiet: true }).ok) die(`Could not set secret ${name}`);
  }
  await tg(token, 'setWebhook', { url: `${studioUrl}/tg`, secret_token: webhookSecret, allowed_updates: ['message', 'callback_query'], max_connections: 1, drop_pending_updates: true });

  mkdirSync(path.dirname(CONFIG), { recursive: true });
  const cfg = { studioUrl, adminSecret, bot: me.username };
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2)); chmodSync(CONFIG, 0o600);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const name = (await ask.question('Your name (clients see it): ')).trim(); ask.close();
  const { code } = await admin(cfg, '/admin/owner', { name });
  console.log(`\n✓ Studio is live at ${studioUrl} (bot @${me.username}).`);
  console.log(`\nOpen this on your phone to register as the owner:\n  ${startLink(me.username, code)}`);
}

async function add(dirArg = '.') {
  const cfg = loadConfig();
  const dir = path.resolve(dirArg);
  if (git(dir, ['status', '--porcelain'])) die('Commit or stash your changes first: the studio repo starts from your last commit.');
  const id = slug(path.basename(dir)); const worker = `sq-${id}`;

  step(`Preparing ${id}`);
  const wrote = [];
  if (!['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'].some(f => existsSync(path.join(dir, f)))) { writeFileSync(path.join(dir, 'wrangler.jsonc'), siteWrangler(worker)); wrote.push('wrangler.jsonc'); }
  if (!existsSync(path.join(dir, 'AGENTS.md'))) { writeFileSync(path.join(dir, 'AGENTS.md'), readFileSync(path.join(PKG, 'skill', 'AGENTS.template.md'), 'utf8')); wrote.push('AGENTS.md'); }
  if (wrote.length) { git(dir, ['add', ...wrote]); git(dir, ['commit', '-q', '-m', `studio: ${wrote.join(' + ')}`]); console.log(`Committed ${wrote.join(', ')} (edit AGENTS.md so the bot knows the site).`); }
  const workerName = (() => { try { return JSON.parse(readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8')).name; } catch { return worker; } })();
  const config = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'].map(f => path.join(dir, f)).find(existsSync);
  if (!readFileSync(config, 'utf8').includes('"previews"')) console.warn(`⚠ ${path.basename(config)} has no "previews" block: preview builds will fail. Add "previews": {}`);
  if (!readFileSync(config, 'utf8').includes('sq-build.txt')) {
    console.warn(`⚠ ${path.basename(config)} does not write dist/sq-build.txt, so the bot will never see a preview finish.\n  Set its build command to: ${BUILD_COMMAND}`);
  }

  step('Creating the git repo on Cloudflare (Artifacts)');
  let repo = wrangler(['artifacts', 'repos', 'create', id, '--namespace', NAMESPACE, '--json'], { quiet: true });
  if (!repo.ok) repo = wrangler(['artifacts', 'repos', 'get', id, '--namespace', NAMESPACE, '--json'], { quiet: true });
  const remote = repo.ok && remoteOf(parseJson(repo.out));
  if (!remote) die('Could not create or read the Artifacts repo (is the account on Workers Paid?).');
  const issued = wrangler(['artifacts', 'repos', 'issue-token', id, '--namespace', NAMESPACE, '--scope', 'write', '--ttl', '600', '--json'], { quiet: true });
  const token = issued.ok && tokenOf(parseJson(issued.out));
  if (!token) die('Could not get a push token for the repo.');
  // The token travels in the environment, never in argv or .git/config.
  git(dir, ['push', '-q', remote, 'HEAD:main'], { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Bearer ${token}` });
  if (git(dir, ['remote']).split('\n').includes('studio')) git(dir, ['remote', 'set-url', 'studio', remote]); else git(dir, ['remote', 'add', 'studio', remote]);

  step('First deploy of the site (builds locally)');
  const deployed = wrangler(['deploy'], { cwd: dir });
  const liveUrl = workersDevUrl(deployed.out);
  if (!deployed.ok || !liveUrl) die('Site deploy failed (see above).');

  const { code } = await admin(cfg, '/admin/sites', { id, name: path.basename(dir), repo: id, remote, worker: workerName, liveUrl, previewHost: new URL(liveUrl).host, clients: true },
    'Open your owner link first (from `init`).'); // A21: clients need an owner to approve their drafts
  console.log(`\n✓ ${id} is live at ${liveUrl}`);
  console.log(`\nOne manual step (Cloudflare has no API for it), about a minute:
  1. Open ${settingsLink(workerName)}
  2. Builds → Connect → Artifacts → repo "${id}" (namespace "${NAMESPACE}"), production branch main.
  3. Turn on "Builds for Preview branches".
  4. Leave the build command empty (wrangler.jsonc builds the site).`);
  console.log(`\nSend this link to your client (single use, 7 days):\n  ${startLink(cfg.bot, code)}`);
  console.log('\nYour own edits: commit, then `git push studio main` (that deploys).');
}

async function link(id) {
  if (!id) die('Usage: starquix-studio link <site-id>');
  const cfg = loadConfig();
  const { code } = await admin(cfg, `/admin/sites/${encodeURIComponent(id)}/link`);
  console.log(startLink(cfg.bot, code));
}

function update() {
  loadConfig();
  if (!wrangler(['deploy']).ok) die('Deploy failed.');
  console.log('\n✓ Studio agent updated.');
}

const [cmd, arg] = process.argv.slice(2);
const commands = { init, add: () => add(arg), link: () => link(arg), update };
if (!commands[cmd]) {
  console.log('Usage: starquix-studio <init | add [dir] | link <site-id> | update>');
  process.exit(cmd ? 1 : 0);
}
await commands[cmd]();
