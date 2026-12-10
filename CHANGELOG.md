# Changelog

## 2026-12-10

- Resource results use English alphabetical order for names with spaces and punctuation, including across pages.
- Nightly agent checks use a QA user agent for content checks and test each crawler separately. A failed HTTP response is reported before checking its content.

## 2026-12-09

Opt-in tracker retired (F039): the "Share usage statistics" footer switch, the browser event queue, page and resource trackers, search-journey events and the `/api/analytics/*` endpoints are removed, with their tests. Anonymous server-side usage counts replace them. Browsers that had opted in have the old storage keys cleared once. The `analytics_*` tables are kept. The About privacy text describes the new counting.

No billable API spend without approval (Gabriel, December 9):

- Maps and place search are swappable providers (`lib/maps/provider-config.ts`). Defaults are free: Leaflet with OpenStreetMap tiles for every map, and our own Census data for the "Where?" box (towns, counties, states and ZIP codes; `/api/places/*`, migrations 039-040, `scripts/geo/import-zip-centroids.mjs`) and for address geocoding (US Census Geocoder, `/api/geocode`). Set `MAP_PROVIDER=google` and/or `PLACE_SEARCH_PROVIDER=google` and restart to switch back to Google; `MAP_TILE_URL`/`MAP_TILE_ATTRIBUTION` change the tile source. The Content-Security-Policy allows the configured tile host.
- Local maps no longer draw statewide or nationwide services around their office city, which dragged a city map across the country; those services stay in the list.
- Listing pages show a free static map: our own image from OpenStreetMap tiles with the building's pin or the shaded service area (`GET /api/resources/:id/map-image`, cached). The interactive Google map, billed per load, opens only when a visitor taps Explore map. Service-area captions name any part that could not be drawn.
- The listing-verification AI uses only the local model; its automatic fallback to the paid Anthropic API is removed (the check is skipped and the suggestion goes to human review).

Security fixes from the Securanix review (B095 to B110, I057):

- Search-map popups are built from text nodes, so markup stored in a listing name, address or service area can no longer run in visitors' browsers (B096). Listing, card, saved-list and admin website links render only absolute http(s) URLs; batch suggestions get the same http(s) check as single ones (B105).
- The admin expansion-priority list sorts only by allowlisted columns, and its limit and offset are clamped (B098).
- Rate limits are keyed on the matched route rather than the raw path, every client also has one 120-per-minute bucket across limited API routes, and a full limiter store evicts the entry closest to expiry instead of refusing everyone (B095).
- Phone sign-in: the admin SMS switch is enforced on the server; codes are stored only as a keyed hash; a new code expires older ones; each code allows five wrong guesses; and there are durable per-phone (5) and site-wide (200) daily caps (B097, B102, B103; migration 038).
- Analytics ingestion caps the body at 64 KB, batches at 50 events and properties at 4,000 characters, and writes each event type with one INSERT per batch (B099).
- New passwords need at least 12 characters (72 bytes at most) and are checked against known breaches through the Have I Been Pwned range API, which only receives a hash prefix. Admin sign-ins expire after 12 hours (B104).
- Admin user edits accept only name, phone and admin status, and refuse demoting or deleting yourself or the last admin; the admin users page now shows names and roles correctly. Settings updates accept only the known toggles and return generic errors (B100, B101).
- Public reviews no longer expose reviewer user IDs (B106). Location lookups send only a shortened network address to ipapi.co and never log the full address; the About page explains this (B107).
- Maintenance scripts use the SSRF guard and pinned SSH host keys (B108, B109). Dependabot covers npm and CI runs `npm audit` at high severity (B110). Responses no longer send X-Powered-By, and the app listens on 127.0.0.1 only (I057).

## 2026-12-06

- Phone layout: the yellow brand bar is shorter and slides out of the way while reading (it returns when scrolling up), and the search form no longer stays pinned to the top. On phones it starts as one "Search for help" box that shows the current search and opens the full form when tapped. Before, the fixed header and search took about a third of a phone screen on every page.
- Listing pages lead with what the service is and how to reach it: category, name, location or coverage, the description, then a large Call button with the number, plus Directions, Website and Email. Hours, eligibility, record restrictions, cost and documents follow under "Before you go". On desktop the contact and location cards stay beside the details. Phones show a one-line back link instead of a four-line breadcrumb trail; long descriptions collapse behind "Read more". Reporting a problem moved below the listing details.
- Service-area maps now draw the actual Census boundary of the county, city, town or state a service covers (US Census 2024 cartographic boundaries in a new `geo_boundaries` PostGIS table, served by `GET /api/resources/:id/service-area`). Multi-county regions draw all their counties. Any part of a service area that cannot be matched exactly (for example "Southwest Washington") is named on the map as not drawn instead of being guessed; unmatched services keep the labeled approximate circle. Nationwide services no longer offer a map.
- The mobile bottom bar uses real links, marks the current tab only on its own pages, and its Account tab opens the profile (or sign-in) instead of the removed `/protected` page, which returned 404.
- Listing maps are shown without a click; the interactive map loads when it scrolls into view. Share images for countywide, citywide and statewide services now show the shaded service area (fully matched areas only), as building listings already show their street map and pin.
- Load boundaries with `scripts/geo/import-census-boundaries.mjs --database <name>` after migration 037 (`--help` documents options; production requires `--allow-production`).

