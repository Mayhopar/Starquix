// Test-only: a smart-HTTP git server (the system's `git http-backend` behind node:http) standing in for Artifacts.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const backend = path.join(execFileSync('git', ['--exec-path']).toString().trim(), 'git-http-backend');
export const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

/** A bare repo `site.git` seeded with `files` on main, served over HTTP. */
export async function gitServer(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'sq-studio-'));
  const bare = path.join(root, 'site.git'); const work = path.join(root, 'work');
  sh(root, 'init', '-q', '--bare', '-b', 'main', bare);
  sh(bare, 'config', 'http.receivepack', 'true');
  sh(root, 'init', '-q', '-b', 'main', work);
  const write = (rel: string, text: string) => { const f = path.join(work, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  sh(work, 'add', '-A');
  sh(work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed');
  sh(work, 'push', '-q', bare, 'main');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const cgi = spawn(backend, { env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method!, CONTENT_TYPE: req.headers['content-type'] ?? '',
      GIT_PROTOCOL: String(req.headers['git-protocol'] ?? ''), REMOTE_USER: 'x' } });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0); let sent = false;
    cgi.stdout.on('data', (chunk: Buffer) => {
      if (sent) { res.write(chunk); return; }
      head = Buffer.concat([head, chunk]);
      const i = head.indexOf('\r\n\r\n'); if (i < 0) return;
      const headers: Record<string, string> = {}; let status = 200;
      for (const line of head.subarray(0, i).toString().split('\r\n')) {
        const [k, ...v] = line.split(':'); const value = v.join(':').trim();
        if (k.toLowerCase() === 'status') status = parseInt(value, 10); else headers[k] = value;
      }
      res.writeHead(status, headers); res.write(head.subarray(i + 4)); sent = true;
    });
    cgi.stdout.on('end', () => res.end());
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/site.git`, bare, work,
    /** Another writer (the builder) pushes a commit to main. */
    pushFromBuilder(rel: string, text: string) {
      sh(work, 'pull', '-q', bare, 'main'); write(rel, text); sh(work, 'add', '-A');
      sh(work, '-c', 'user.name=b', '-c', 'user.email=b@b', 'commit', '-q', '-m', 'builder edit'); sh(work, 'push', '-q', bare, 'main');
    },
    close: () => { server.close(); rmSync(root, { recursive: true, force: true }); },
  };
}
