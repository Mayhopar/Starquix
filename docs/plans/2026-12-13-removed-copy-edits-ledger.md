# Edits on a removed component copy no longer block Publish (2026-12-13)

Owner pick: "Publish checks pages" (option 1). An edit made on one copy of a component is stored under the
component's file plus the copy id (`src/components/Hero.astro:5:3~s<16 hex>`). Removing the copy leaves the edit in the
doc. The Export guard (`export/instanceOverlayGuard.ts`) refused it forever, and Show me found nothing to select.

Fix: when the guard refuses, the export reads the site's pages as the canvas does (`renderedCopyIds`, armed by the
Editor into `export/filesTruthZip.ts`), collects every copy id they render, and drops from the refusal each edit whose
copy id no page renders. An edit left out that way is skipped. Nothing is deleted: the never-purge rule
in `store/placementKeyMigration.ts` stands.

| # | Case | Behavior | Why |
|---|------|----------|-----|
| 1 | Guard finds nothing blocked | No page is read | Zero cost for the common publish |
| 2 | Blocked edit, copy still on a page | Still refused, same copy and Show me | The site would lose a change the user can see |
| 3 | Blocked edit, copy removed from every page | Skipped; publish goes on | It shows nowhere: shipping without it is what the user sees |
| 4 | Several blocked, some removed | Refusal lists only the live ones; Show me points at a live one | Show me then has something to find |
| 5 | Instance not running, or page discovery not done | No sweep: refusal as before | Absence can't be proven |
| 6 | Any page read fails (error, non-200, timeout) | No skipping at all: refusal as before | One unread page could hold the copy |
| 7 | Static pages (incl. /404, which answers 404) | Each one read; an error page answering its own status counts as read | Any can hold a copy |
| 8 | Dynamic route with discovered pages | Its first page read | A route's copy ids come from its template's invocation sites, the same on every page |
| 9 | Dynamic route whose posts unfold in Pages (blog) | Its first post read | Same as 8; posts are listed by `fetchRoutePosts` |
| 10 | Dynamic route with no known page | Nothing read there | An edit is only made on a page the editor showed; a route with none can't hold one |
| 11 | Edit stored under an older id scheme (`q…`, `p…`) | Matched against `data-sq-lq` / `data-sq-lp` too | Those keys stay until migration sees their page |
| 12 | Edit without a copy id, or on a deleted file / moved element | Unchanged (existing rules) | Already handled |
| 13 | Copy removed, then Undo before publish | Copy renders again, edit counts again | The edit was never deleted |
| 14 | 100+ pages | 3 reads at a time (discovery's limit); runs outside the project's write lane | Edits keep saving while it reads |
| 15 | Zip export and AI export | Same path (`readExportRows`) | One guard for every artifact |

Known limit (`shortcut:` in code): a copy rendered only on some pages of a dynamic route (a condition on the post's
data) is checked on the first page only. If that page lacks it, the edit is skipped while other pages show it. Upgrade:
read every page of the route when that case is reported.
