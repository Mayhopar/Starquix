# Buy a domain before the first publish — ledger (owner 2026-11-30: "Allow buying first")

Before: `cloudflareDomain` refused without a published Worker ("Publish to Cloudflare first"); the window hid Get a domain.
Now: a domain can be bought (or an owned one used) for a project that was never published; the first publish puts the
site on it. Cloudflare attaches a custom domain to a Worker, so the attach waits for the first publish — the status poll
already attaches a recorded, unattached domain (ledger 58), so no new attach path is needed.

Config: buying pre-publish records `starquix.cloudflareAccount` (the account it was bought on) + `starquix.cloudflareDomain`,
and no `starquix.cloudflareWorker`. That pair — account set, no Worker — only exists through this path.

| # | Case | Decided behavior |
|---|------|------------------|
| 1 | Never published, signed in, account chosen | Get a domain on the "Will be at" row, enabled. |
| 2 | Buy (price shown) pre-publish | Charges (price re-checked in main as today); records account + domain; no attach (no Worker yet). Returns the purchase state. |
| 3 | "Use it" (a domain already theirs, no price) pre-publish | Never charges; records account + domain. |
| 4 | Pre-publish, but this project's Worker lives on another account (Worker set, account ≠ the signed-in one) | Refused before any charge: `invalid` "Publish to this Cloudflare account first" (the window's generic notice). |
| 5 | Status pre-publish with a domain | From the registration: in progress → `registering` (polled); action required → `confirm-email`; failed → `failed`; otherwise → `waiting` (new state: bought, goes live with the first publish; not polled). A failing lookup → `unknown` (a sign-out still surfaces). |
| 6 | Window pre-publish with a domain | One row, the state over the domain: `waiting` → "Will be at" bakery.com; else the domain's title (Registering, Confirm your email for, Couldn't register, Can't check) + spinner while settling; right: Manage ⌄ (Use another domain; "Registering…" disabled while money is in flight). Notices as today. |
| 7 | The address written before the first build (`cloudflareAddress`) | The recorded domain for this account (https://bakery.com), as it already is once published — even while registering. |
| 8 | First publish | A new Worker; the recorded domain is KEPT (bought for this account, no Worker before); tag/published/attached/probe cleared as today. The poll then attaches: setting-up → https → live (existing 53–62). |
| 9 | First publish fails (build, upload) after buying | Domain stays recorded; nothing else changes; Publish again. |
| 10 | "Use another domain" pre-publish | Forgets the domain (Cloudflare untouched); the account record stays (harmless). |
| 11 | Signed out / another account pre-publish | Signed out: nothing shown. Another account: status shows nothing for this project there; buying there records that account + its domain; the first domain stays registered on its account, forgotten here. |
| 12 | Domain bought on A, publish while signed into B | Publish on B clears the domain (account switch, as today); it stays registered on A. |
| 13 | Double-click Buy / buy during a publish | UI busy guard (ledger 34) — unchanged. |
| 14 | Charged, then recording failed / app killed | Search shows it as theirs → "Use it" records it without a charge (C8). |
| 15 | Unpublished (offline) project | No Get a domain (unchanged: the "Was live at" row has none). |
| 16 | Published project | Unchanged (buy → attach at once). |
| 17 | Deploy circle pre-publish | Idle (no Worker) — unchanged. |
