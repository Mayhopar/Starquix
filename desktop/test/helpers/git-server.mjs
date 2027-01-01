// Test-only "GitHub": the system git's smart-HTTP CGI (`git http-backend`) over bare repos in `root`.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';

export function bareRepo(root, name) {
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', path.join(root, `${name}.git`)]);
  return `${name}.git`;
}

const pkt = b => Buffer.concat([Buffer.from((b.length + 4).toString(16).padStart(4, '0')), b]);
/** A v0 upload-pack answer carrying `pack` (refs still come from http-backend), side-band when the client asked. */
function answerWith(pack, req, res) {
  const body = [];
  req.on('data', c => body.push(c));
  req.on('end', () => {
    const sideBand = /side-band(-64k)?/.test(Buffer.concat(body).toString('latin1'));
    const chunks = [pkt(Buffer.from('NAK\n'))];
    if (!sideBand) chunks.push(pack);
    else { for (let i = 0; i < pack.length; i += 65000) chunks.push(pkt(Buffer.concat([Buffer.from([1]), pack.subarray(i, i + 65000)]))); chunks.push(Buffer.from('0000')); }
    res.setHeader('Content-Type', 'application/x-git-upload-pack-result');
    res.end(Buffer.concat(chunks));
  });
}

/** `uploadPack()` → a pack Buffer answers the next fetch with it instead of the repo's own (tests that need a pack
 *  shape system git never sends, e.g. a delta before its base); null = the real answer. */
export async function startGitServer(root, { uploadPack } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const crafted = req.method === 'POST' && url.pathname.endsWith('/git-upload-pack') && uploadPack?.();
    if (crafted) return answerWith(crafted, req, res);
    const cgi = spawn('git', ['http-backend'], { env: { ...process.env,
      GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', REMOTE_USER: 'test', // REMOTE_USER enables receive-pack
      PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method,
      CONTENT_TYPE: req.headers['content-type'] ?? '' } });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0); let sent = false;
    cgi.stdout.on('data', chunk => {
      if (sent) return void res.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) return;
      for (const line of head.subarray(0, end).toString().split('\r\n')) {
        const [k, ...v] = line.split(':'); const value = v.join(':').trim();
        if (k.toLowerCase() === 'status') res.statusCode = parseInt(value, 10); else res.setHeader(k, value);
      }
      sent = true; res.write(head.subarray(end + 4));
    });
    cgi.on('close', () => res.end());
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: name => `http://127.0.0.1:${server.address().port}/${name}`, close: () => new Promise(r => server.close(r)) };
}
