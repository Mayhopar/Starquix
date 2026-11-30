import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { appJwt, githubApp, pkcs8 } from './github-app';

const keys = (bits = 2048, type: 'pkcs1' | 'pkcs8' = 'pkcs1') =>
  generateKeyPairSync('rsa', { modulusLength: bits, privateKeyEncoding: { type, format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const verifies = (jwt: string, publicKey: string) => {
  const [h, p, s] = jwt.split('.');
  return verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url'));
};

describe('GitHub App JWT (C2, spike J-S3)', () => {
  it("signs with GitHub's PKCS#1 key, wrapped for WebCrypto; iat 60 s back, 9 minutes of life", async () => {
    const { privateKey, publicKey } = keys();
    expect(privateKey).toMatch(/BEGIN RSA PRIVATE KEY/);
    const jwt = await appJwt(12345, privateKey, 1_800_000_000);
    expect(verifies(jwt, publicKey)).toBe(true);
    expect(JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())).toEqual({ iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: '12345' });
  });

  it('a key already in PKCS#8 passes through', async () => {
    const p8 = keys(2048, 'pkcs8');
    expect(pkcs8(p8.privateKey)).toEqual(new Uint8Array(Buffer.from(p8.privateKey.replace(/-----[^-]+-----|\s/g, ''), 'base64')));
  });
});

describe('installation tokens', () => {
  const { privateKey } = keys();
  const answer = (token: string, expiresAt: number) => new Response(JSON.stringify({ token, expires_at: new Date(expiresAt).toISOString() }), { status: 201 });

  it('a token is reused until 5 minutes before it expires, then a fresh one is asked for', async () => {
    let clock = Date.parse('2026-12-01T10:00:00Z');
    const fetch = vi.fn().mockResolvedValueOnce(answer('t1', clock + 3_600_000)).mockResolvedValueOnce(answer('t2', clock + 7_200_000));
    const app = githubApp({ appId: 7, pem: privateKey, fetch, now: () => clock });
    expect(await app.token(42)).toBe('t1');
    clock += 50 * 60_000;
    expect(await app.token(42)).toBe('t1');
    clock += 6 * 60_000; // 4 minutes left
    expect(await app.token(42)).toBe('t2');
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.github.com/app/installations/42/access_tokens');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it('C1 an installation that is gone (app removed) is no-access', async () => {
    const app = githubApp({ appId: 7, pem: privateKey, fetch: vi.fn(async () => new Response('{"message":"Not Found"}', { status: 404 })) });
    await expect(app.token(42)).rejects.toMatchObject({ code: 'no-access' });
  });
});
