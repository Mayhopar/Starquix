// Agent's own GitHub access (plan M2.1, ledger C1/C2; spike J-S3): a GitHub App the owner installs on their repositories.
// The app's private key signs a short JWT; GitHub trades it for an installation token (1 hour), which git uses.
const cat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap(p => [...p]));
/** A DER element: its tag, its length (short or long form), its body. */
const tlv = (tag: number, body: Uint8Array) => {
  const n = body.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return cat(Uint8Array.from([tag, ...len]), body);
};
const RSA_ALG_ID = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);

/** PEM → PKCS#8 DER. GitHub hands out PKCS#1 ("RSA PRIVATE KEY") and WebCrypto imports only PKCS#8, so that one is wrapped. */
export function pkcs8(pem: string): Uint8Array {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0));
  if (!pem.includes('RSA PRIVATE KEY')) return der;
  return tlv(0x30, cat(Uint8Array.from([0x02, 0x01, 0x00]), RSA_ALG_ID, tlv(0x04, der)));
}

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

/** The app's RS256 JWT: issued 60 s back (clock drift), 9 minutes of life (GitHub allows 10). */
export async function appJwt(appId: string | number, pem: string, now = Math.floor(Date.now() / 1000)) {
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', pkcs8(pem), alg, false, ['sign']);
  const data = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
  return `${data}.${b64url(new Uint8Array(await crypto.subtle.sign(alg, key, new TextEncoder().encode(data))))}`;
}

export const GITHUB_HEADERS = { accept: 'application/vnd.github+json', 'user-agent': 'starquix-agent', 'x-github-api-version': '2022-11-28' };
const EARLY_MS = 5 * 60_000; // C2: a fresh token 5 minutes before the old one expires

/** Installation tokens, cached per installation until shortly before they expire (C2). */
export function githubApp({ appId, pem, fetch = globalThis.fetch, now = Date.now }: {
  appId: string | number; pem: string; fetch?: typeof globalThis.fetch; now?: () => number;
}) {
  // The pending request is cached too: two steps at once ask GitHub once. Build one per isolate (M2.2), not per call.
  const cache = new Map<number, Promise<{ token: string; expires: number }>>();
  async function fresh(installation: number) {
    const r = await fetch(`https://api.github.com/app/installations/${installation}/access_tokens`, { method: 'POST', headers: {
      ...GITHUB_HEADERS, authorization: `Bearer ${await appJwt(appId, pem, Math.floor(now() / 1000))}` } });
    const b = await r.json().catch(() => ({})) as { token?: string; expires_at?: string; message?: string };
    if (!r.ok || !b.token || !b.expires_at) {
      // C1: the app was removed from the account (or the repo moved out of its reach)
      throw Object.assign(new Error(`GitHub access token: ${r.status} ${b.message ?? ''}`.trim()), { code: [401, 403, 404].includes(r.status) ? 'no-access' : 'github' });
    }
    return { token: b.token, expires: Date.parse(b.expires_at) };
  }
  return {
    async token(installation: number) {
      const hit = await cache.get(installation)?.catch(() => null);
      if (hit && hit.expires - EARLY_MS > now()) return hit.token;
      const next = fresh(installation);
      cache.set(installation, next);
      next.catch(() => cache.delete(installation));
      return (await next).token;
    },
  };
}
