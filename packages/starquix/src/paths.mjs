// Where the shared code lives. PoC: imported in place from the desktop checkout; the next step moves it into
// @starquix/core (docs/plans/2026-12-21-npm-package-design.md) and only this file changes.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../..');
export const templateDir = path.join(repoRoot, 'preview-template');
export const editorDir = path.resolve(here, '../editor');