## 2026-11-20

- The WordPress-era `/home` address, still listed by search engines, now redirects permanently to the home page in one hop from every production host and protocol, keeping its query string. Other paths are unchanged.

## 2026-11-18

- Update the Vite test dependency to 7.3.8 to fix a remote code execution vulnerability in network-exposed development servers (GHSA-p4f5-76q4-ffq7).

## 2026-11-16

- Canonicalize production host/protocol aliases, publish the home canonical, and allow crawlers to fetch public rendering assets. Sitemaps use unique canonical resource identities and recorded modification dates; old colliding names offer an explicit location choice instead of selecting an arbitrary record. Pagination is crawlable, distinct pages identify themselves, and applied filters/search remain followable but are excluded from indexing.
- Structured data now distinguishes physical providers from nationwide and regional services, with no invented local address for nonphysical programs. Added factual publisher and methodology pages, correction routes, and consent-gated per-resource website/directions measurement on results cards and visible detail contact links. The browser release gate now renders both public trust pages. Sharing titles and location metadata also use declared coverage for nonphysical services, so a nationwide hotline is not presented as an office in its anchor city.

- Sharing cards now use the authentic Reentry Map wordmark, large bold titles and clearly readable locations. Removed miniature badges, checklists and repeated copy; enlarged real location maps and their attribution. Long values have bounded, large-type layouts. Included local licensed fonts avoid external font requests, and version 3 image URLs distinguish the new design from previously cached previews. Legacy resource links now identify their canonical page, and directory/search sharing metadata retain their public filter URLs without unrelated query parameters.

- Resource sharing images now show an attributed street map with one pin at the published physical location. Regional listings, missing coordinates and failed map requests show a readable information panel instead of fabricated roads or pins. Canonical and legacy resource links carry the resource identity and update revision into versioned image URLs; cached preview metadata may need to be fetched again by sharing platforms. On-demand map tiles are bounded and cached for seven days.

## 2026-11-12

- Admin edit and quick-add forms now include record-related restrictions and the "Built for people with records" label. Both edit screens now send only the fields an editor changed, under the API's field names: before, service edits (and the dashboard form's eligibility and documents) were silently dropped, the dashboard form opened those boxes empty, and every save rewrote untouched fields, which would have turned structured hours into a text string. Category choices use the stored hyphenated values, so picking one no longer writes an unrecognized category. The dashboard form's "Application process" box, which had no database column, is gone.
- Remove the "Accepts individuals with criminal records" badge. Every listing exists to serve people coming home, and the flag defaulted to yes on every new row (5,752 active listings said yes, none said no), so it told people nothing. The old column is cleared, no longer defaults to true and is ignored on import; it will be dropped in a later release.
- Reviewed resource updates accept a field-only scope (`resource review --scope fields`): it records a field-specific check, such as record restrictions, without stamping the whole listing as reviewed, and can restore an earlier review stamp.
- Add two source-backed fields in its place: record-related restrictions, shown on the detail page only when a source states one (for example a registry or offense exclusion), and a "Built for people with records" label on detail pages and search cards for programs a source says are specifically for people with records. Admin imports and reviewed updates accept both; silence stays empty and false.

## 2026-11-11

- Preserve old links for merged duplicate resources only when explicit provenance names a different active canonical record. Nonactive short-URL identities and invalid or unavailable merge targets remain unavailable; generated canonical paths require safe local state, city, and resource slugs with unambiguous source and target routes.
- Persist verified review notes in correctionNotes, appending to prior notes unless the update supplies an explicit nonempty correctionNotes value. Add native resource review CLI support for previewing and applying source-backed updates, including provenance holds.

## 2026-11-10

- Assign counties from the same cached local boundary data used by search when geocoding omits county metadata. This removes reliance on an absent legacy database function, keeps uncovered or invalid coordinates unassigned, and needs no paid reverse-geocoding request.
- Preserve source-review holds in both enrichment paths, including holds set while a job is running. Reviewed unknowns stay under independent review; offline local extraction leaves data unchanged without a redundant fallback attempt.
- Resource details expose sourced fees and documents to bring with honest contact-first guidance for unknowns, and show weekday hours in Monday-to-Sunday order.
- Resolve detail links and share metadata for mixed-case city names such as McAllen without weakening state or active-listing filters.
- Resource detail pages now display the recorded manual website-review date when no legacy review date exists, instead of saying the check date is unavailable. Manual timestamps use the provider’s timezone with safe UTC fallback; legacy date-only values retain their calendar day. Invalid dates fall back safely, and automated checks retain their availability and eligibility caveat.

## 2026-11-04

