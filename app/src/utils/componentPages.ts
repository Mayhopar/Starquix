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

/** The one quiet hint an EMPTY component page shows. Editor scenery: it is
 *  rendered by the canvas and never written into the page file. */
export const COMPONENT_PAGE_HINT = 'Add elements, then select one and click Create component.';

/** Frontmatter marker carrying a component page's DISPLAY name. The file name
 *  itself stays space-free: a space in the viewer route is percent-encoded and
 *  the editor's route sync never matches it, so nothing can be drawn on it. */
export const PAGE_NAME_MARKER = '@sq-page-name';

/** The file base name for a display name: spaces are dropped. */
export function componentPageFileName(displayName: string): string {
  return displayName.replace(/\s+/g, '');
}

/** The display name a page file carries, or its file base name. */
export function componentPageDisplayName(source: string, fileBaseName: string): string {
  const marker = new RegExp(`^\\s*//\\s*${PAGE_NAME_MARKER}\\s+(.+?)\\s*$`, 'm').exec(source);
  return marker ? marker[1] : fileBaseName;
}

/** True for a file under `src/component-pages/`. */
export function isComponentPageFile(file: string | null | undefined): boolean {
  return !!file && file.replace(/\\/g, '/').startsWith(`${COMPONENT_PAGES_DIR}/`);
}

/** True for a file under `src/components/`. */
export function isComponentFile(file: string | null | undefined): boolean {
  return !!file && file.replace(/\\/g, '/').startsWith(`${COMPONENTS_DIR}/`);
}
