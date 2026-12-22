/**
 * Repo mode (VITE_SQ_REPO=1): the editor build served by `npx starquix` for a user's own Astro repo, where files in
 * src/components are the user's, not copies the app made. No imports, so pure rules and stores can read it.
 */
export const isRepoMode = (): boolean => import.meta.env.VITE_SQ_REPO === '1';
