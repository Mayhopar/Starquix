/**
 * Component pages (2026-12-18 design): the editor-workspace directory.
 *
 * A component page is never a site page. It lives outside `src/pages`, so Astro
 * neither routes nor builds it — the Pages list and an export build stay
 * unchanged with no exclusion code. It opens through the existing component
 * view (`/__sq_component_view/src/component-pages/…`).
 */
export const COMPONENT_PAGES_DIR = 'src/component-pages';
export const COMPONENTS_DIR = 'src/components';

/** True for a file under `src/component-pages/`. */
export function isComponentPageFile(file: string | null | undefined): boolean {
  return !!file && file.replace(/\\/g, '/').startsWith(`${COMPONENT_PAGES_DIR}/`);
}

/** True for a file under `src/components/`. */
export function isComponentFile(file: string | null | undefined): boolean {
  return !!file && file.replace(/\\/g, '/').startsWith(`${COMPONENTS_DIR}/`);
}