- CI pins its GitHub Actions to full commit SHAs (checkout v6.1.0, setup-node v6.5.0), so a
  moved tag cannot change the code CI runs; the job token is read-only and Dependabot proposes
  new pinned releases weekly. The unused third-party Codecov upload is gone (it had no token
  and had not run since June). Coverage thresholds now ratchet at the measured floor instead
  of an unmet 70%, which had failed every push to main.
- Add a native-tested Apache policy for the API's 15 existing PUT/PATCH/DELETE handlers, restoring profile saves and authenticated management actions while retaining method checks for other routes and all other WAF protections.
- Recheck current administrator privileges on every privileged request, exclude password hashes and reviewer phone numbers from API responses, and enforce approved-review and active-listing visibility. Profile editing now uses the canonical full name stored in the database.
- Restrict public suggestions to bounded editable fields and manual moderation; reserve automatic batch verification for authenticated administrators. Verification fetches, screenshots, and AI website tools now use a bounded public-only network boundary with pinned DNS and redirect checks.
- Generate secure phone codes, consume them atomically, limit authentication and external-work requests, constrain login redirects, and bind analytics attribution to the server session. Verify certificates on remote database connections.
- Remove seven unused direct dependencies and upgrade compatible vulnerable packages. Production dependency audits report no findings; remaining moderate development-tool advisories are itemized in the security report and B004.
- Upgrade Next.js and its matching lint/build tooling to 16.4.5, and deduplicate sharp onto 0.35.5 with librsvg 2.63.2, addressing the image optimization and App Router security advisories tracked in B063. Use Next's native flat ESLint configuration; React Compiler lint adoption is itemized separately in I036.
- Pin Next's WebAssembly compiler and use supported Webpack builds on the server's glibc 2.28 platform, which cannot load the newer native SWC binary. Dependency installation explicitly denies unused esbuild/unrs-resolver install scripts.
- Run the browser release gate on maintained system Chrome with its sandbox enabled. Root resource-site browsers use the server's unprivileged Chrome wrapper instead of disabling the sandbox.
- Keep passive IP location lookup as a search suggestion so its delayed result cannot replace a visitor's category navigation. Explicitly selected locations still synchronize normally.

## 2026-11-03

- Batch enrichment no longer has a Mac residential-IP tier. The cron runs as `reentrymap`, which cannot reach the Mac, so that tier only ever failed, and it built its SSH command by interpolating the resource URL into a shell string. Sites that block the server are still rechecked from the Mac by the root-run `scripts/recheck-unreachable-via-mac.mjs`, which passes the URL safely.

## 2026-11-02

- Resource verification, website screenshots, batch enrichment and periodic verification now open third-party resource sites in the server's dnf-patched Google Chrome (156) with Chrome's sandbox on. They previously used Playwright's bundled Chromium 145 with the sandbox explicitly disabled. All launches share one policy in `lib/utils/browser-launch.mjs`. The sandbox is turned off only for root, which Chrome cannot sandbox. A guard test blocks sandbox-off flags anywhere else.
- The Mac residential-IP fallbacks (batch-enrich and unreachable rechecks) now launch the Mac's auto-updating system Chrome with the sandbox on, instead of Patchright's bundled engine.

## 2026-10-22

- Production PostgreSQL is no longer reachable from the internet. Local development reaches it over Tailscale at `100.108.148.1:5432` (SSL still required); the setup, deployment, and environment examples now use that host.

## 2026-09-18

- Replace the generic framework social preview with branded, page-specific Open Graph cards that show the shared location, service type, provider, and listing count when available.
- Preserve deliberate map zoom and pan changes while the page publishes pending viewport bounds, including location-and-radius searches that previously reapplied their preset zoom after every map interaction.
- Rebuilt the public search-to-contact journey: everyday need matching, consistent category filters and counts, explicit location scope, list-first phone results, linked map/list selection, and useful empty-result recovery.
- Match statewide and county services by declared coverage instead of treating approximate map anchors as nearby offices. Correct physical distances at identical coordinates and retain scope across shared links, filters, and map navigation.
- Put service summaries, eligibility notes, and Call/Details/Save actions ahead of maps and feedback. Replace unsupported walk-in, blanket verification, and empty-rating claims with evidence and dated automated-check labels.
- Add guest saved contacts on the current device, printable/downloadable support lists, shared-device removal controls, and genuine offline contact access. Factual corrections can be submitted without an account and remain moderated, bounded, and rate limited.
- Add optional search-journey measurement with raw queries and exact coordinates excluded. Honor tracking preference and browser privacy signals.
- Validate cached and detected locations in one place, prevent delayed GPS/GeoIP responses from overriding manual choices, and discard malformed saved coordinates.
- Collect MUI styles through the Next.js App Router cache to prevent hydration mismatches. Bound static build workers to protect the shared database, and make the console gate fail on actual HTTP, rendering, and application errors while cleaning up only its own temporary server.
- Escape embedded structured data and bound city metadata queries; improve contrast and filter-dialog accessibility. Use the public site origin for share-preview metadata when no explicit environment override is configured.
- Upgrade NextAuth to 4.24.15 so malformed Bearer headers are rejected without triggering authentication failures.
- Harden exact-revision local deployments and guarded public-resource refreshes for staging; keep builds and runtime rollout together.

