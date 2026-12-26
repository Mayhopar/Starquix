/**
 * Which analytics a build sends (main.tsx). The packaged desktop app (starquix://) counts feature use on our own
 * collector; the web demo keeps Plausible page views (URL scrubbed, utils/analyticsUrl.ts). Repo mode (npx starquix,
 * services/repoMode.ts) runs on the user's machine against their repo: none at all.
 */
export type AnalyticsMode = 'numbers' | 'plausible' | 'none';

export function analyticsMode(protocol: string, env: { VITE_SQ_REPO?: string } = import.meta.env): AnalyticsMode {
  if (protocol === 'starquix:') return 'numbers';
  return env.VITE_SQ_REPO === '1' ? 'none' : 'plausible';
}
