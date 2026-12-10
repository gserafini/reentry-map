# Analytics

Reentry Map keeps no per-visitor tracker. The old opt-in tracker (client queue, page and resource
trackers, search-journey events, `/api/analytics/*`) was retired on 2026-12-09.

What remains:

- `lib/analytics/usage-taps.ts`: `countTap(name)` sends only a tap name (Call, Website, Directions,
  ...) to `/api/usage`. It sends nothing when the browser sets Do Not Track or Global Privacy
  Control. `retireOldAnalyticsStorage()` clears the keys the old tracker left in visitors' browsers;
  `app/providers.tsx` calls it once on load.
- `lib/server/usage-counts.ts` and `app/api/usage`: the server side. Visits (kinds of pages, search
  category) are counted in middleware (`countUsage`); taps arrive at `/api/usage`. Counts are
  anonymous: no network address, no cookie, no identifier.

The `analytics_*` database tables from migration 031 are kept as-is; nothing reads or writes them.