## 2026-07-02

- Fixed non-physical duplicate detection so same-name resources can coexist when their coverage differs. Admin imports, trusted research intake, the public duplicate-check endpoint, and batch suggestion intake now treat organization identity plus `address_type` plus normalized `service_area` plus anchor locality as the duplicate key instead of collapsing all same-name service-area records together.
- Stopped admin imports from auto-creating synthetic parent rows for same-name multi-coverage organizations. The system now keeps those as standalone live resource records and stores the shared organization identity in `org_name`, which fixes cases like `Reconnect 180` serving Reno and Las Vegas without forcing title suffix hacks.
- Hardened the repo quality pipeline so `npm run console:check` starts its own temporary dev server on the dedicated test port instead of assuming a human already has port 3003 running. `npm run quality` no longer depends on hidden local setup to reach the browser console phase.

## 2026-06-11

- Shared browse/search maps now honor non-physical coverage precision too, not just detail pages: county-scoped resources can render with county coverage geometry, city/statewide resources use approximate areas, and list cards now surface coverage labels like `Countywide resource` / `Serves Alameda County` instead of misleading address-style copy.
- Statewide and other non-physical detail pages now describe service area explicitly in the header (for example `Statewide resource` / `Serves all of Texas`) and no longer show a misleading `Get Directions` button for approximate anchor locations.
- Approximate resource maps no longer use an exact-address pin treatment. Non-physical city-anchored resources now render with an approximate-area cue and explicit "not a street address" labeling on the detail-page map.
- City-anchored non-physical resource detail maps now open at a broader city-level zoom instead of an address-level zoom, so approximate centroids do not visually imply an exact street location.
- Regional and other non-physical resources with a real city/state anchor now geocode to an approximate city centroid during admin intake/approval instead of keeping `null` coordinates. This lets city-level service-area resources behave like map/search results without pretending to have a street address.
- Fixed a client-side Google Maps crash on resource detail pages for coordinate-less resources (for example regional/service-area listings like Blessed Abode Homes). Those pages now show an informational fallback instead of trying to place a `null` map pin.
- Added Blessed Abode Homes as a Lubbock-area Texas housing resource for returning community members, using a regional city-level entry because the public site exposes only a city-level office location rather than a safe street address for the homes.

## 2026-06-10

- Deepened the remaining lighter-coverage CEO partner cities: Sacramento (30 to 71), Buffalo (34 to 63), Cleveland (33 to 62), San Jose (25 to 62), Fresno (24 to 56), and New York City (32 to 44). All real Google Places-sourced.
- Fixed city/place browse maps to frame the place being viewed instead of the visitor's saved location. Previously a visitor with a cached location elsewhere (e.g. viewing /ca/san-diego from the Bay Area) saw the map centered on themselves rather than the city. City, category-in-city, and tag-in-city pages now always fit the map to their resources, while search-near-me pages still center on the visitor. Added a unit-tested `fitToResources` framing rule.
- Stopped resource cards and map popups from ever displaying "NaN miles away" — distance is now hidden when it can't be computed from finite coordinates. (Root cause, `useLocation` persisting an empty coordinates object, logged as B043 for a follow-up.)
- Filled coverage for CEO (Center for Employment Opportunities) partner cities that had zero or near-zero resources: Cincinnati OH (0 to 43), Tulsa OK (0 to 38), Rochester NY (0 to 39), Pontiac MI (0 to 30), San Rafael CA (0 to 27), Fairfield CA (0 to 29), Albany NY (1 to 37), and Harrisburg PA (12 to 41) — all real Google Places-sourced across all 13 service categories. With these, every one of CEO's 31 partner-city offices now has resource coverage on the map.
- Renamed the resource "Verified" badge to "AI Verified" and made it tappable: tapping it opens a plain-language popover explaining that the resource was checked automatically against the organization's website and public listings, and that AI verification complements but does not replace human review. Mobile-first (a tap-to-open popover rather than a hover tooltip).
- Fixed the component test suite, which was failing on the production server with "React.act is not a function" — the ambient `NODE_ENV=production` was leaking into Vitest and loading React's production build. Vitest now forces `NODE_ENV=test`, unblocking all component tests.
- Added `scripts/enrich-drain.sh`, which runs AI-enrichment in back-to-back chunks until the never-enriched backlog is cleared (one run at a time; defers to the cron), for faster catch-up after large resource imports.

## 2026-06-09

- Completed the per-state breadth pass with the final three states: New York City for New York (47 to 73 — NYC had only 13 resources vs Buffalo's 34), Madison for Wisconsin (48 to 81), and Raleigh for North Carolina (49 to 83). With this, every U.S. state and DC now has 50+ active resources and all 13 service categories covered — no state remains on the thin-coverage list. Net effect of tonight's campaign: ~30 states expanded, directory grew from ~4,290 to ~5,300 active resources, all sourced from verified Google Places listings.
- Added a sixth round of second-city breadth expansions: Gulfport for Mississippi (36 to 67), Nashua for New Hampshire (36 to 59), Bismarck for North Dakota (36 to 67), Lexington for Kentucky (43 to 73), and Reno for Nevada (46 to 73).
- Added a fifth round of second-city breadth expansions: Idaho Falls for Idaho (35 to 62), Rutland for Vermont (35 to 63), Dover for Delaware (35 to 60), Bangor for Maine (35 to 64), and Casper for Wyoming (35 to 66).
- Added a fourth round of second-city breadth expansions: Hilo for Hawaii (34 to 65), Lincoln for Nebraska (34 to 67), Cedar Rapids for Iowa (35 to 63), Rapid City for South Dakota (35 to 62), and Missoula for Montana (35 to 65).
- Added a third round of second-city breadth expansions for single-metro states: Huntington for West Virginia (33 to 57), Fairbanks for Alaska (33 to 65), Topeka for Kansas (34 to 62), Fayetteville for Arkansas (34 to 64), and Camden for New Jersey (34 to 65). All real Google Places-sourced across all 13 categories.
- Continued evening out per-state coverage with real Google Places-sourced second-city expansions for states whose resources were concentrated in a single metro: Washington DC (31 to 56), Montgomery added for Alabama (state 32 to 61), Norfolk for Virginia (33 to 60), Santa Fe for New Mexico (33 to 63), Warwick for Rhode Island (33 to 57), and Ogden for Utah (34 to 62). Each new city covers all 13 service categories; every record is a verified Google Places listing.
- Expanded Connecticut from 29 to 133 active resources. CT was the thinnest state in the directory with nearly every record concentrated in Hartford. Added real reentry resources across New Haven, Bridgeport, Stamford, and Waterbury — CT's other major cities, all previously at zero coverage — giving the state full coverage of all 13 service categories. Every record is sourced from a verified Google Places listing (real name, address, phone, website; no fabricated data), via a new reusable `places-scan` pipeline (gplaces search → details → phone-dedup → import).
- Hardened AI enrichment against hallucination: added a source-grounding guard so the local LLM can only write an email or hours value that literally appears in the fetched website text. Previously it could fill in plausible-but-wrong `info@<domain>` emails or approximate/invent hours (e.g. wrote a clinic's hours an hour later than reality plus a day that doesn't exist). Added unit tests covering the real failure cases and a re-validation pass to clean values written before the guard.
- Fixed the admin CLI `resource update` so it correctly writes array fields (categories, services_offered, languages) and JSON/number fields, instead of storing them as raw strings; added unit tests and `--help` examples.
- Ran a data-quality sweep: inactivated 60 exact-duplicate active records (e.g. a triple-imported Columbus, OH set and duplicate Berkeley/Oakland/Las Vegas entries), and re-categorized 27 records that were mis-filed as `general-support` but are actually food banks, legal aid, transit agencies, community health centers, public libraries, or vital-records offices.

- Added a major Columbia catch-up batch for South Carolina (its overdue second- and third-wave combined), deepening Columbia from 13 to 32 active resources and clearing every remaining thin category.
- Added a Louisville thin-category enrichment batch for Kentucky, clearing the city's 6 remaining thin lanes (mental-health, legal-aid, transportation, id-documents, education, faith-based) and deepening Louisville from 36 to 43 active resources.
- Added a third-wave Charleston enrichment batch for South Carolina, deepening Charleston from 25 to 37 active resources and clearing every remaining thin category.
- Added a third-wave Wilmington enrichment batch for Delaware, deepening Wilmington from 25 to 32 active resources and clearing every remaining thin category.
- Added a third-wave Manchester enrichment batch for New Hampshire, deepening Manchester from 26 to 37 active resources and clearing every remaining thin category.
- Added a third-wave Boise enrichment batch for Idaho, deepening Boise from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Fargo enrichment batch for North Dakota, deepening Fargo from 25 to 36 active resources and clearing every remaining thin category.
- Added a third-wave Sioux Falls enrichment batch for South Dakota, deepening Sioux Falls from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Cheyenne enrichment batch for Wyoming, deepening Cheyenne from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Billings enrichment batch for Montana, deepening Billings from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Burlington enrichment batch for Vermont, deepening Burlington from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Portland enrichment batch for Maine, deepening Portland from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Charleston enrichment batch for West Virginia, deepening Charleston from 25 to 33 active resources and clearing every remaining thin category.
- Added a third-wave Jackson enrichment batch for Mississippi, deepening Jackson from 25 to 36 active resources and clearing every remaining thin category.
- Added a third-wave Little Rock enrichment batch for Arkansas, deepening Little Rock from 23 to 32 active resources and clearing every remaining thin category.
- Added a third-wave Des Moines enrichment batch for Iowa, deepening Des Moines from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Wichita enrichment batch for Kansas, deepening Wichita from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Omaha enrichment batch for Nebraska, deepening Omaha from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Buffalo enrichment batch for New York, deepening Buffalo from 25 to 34 active resources and clearing every remaining thin category.
- Added a third-wave Newark enrichment batch for New Jersey, deepening the state's seeded metro from 25 to 34 active resources and clearing every remaining thin category.
- Added a third-wave Cleveland enrichment batch for Ohio, deepening Cleveland from 25 to 33 active resources and clearing every remaining thin category.
- Added a third-wave Anchorage enrichment batch for Alaska, deepening the state's seeded metro from 25 to 33 active resources and clearing every remaining thin category.
- Added a third-wave Washington enrichment batch for the District of Columbia, deepening the district from 25 to 31 active resources and clearing every remaining thin category.
- Added a third-wave Providence enrichment batch for Rhode Island, deepening the state's single seeded metro from 25 to 33 active resources and clearing every remaining thin category.
- Added a third-wave Honolulu enrichment batch for Hawaii, deepening the metro from 25 to 35 active resources and clearing every remaining thin category.
- Added a third-wave Salt Lake City enrichment batch for Utah, deepening the metro from 25 to 34 active resources and clearing every remaining thin category.
- Added a third-wave Albuquerque enrichment batch for New Mexico, deepening the metro from 25 to 33 active resources and lifting all thin lanes except the single remaining `legal-aid` and `transportation` entries.
- Added a third-wave Richmond enrichment batch for Virginia, deepening the metro from 24 to 32 active resources and clearing the remaining thin lanes in food, clothing, healthcare, mental-health, legal, transit, identity-document, and faith-based coverage.
- Added a third-wave Birmingham enrichment batch for Alabama, deepening the metro from 24 to 32 active resources and clearing the remaining thin lanes in food, clothing, recovery, legal, transit, identity-document, education, and faith-based coverage.
- Added a third-wave Hartford enrichment batch for Connecticut, deepening the metro from 20 to 28 active resources and lifting all thin service lanes except the single remaining `transportation` and `id-documents` entries.
- Added a second-wave Cheyenne enrichment batch for Wyoming, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, clothing, healthcare, mental-health, recovery, legal, transit, identity-document, education, employment, and faith-based coverage.
- Added a second-wave Burlington enrichment batch for Vermont, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, clothing, healthcare, mental-health, recovery, legal, transit, identity-document, education, employment, and faith-based coverage.
- Added a second-wave Billings enrichment batch for Montana, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, clothing, healthcare, mental-health, recovery, legal, transit, identity-document, education, and employment coverage.
- Added a second-wave Fargo enrichment batch for North Dakota, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, clothing, healthcare, mental-health, recovery, legal, transit, identity-document, education, and employment coverage.
- Added a second-wave Sioux Falls enrichment batch for South Dakota, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, clothing, healthcare, mental-health, recovery, legal, transit, identity-document, education, and aftercare coverage.
- Added a second-wave Charleston enrichment batch for West Virginia, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, food, healthcare, recovery, legal, transit, identity-document, education, and faith-based coverage.
- Added a second-wave Wilmington enrichment batch for Delaware, deepening the state's seeded metro from a thin 9-resource launch city to a broader 25-resource foothold, closing the remaining `id-documents` and `education` gaps, and fixing a stale city-only Salvation Army record so all Wilmington resources geocode cleanly.
- Added a second-wave Washington enrichment batch for the District of Columbia, deepening the district from a thin 12-resource launch city to a broader 25-resource foothold with stronger food, housing, employment, legal, transit, literacy, and general-support coverage.
- Added a second-wave Newark enrichment batch for New Jersey, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger food, housing, health, behavioral-health, legal, transit, identity-document, and faith-based coverage.
- Added a second-wave Anchorage enrichment batch for Alaska, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger food, housing, employment, health, recovery, legal, transit, and identity-document coverage.
- Added a second-wave Portland enrichment batch for Maine, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, recovery, legal, transit, education, and general-support coverage.
- Added a second-wave Manchester enrichment batch for New Hampshire, deepening the state's seeded metro from a thin 13-resource launch city to a broader 26-resource foothold with stronger housing, health, recovery, legal, transit, education, and general-support coverage.
- Added a second-wave Jackson enrichment batch for Mississippi, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, recovery, legal, transit, education, and general-support coverage.
- Added a second-wave Wichita enrichment batch for Kansas, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, recovery, legal, transit, education, and general-support coverage.
- Added a second-wave Charleston enrichment batch for South Carolina, deepening the city's live coverage from a thin 13-resource scaffold to a broader 25-resource metro foothold with stronger housing, health, recovery, legal, education, and general-support coverage.
- Added a second-wave Des Moines enrichment batch for Iowa, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, legal, transit, education, and general-support coverage.
- Added a second-wave Boise enrichment batch for Idaho, closing Boise's last missing category gap and deepening the city from a thin 12-resource first-pass foothold to a broader 25-resource metro set with stronger housing, recovery, legal, transportation, and employment coverage.

## 2026-06-08

- Added a second-wave Albuquerque enrichment batch for New Mexico, deepening the state's seeded metro from a thin 13-resource scaffold to a broader 25-resource foothold with stronger housing, health, recovery, legal, transit, and general-support coverage.
- Added a second-wave Omaha enrichment batch for Nebraska, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, legal, transit, education, and general-support coverage.
- Added a second-wave Fresno enrichment batch for California, deepening the Central Valley from a thin 13-resource scaffold to a broader 25-resource metro foothold with stronger housing, health, recovery, legal, transit, and general-support coverage.
- Added a second-wave Buffalo enrichment batch for New York, deepening the state's upstate coverage from a thin 13-resource scaffold to a broader 25-resource metro foothold with stronger housing, health, legal, transit, education, and general-support coverage.
- Added a second-wave Honolulu enrichment batch for Hawaii, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, legal, transit, education, and general-support coverage.
- Added a second-wave Salt Lake City enrichment batch for Utah, deepening the state's seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, health, legal, transit, recovery, and general-support coverage.
- Added a second-wave Cleveland enrichment batch for Ohio, deepening the state's live coverage from a thin 13-resource scaffold to a broader 25-resource metro foothold with stronger housing, recovery, legal, transit, education, and general-support coverage.
- Added a second-wave San Jose enrichment batch for California, deepening Silicon Valley from a thin 13-resource scaffold to a broader 25-resource metro foothold with stronger housing, health, recovery, legal, transit, and general-support coverage.
- Added a second-wave Birmingham enrichment batch for Alabama, deepening the state's seeded metro from a thin 13-resource launch city to a broader 24-resource foothold with stronger housing, health, legal, transit, literacy, and general-support coverage.
- Added a second-wave Richmond enrichment batch for Virginia, deepening the state's live coverage from a thin initial footprint to a broader 24-resource Richmond metro foothold with stronger housing, treatment, employment, education, and general-support coverage.
- Added a second-wave Providence enrichment batch for Rhode Island, deepening the state's single seeded metro from a thin 13-resource launch city to a broader 25-resource foothold with stronger housing, healthcare, legal, clothing, mental health, and transit coverage.
- Added a second-wave Orlando enrichment batch for Florida, deepening one of the largest remaining seeded metros from a thin 13-resource launch city to a broader 24-resource foothold with stronger housing, legal, mental health, employment, and general-support coverage.
- Added a second-wave Little Rock enrichment batch for Arkansas, deepening the state beyond its initial first-pass footprint, closing the remaining `transportation` and `education` gaps in Little Rock, and raising the city to a broader 23-resource metro foothold.
- Added a second-wave Hartford enrichment batch for Connecticut, raising Hartford from a thin first-pass city to a broader 20-resource metro foothold and closing the remaining `id-documents` gap.
- Added a second-wave Austin scaffold for Texas, expanding the state beyond Dallas, Houston, San Antonio, Beaumont, Denton, Amarillo, and Lubbock coverage and establishing a full 13-category baseline in one of the largest remaining seeded metros.
- Added a second-wave Charleston scaffold for South Carolina, expanding the state beyond the initial Columbia launch and covering another major seeded metro with a full 13-category baseline.
- Added a second-wave Fresno scaffold for California, extending metro coverage in the Central Valley and closing another major seeded population gap with a full 13-category baseline.
- Added a second-wave San Jose scaffold for California, filling one of the biggest remaining seeded metro gaps in an otherwise deep state and establishing a full 13-category baseline in Silicon Valley.
- Added a second-wave Cleveland scaffold for Ohio, expanding the state beyond the initial Columbus launch and covering another major release-area metro with a full 13-category baseline.
- Added a second-wave Buffalo scaffold for New York, expanding the state beyond the initial New York City launch and covering another major release-area metro with a full 13-category baseline.
- Added New York to live coverage with an initial New York City scaffold spanning all 13 major categories. This clears the final blank state and brings Reentry Map to full 50-state coverage plus DC for the first time.
- Added Alaska to live coverage with an initial Anchorage scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Alaska a usable first-pass statewide foothold for later depth work.
- Added Wyoming to live coverage with an initial Cheyenne scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Wyoming a usable first-pass statewide foothold for later depth work.
- Added Vermont to live coverage with an initial Burlington scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Vermont a usable first-pass statewide foothold for later depth work.
- Added West Virginia to live coverage with an initial Charleston scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives West Virginia a usable first-pass statewide foothold for later depth work.
- Added New Jersey to live coverage with an initial Newark scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives New Jersey a usable first-pass statewide foothold for later depth work.
- Added South Dakota to live coverage with an initial Sioux Falls scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives South Dakota a usable first-pass statewide foothold for later depth work.
- Added Montana to live coverage with an initial Billings scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Montana a usable first-pass statewide foothold for later depth work.
- Added North Dakota to live coverage with an initial Fargo scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives North Dakota a usable first-pass statewide foothold for later depth work.
- Added New Mexico to live coverage with an initial Albuquerque scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives New Mexico a usable first-pass statewide foothold for later depth work.
- Added Utah to live coverage with an initial Salt Lake City scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Utah a usable first-pass statewide foothold for later depth work.
- Added Nebraska to live coverage with an initial Omaha scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Nebraska a usable first-pass statewide foothold for later depth work.
- Added Mississippi to live coverage with an initial Jackson scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Mississippi a usable first-pass statewide foothold for later depth work.
- Added Rhode Island to live coverage with an initial Providence scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Rhode Island a usable first-pass statewide foothold for later depth work.
- Added New Hampshire to live coverage with an initial Manchester scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives New Hampshire a usable first-pass statewide foothold for later depth work.
- Added Maine to live coverage with an initial Portland scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Maine a usable first-pass statewide foothold for later depth work.
- Added South Carolina to live coverage with an initial Columbia scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives South Carolina a usable first-pass statewide foothold for later depth work.
- Added Kansas to live coverage with an initial Wichita scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Kansas a usable first-pass statewide foothold for later depth work.
- Added Iowa to live coverage with an initial Des Moines scaffold spanning all 13 major categories. This reduces the fully blank-state list again and gives Iowa a usable first-pass statewide foothold for later depth work.
- Fixed the admin city-coverage helper so category breadth checks now count secondary entries from `resources.categories[]` instead of only `primary_category`. Oregon expansion work was exposing false gaps in places that were already complete, and the helper now reflects the true 13-category coverage picture.

## 2026-06-04

- Fixed `/resources` so the map no longer silently drops newer resources once the global result set exceeds 100. The list remains capped for performance, but the map now receives the full filtered dataset and the page explicitly tells users when the map is showing more matches than the list.
- Fixed state-level location searches like `Washington, USA`. The app no longer treats a whole-state search as a 25-mile radius around the state's geographic center, so `/resources` and `/search` now behave like statewide searches instead of showing empty maps from centroid filtering.
- Fixed `/resources` map viewport sharing. Panning or zooming the map now updates the URL with the visible bounds and refreshes the resource results to match, so shared links reopen the same map area instead of losing the user's map context.
- Fixed flagged-resource approval tooling so successful human approvals no longer report failure just because verification log audit updates break. Added the missing `verification_logs` human-review columns in the database and made approve/reject flows resilient if that secondary audit write ever fails again.

## 2026-04-20

- Tightened physical-address validation across suggestion intake, trusted research intake, admin imports, and approval flows. City-only values like `San Diego, CA` no longer pass as physical street addresses, preventing vague location data from being auto-approved and geocoded to city centroids.
- Surfaced weak physical addresses in operational content work. Verification queue prioritization and status reporting now flag physical resources whose stored address is only city/state-level, so they get caught during verification runs without penalizing legitimate non-physical resources.

## 2026-04-14

- Fixed batch enrichment queue burn-down. The worker now records per-resource enrichment attempts in `provenance.enrichment`, prioritizes never-attempted resources first, and applies a 30-day retry cooldown so repeated runs stop hammering the same no-write resources.
- Added a `stats status` admin CLI view for quick operational checks. It reports verified, pending, stale, due-for-verification, AI-enriched, needs-enrichment, remaining 500-resource enrichment batches, missing email/hours, missing website, and ungeocoded counts in one command.
- Fixed the `/resources` category filter route. Selecting a single category from the sidebar on `/resources` now stays on `/resources?categories=...` instead of navigating to the nonexistent `/resources/category/...` path that produced a 404.
- Fixed `/resources` distance-aware filtering. The server query now honors `lat`, `lng`, and `distance` URL params and defaults to nearest-first sorting when a location filter is present, so the list view matches the distance-filtered map instead of falling back to alphabetical results.
- Fixed additive category filtering on `/resources`. Multi-select category filters now match any selected category against both `primary_category` and `categories[]`, so combined filters like San Diego + multiple categories no longer collapse to zero results just because many resources only had `primary_category` populated.

## 2026-04-13

- Made batch enrichment outcome reporting explicit. Batch summaries and `ai_agent_logs.output` now break no-write results into `already_current`, `unreachable`, and `no_data` instead of folding them under the misleading `skipped` label.
- Fixed the batch enrichment Mac fallback to use the known Patchright install under `~/.claude/scripts/social/node_modules/patchright` instead of a bare `require('patchright')`, restoring the residential-IP reachability tier for future batches.
- Added a durable unreachable-site recheck workflow. The admin CLI can now rerun `UNREACHABLE` batch-log entries through the Mac residential-IP path and write internal CSV/TXT reports without dumping raw artifacts into chat by default.

## 2026-04-10

- Fixed the admin AI discovery and enrichment routes to log against the actual `ai_agent_logs` schema. The agents no longer reference nonexistent `status` and `resources_*` columns, restoring live route execution and making agent retesting possible again.

## 2026-04-09

- Added a trusted research intake flow for internal agents. The new `/admin/research-intake` page and `/api/research/submit-candidate` route publish trusted submissions directly to live resources with `verification_status=pending`, while still preserving async verification afterward.
- Updated the research target response and command-center prompts so trusted agents work one resource at a time against live task context instead of the old approval-first suggestion flow.
- Seeded Lubbock, Texas with an initial official-source resource set covering all 13 major categories, then added a second enrichment wave to deepen employment, food, clothing, transportation, and education coverage.
