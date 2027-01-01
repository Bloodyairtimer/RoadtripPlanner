# Roam — Roadtrip Planner

A self-hosted roadtrip planner built with **ASP.NET Core / .NET 10**, a responsive JavaScript interface and Leaflet maps. Sign in with your local account, plan several trips, change the route freely, and discover campings or camper/caravan sites near each stop. Standard car routes and campsite discovery work without an API key. Optional TomTom camper routing requires your own TomTom API key.

## Run with Docker

Install Docker Engine with Compose (or Docker Desktop), then:

```bash
git clone https://github.com/Bloodyairtimer/RoadtripPlanner.git
cd RoadtripPlanner
cp .env.example .env
# Edit .env: set ROAM_USERNAME and your own ROAM_PASSWORD (12–128 characters).
docker compose up --build -d
```

For an existing installation, add ROAM_USERNAME and ROAM_PASSWORD to your existing .env file before updating; do not overwrite your TomTom key or port settings. There is no built-in/default password.

If using a source ZIP, extract it, configure .env as above, and run `docker compose up --build -d` from the folder containing `compose.yaml`.

Open **http://localhost:8088**. Trips persist in the `trips` Docker volume across container restarts, rebuilds and `docker compose down`. `docker compose down -v` deletes the volume and your trips.

The Docker host port defaults to **8088**; the container listens on **8080**. To choose another host port, set `ROADTRIP_PORT` in your environment or create a `.env` file beside `compose.yaml` containing, for example, `ROADTRIP_PORT=8090`. Apply changes with `docker compose up -d`.

Alternatively, export Auth__Username and Auth__Password in your shell and build/run the image directly (Compose maps ROAM_* variables for you; a direct Docker run needs Auth__*):

```bash
docker build -t roadtrip-planner .
docker run -d --name roadtrip-planner -p 127.0.0.1:8088:8080 -v roadtrip-data:/data -e Auth__Username -e Auth__Password roadtrip-planner
```

The runtime uses the non-root `app` user. For bind mounts instead of named volumes, ensure the directory is writable by the image's app user (UID 1654). Run **one instance per data directory**.

## Planning a trip

- Create as many trips as you need; optionally set start and end dates. The overview shows your chosen travel window; with only a start date, it estimates the finish from planned nights.
- Set **Start from** and **Finish at** above the itinerary. **Return to start** makes a round trip; you can clear or change the endpoints independently of your highlights. Existing trips without endpoints keep working.
- Search a place by name, then add the correct result as a highlight. You can also enter coordinates manually.
- Set nights per stop (zero means a day visit). Arrival dates shift automatically as you reorder or change nights.
- Drag the handle to reorder highlights, or use the up/down buttons. Start and finish stay in place. Add stop notes and a trip notebook.
- Choose **Find campsites** on a stop to search within 10–50 km. Filter campings or camper/caravan sites; optionally include other overnight spots. Filter by OpenStreetMap or Park4Night, review source links/ratings, and save a campsite against that stop.
- Click a leg’s distance or its route line to highlight that leg while keeping the complete route in view. All other legs remain fully visible; the map shows its endpoints, kilometres and driving time. Clear the highlight or choose Fit all stops to restore the full route.
- Routing permits turns at stops (`continue_straight=false`), including before the return leg. OSRM optimises driving time, not minimum kilometres; a longer motorway route may be preferred.
- The map draws the final leg to your finish in coral dashes, so it remains visible over an outward route on the same road. Round trips show a shared S/F marker and include the return distance in the total.
- Road routes update automatically after changing endpoints or stops. Each leg shows its driving distance in kilometres and estimated driving time; the overview shows the total. Use **Update route** to retry or refresh. These are driving estimates between your pinned places, not campsite entrances; always verify camper dimensions, road restrictions, ferries and traffic yourself.
- Choose **Add a stop** on any leg. Enter kilometres or a percentage measured from the start of that leg (for example, 250 km or 70%). The preview shows distance travelled and remaining distance. Choose **Add stop here**, or **Add stop & find campsites** to search immediately around that road point. A halfway shortcut, place search and map selection are also available. Positioning follows cumulative road geometry and is approximate; it does not draw a straight line between destinations. Values must be strictly between the two endpoints. New travel stops start at zero nights; choose a camping or change nights to make an overnight stay. You can start with major highlights and split long drives later.
- Use **Save changes** (or Ctrl/Cmd+S). The app warns before leaving unsaved work; a version check prevents silently overwriting another tab's edits. On a conflict, export your edits if needed, then reload to get the latest version.
- Trip settings let you rename, change start/end dates, duplicate, export or delete a trip. Importing an export creates a separate trip.

## Printing a trip poster

Choose **Reisposter** above the map for a separate, printable holiday poster. It includes your trip name, editable subtitle, travel dates, planned nights, location call-outs with numbered leaders, the full route and the driving distance of every leg, including the final return. Choose A4 or A3, landscape or portrait, then **Afdrukken / PDF**. In the browser print dialog choose the matching paper size, disable browser headers/footers and optionally save as PDF. The poster uses vector text and route lines for sharp printing; the optional map background uses normal OpenStreetMap raster tiles at the preview's zoom level. The printed footer credits OpenStreetMap with its full copyright URL.

Only planned, located stops and start/finish locations appear. Tentative ideas and private trip notes/booking references are excluded. The poster uses a snapshot of the current plan, including unsaved edits, and its matching calculated route; it does not save or change the trip. Title/subtitle changes affect only the poster. A shared start/finish gets one home call-out, without dropping the return leg. Nearby marker labels spread apart with small connectors; long names wrap, and long itineraries receive additional sheets instead of overlapping or omitted names. Every sheet retains the route overview.

Use **Afstanden bijwerken** if a route is missing. Without a calculated route the poster explicitly shows connecting lines and `afstand volgt`, never invented straight-line driving kilometres. Ferry legs are dashed indicative crossings with their duration when known; no sailing kilometres are invented. The road total excludes ferries, while scheduled nights aboard count in the night total. If the background cannot load, the preview clearly falls back to the vector route and locations. **Kaartachtergrond** can also be disabled deliberately. Printing waits for preview images and any active routing calculation to finish. Closing the preview restores the interactive planner.

Tiles are requested only for the visible poster viewport, using ordinary browser caching and referrers; there is no tile archive, bulk download or high-resolution prefetch. Large itineraries reuse the same viewport across sheets. No additional key, service or package is needed.

## Deleting a trip

Use the trash icon next to a trip in the sidebar, on desktop or mobile. The confirmation names the trip and explains that its places will also be removed. Cancelling leaves it intact. Deleting a different trip keeps your open trip and unsaved edits; deleting the active trip opens another saved trip, or the welcome screen if none remain. Deletion also remains available through **Trip settings → Delete trip**. The existing authenticated, CSRF-protected, version-checked endpoint prevents deleting a newer version from a stale tab. A failed deletion leaves the trip and unsaved edits available.

## Finding a camping by name

In **Find campsites**, typing in **Camping name** filters the current results. Press **Search by name** to run a provider lookup within the selected radius, independently of the initial nearby list. **Show nearby** clears the name and restores the area search. Name matching ignores accents (`Wörthersee` / `Worthersee`) and includes known alternative/former names. Parking and nature spots keep their separate filters; hotels and out-of-radius results are not promoted to campings.

Name searches use the shared, cached/rate-limited OpenStreetMap geocoder plus matching results from Park4Night's nearby guest response. There is no global Park4Night name-search API or guarantee of complete coverage. If a listing is missing, try its town or former name. The general **Add highlight** place search also recognises configured known rebrands.

The `CampsiteNames` configuration contains verified name corrections keyed by an existing OSM ID; it does not invent POIs or coordinates. The initial entry links **Falkensteiner Camping Wörthersee** to OSM `way/43578192`, still returned as **Campingplatz Klagenfurt am Wörthersee**. Its old-name lookup and current website were checked on 23 December 2026 against the [operator](https://www.falkensteinercamping.com/woerthersee) and [Stadtwerke Klagenfurt's announcement](https://www.stw.at/news-presse/falkensteiner-camping-woerthersee-startet-am-1-juni-2026-in-die-erste-saison/). Current/former names stay visible and persist with a saved campsite; coordinates and source links remain provider data. Other rebrands need verified alias data or an upstream listing update.

## Import concepts into the current trip

Choose **Concepten importeren** in the itinerary to paste JSON or open a `.json` / `.txt` file. **Formaat voor AI** contains a copyable prompt. Preferred format:

```json
{
  "concepts": [
    {
      "name": "Camping name, town, country",
      "website": "https://example.com",
      "notes": "Why we want to visit"
    }
  ]
}
```

Only `name` is required. Optional `latitude` and `longitude` must be supplied together as decimal numbers. Ask AI to omit unknown coordinates and websites instead of inventing them. A JSON array, fenced JSON, or one place name per line is also accepted. Maximum 50 concepts per batch, 100 places per trip, and 200 kB per file.

Click **Importeer als voorlopig** to add the entire list to the current trip, with zero nights and fresh IDs. There is no preview or checkbox selection. Coordinates are used immediately; missing locations are looked up automatically, sequentially with spacing for the discovery rate limit. A single result is used; ambiguous names, empty results and unavailable searches remain tentative ideas with **Locatie nog bepalen**, stored without coordinates. **Toevoegen zonder verder zoeken** stops lookup and adds every idea, including the remaining unresolved ones. Closing the dialog while searching cancels the import. Resolve an idea later through **Locatie bepalen** or the location editor; it stays tentative until explicitly included in the route. Unlocated ideas do not produce map markers or route points. Matching names and coordinates already in the trip or batch are skipped; repeated unlocated names are also skipped. Existing stops, notes and route stay in place. If saving fails, additions remain in the tab as unsaved changes for retry. The sidebar's **Import a trip** remains the separate whole-trip importer.

Every stop and start/finish location can have an optional HTTP(S) website. Use **+ Website** / **Website wijzigen** on a stop, or open the endpoint editor. **Website opslaan** changes just the link, retaining the location and selected campsite. Links survive save, duplicate and JSON import/export. Older trips need no migration. Geocoding can suggest a listed website; an explicitly imported website takes precedence.

## Tentative places and expanded map

Use **Make tentative** on a stop to keep it as an idea without including it in the route. The card stays in place and the map shows a distinct dashed amber **?** marker without a persistent name label. Tentative names and status appear in a popup only when you click a marker, keeping larger idea lists readable. Click a stop marker to see its route status and choose **Opnemen in route** or **Voorlopig maken** directly on the map, including in fullscreen. Tentative stops are excluded from route requests, kilometres, driving time, planned nights and arrival-date planning. Your notes, stored nights and selected campsite remain available; **Include in route** restores the stop at its original position. Save changes to persist the status. Duplicate and JSON import/export retain it; older trips include all stops by default. Start and finish remain active.

Ferry bookings and route choices between original neighbours are retained as dormant details while an endpoint is tentative. They are not sent to the route provider or counted in the itinerary until active again. Active connections may span tentative suggestions. Activating a suggestion that splits such a connection resets the affected crossing/route choice with the usual notification.

**Expand map** opens a full-viewport map, using native browser fullscreen where available and a viewport overlay otherwise. Close with **Close map** or Escape. Stop/campsite dialogs and route highlighting remain usable, tentative markers stay visible, and **Fit all stops** includes tentative suggestions. The view resizes correctly on mobile and returns focus to the expand button when closed.

## Route choices and travel requirements

Click **Routes ▾** between two driving stops, or select a map leg and choose **Route options**. Compare up to three provider-returned alternatives by distance, driving time and available country/charge evidence, then choose **Use this route**. Only this driving leg changes; stop order, the return leg and booked ferry crossings remain intact. Use **Reset this leg** to return to the default route, and **Save changes** to retain your choice.

TomTom camper routing additionally supports fastest/shortest preference and avoiding toll roads, motorways or unplanned ferries. Your camper dimensions and speed ceiling are retained. Avoidance is a provider preference, not an exemption from charges or a guarantee; check the resulting road flags. Shortest routing can time out on long routes. Standard OSRM car routing supports its available alternatives but does not support these filters; Roam rejects unsupported filters rather than ignoring them. Providers can return fewer than three routes, including only one.

Choices are stored against the two consecutive place IDs and direction, alongside preferences and provider alternative index. Inserting a place, reversing the connection, changing a place's coordinates or converting it to a ferry resets affected driving choices. Switching between camper and standard routing resets saved driving choices. Copy/import/export retain choices. Alternatives can change after provider recalculation/cache expiry; an unavailable chosen index returns an explicit error and requires another choice. This does not pin an immutable road geometry.

**Tolls, vignettes & access rules** below the map shows country, toll, vignette and low-emission-zone evidence from TomTom's chosen-route sections. Missing evidence is explicitly unknown and is never a claim that no vignette or charge applies. OSRM does not supply this metadata; you can open a country guide manually, clearly labelled as a manual check. The current guide covers Austria, Switzerland, Italy, Germany, France and Slovenia, with official sources and a **12 December 2026** review date. Countries without a guide are flagged rather than omitted. Ferry-only itineraries do not establish which countries' chargeable roads you drive on.

The guide distinguishes motorway vignettes from special section tolls (including the Brenner A13), reminds you about applicable purchase/validity conditions and return travel, and links to official rules/shops. It targets private motorhomes up to 3,500 kg; actual permitted/technical mass and registration category must be checked on the vehicle papers. It does not calculate toll costs, determine an Italian class from overall camper height, check purchased vignettes, establish emissions eligibility or guarantee city access. Country and zone data is not a comprehensive or live legal determination; verify the official information for the roads, vehicle and travel dates.

Comparison is on demand, with up to two alternatives in one TomTom request. Existing six-hour cache, concurrency deduplication and persistent monthly request guard apply. A selected leg splits a driving section where necessary, which can require additional uncached requests. No live TomTom request was tested without a user key; documented-response fixtures cover the parameters, alternatives, metadata and persistence.

## Ferry crossings

Add the departure and arrival ports as consecutive places (use zero nights if you do not stay on land). Click **Driving ▾** between them, choose **Ferry with camper**, then **Apply**. The app keeps the normal driving routes before and after the crossing, including your return journey.

Departure and arrival are optional: leave both empty while exploring, or enter both once planned. Times use the device timezone shown in the editor; convert port times if they use another timezone. **Check-in & booking** optionally stores your booking reference and check-in margin (60 minutes by default; confirm with your operator). Save changes to retain the crossing. There is no live timetable, availability or booking integration.

The map shows an indicative dotted blue connection, not an exact sailing route. Highlighting it keeps the other route legs visible. Ferry distance is excluded from driving kilometres; driving, sailing and check-in times are shown separately. Combined travel time is a sum of these durations, not elapsed holiday time or a guarantee of making your sailing. Unknown ferry times are explicitly marked incomplete. Scheduled nights on board count towards the overview and advance subsequent stop dates without requiring a campsite. These dates and check-in warnings are tentative: driving times and planned nights are used as a lower-bound estimate; breaks, traffic and departure time preferences are not modelled.

A crossing belongs to its two consecutive port IDs and direction. Inserting a place between them, reversing their order, removing a port or changing its location removes the affected crossing with a notification; re-add it between the intended ports. Booking references and schedules are retained by trip duplication and JSON import/export. Ferry-only itineraries do not contact a road provider or require a TomTom key. Mixed itineraries request each contiguous driving section separately, so a change can consume more than one TomTom attempt; the existing cache and monthly cap still apply.

## TomTom camper routing

New trips default to a private camper profile: **7.48 m long, 2.30 m wide, 2.98 m high, 3,500 kg and a 120 km/h personal speed ceiling**. These are editable under **Trip settings → Route settings** and saved per trip, including duplicate/import/export. Existing trips remain standard car trips until camper routing is enabled explicitly.

1. Create a TomTom developer account and a key with Routing API access. Check the current [TomTom pricing and account limits](https://docs.tomtom.com/pricing).
2. Add these settings to a local `.env` file beside `compose.yaml` (or copy `.env.example` if you do not already have one):

```dotenv
TOMTOM_API_KEY=your-own-key
TOMTOM_MONTHLY_REQUEST_LIMIT=1000
```

3. Apply with `docker compose up --build -d`. Open Trip settings to check key availability and local request usage. The key is never returned to the browser or stored in trip JSON. `.env` is git-ignored; keep it private. For direct .NET/image runs use `TomTom__ApiKey` and `TomTom__MonthlyRequestLimit` environment variables instead. Compose supplies these automatically from `.env`.

The dedicated TomTom client sends dimensions, maximum weight, `vehicleMaxSpeed`, `travelMode=car` and `vehicleCommercial=false` for this **private motorhome up to 3,500 kg** profile. This avoids blindly applying a heavy/commercial truck profile. Heavier motorhomes are rejected rather than silently using this profile. Width defaults to the 2,299 mm published in [Adria's 2019 brochure](https://lp.adria.co.uk/pdf/motorhome_brochure_pricelist.pdf), rounded to 2.30 m; confirm mirror width and actual fitted roof equipment yourself.

TomTom's fastest route uses the speed ceiling during route calculation and returns its own driving times. The ceiling does not override lower road/vehicle limits or make slow roads travel at their posted maximum. There is no blanket percentage added to car duration. Routes use `traffic=false`: historic road-speed assumptions remain, live traffic is excluded, and no future departure time is claimed for a multi-day trip. Breaks are excluded. Restriction coverage depends on the provider's map data; the app is a planning aid, not a guarantee of camper access.

Requests preserve all stops in order, include the final return leg, and avoid unpaved roads where possible. Every returned leg carries its own geometry, time, kilometres and road midpoint. Changing dimensions or speed invalidates the route. Camper routes never silently fall back to OSRM if the key is missing, a provider fails or quota runs out. Uncheck camper routing explicitly to use a standard OSRM car route; its label states that camper restrictions are not applied.

**Local request limit:** default 1,000 outgoing attempts per UTC calendar month, configurable from 0 to 20,000 (0 disables outgoing requests). Attempts, including failures/timeouts, are reserved before sending and persisted atomically under `/data/routing-usage/tomtom.json`. Restarting/rebuilding retains the count; a new UTC month resets it. A corrupt ledger fails closed. Do not delete the usage file to bypass the cap. This is a local guard for this single running app/data volume, not an account-wide billing guarantee: other apps using your key and TomTom's actual plan/charging rules are outside its scope.

Identical routes/profiles are cached in memory for six hours; concurrent identical requests share one outbound attempt. Cache hits consume no new request and still work after the local limit is reached. Profile changes create a distinct cache entry. Failed responses are not cached, there are no automatic retries or redirects, and HTTP request logging is disabled for the TomTom client to avoid logging the API key in its URL.

TomTom tests use documented-response fixtures: parameters, return geometry, profile changes, concurrent caching, quota persistence/month rollover, sanitised failures, cancellation, missing configuration and backward compatibility. No live TomTom request was verified without a user-supplied key.

## Updating the web interface

After rebuilding/updating the container, reload the page. Roam serves its HTML, application scripts, imported planner module and styles with a shared content version. Changed files get new asset URLs and first-party assets must revalidate, preventing a new map button from being paired with old cached JavaScript. Login pages use the same mechanism. An already-open tab still needs a reload after an update.

## Local development

Install the .NET 10 SDK. No Node build step or database is needed.

```bash
dotnet restore RoadtripPlanner.slnx
# Configure Auth__Username and Auth__Password in your environment first.
dotnet run --project src/RoadtripPlanner --urls http://localhost:8080
```

Data defaults to `src/RoadtripPlanner/data` when using `dotnet run` with that project. Set `Data__Directory` for another location.

```bash
dotnet build RoadtripPlanner.slnx -c Release
dotnet test RoadtripPlanner.slnx -c Release
```

The 99 backend tests cover authentication/authorization, CSRF, invalid credentials, login throttling, server-side logout revocation, absolute session expiry, secure cookies, configuration validation, trip CRUD, multiple trips, endpoint persistence, persisted stop order/nights/campsites across application restarts, concurrent edit conflicts, optional date persistence and date range validation, cross-origin writes, geocoding, campsite provider failover/cache, Park4Night parsing/category filtering/radius handling, conservative duplicate merging, metadata persistence, per-leg routing, road midpoints, ferry validation, split driving sections, and ferry persistence. Thirty-two Node tests cover endpoint order, intermediate stop insertion, route invalidation, duration formatting and road positions by kilometres/percentage (including bends, invalid ranges and date-line crossing), ferry date planning and check-in warnings. Twenty Playwright browser flows cover login/logout, anonymous access, expired-session edits, planning, campsite selection, persistence, responsive layout, search errors, source filters, saved Park4Night selections, custom-distance stop insertion and campsite searches around the chosen route point, and scheduled/unscheduled ferries with mobile editing. Provider tests use fixtures; they do not depend on live public services. GitHub Actions builds and tests every push/PR, runs the browser flows, builds the Docker image, and smoke-tests HTTP access and persistence through a container restart.

```bash
node --test tests/frontend/*.test.mjs
npm ci --prefix tests/browser
tests/browser/node_modules/.bin/playwright install chromium
npm test --prefix tests/browser
```

## Storage and backups

Trip files are JSON, one file per trip, written to temporary files and atomically replaced after flushing to disk. There is no external database. Stop the container before taking a consistent full backup. For example, from this repository:

```bash
docker compose stop
docker compose cp roadtrip-planner:/data ./trip-backup
docker compose start
```

Individual trips can also be exported as JSON in the interface. To restore a full backup, stop the service, copy the files into `/data`, ensure ownership is correct, and start it again. Keep the data directory private: it contains your travel plans and notes.

## Maps and external services

Planning and saved trip editing use local data. Search, campsite discovery, route calculation and map tiles require internet access:

| Feature | Default provider |
| --- | --- |
| Place search | [Nominatim](https://nominatim.openstreetmap.org/) |
| Campsites | OpenStreetMap via [Overpass API](https://overpass-api.de/) / [Private.coffee](https://overpass.private.coffee/) / bounded Nominatim fallback, combined with Park4Night guest nearby search |
| Driving route | [OSRM public demo server](https://router.project-osrm.org/) |
| Map tiles | [OpenStreetMap](https://www.openstreetmap.org/) |
| Map library | Leaflet 1.9.4 bundled locally (license included); system fonts |

Searches send the entered place name to Nominatim, coordinates/radius to Overpass, the search centre to Park4Night, and route coordinates to OSRM. These are third-party services with availability and usage limits. There is no autocomplete: geocoding is submitted explicitly, cached for 24 hours, and serialized with a gap over one second between outbound requests. Campsites/routes are cached in memory for six hours. Restarting clears these caches. Empty Overpass responses are cached for five minutes; the bounded geocoder fallback is cached for 15 minutes. The latter returns a selection of campings rather than every site in the area and shares the geocoder’s one-request-per-second gate. Incomplete or failed provider responses are never presented as a successful empty search. Discovery endpoints are additionally limited to 20 requests/minute per application instance; automatic routing has a separate 60 requests/minute limit. This setup targets a small personal installation, not public hosting or bulk searches.

Campsite listings are not a booking engine: coverage and facilities vary, and no live opening/availability/price check is performed. Sites explicitly tagged inaccessible, disused or abandoned are excluded. Private-access sites are shown with a warning to verify that visitors are accepted. The camping dialog also offers direct map-search links if the community services are unavailable. Distances shown are straight-line distances from the stop. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under ODbL. Review the [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) and [tile policy](https://operations.osmfoundation.org/policies/tiles/) when changing deployment scale.

Providers are configurable without rebuilding, for example in Compose `environment`:

```yaml
Maps__NominatimUrl: https://your-geocoder.example/
Maps__OverpassUrl: https://your-overpass.example/api/interpreter
Maps__OverpassFallbackUrls__0: https://your-backup.example/api/interpreter
Maps__EnableGeocodingCampsiteFallback: "true"
Maps__RoutingUrl: https://your-osrm.example/
Maps__UserAgent: RoadtripPlanner/1.0 (+https://your-contact-page.example)
```

URLs must expose the same Nominatim, Overpass or OSRM-compatible API respectively. The tile URL is in `wwwroot/app.js`. The interface and Leaflet assets are served locally, so saved trip editing works without an internet connection while the server is running.

## Access

Compose binds to `127.0.0.1` by default. Roam requires one configured local account; all trips are shared behind that account. There is no registration, default password, email recovery or per-user trip separation. Existing trip files remain unchanged. Set these values in your private `.env`:

```dotenv
ROAM_USERNAME=admin
ROAM_PASSWORD='replace-this-with-your-own-long-password'
ROAM_SECURE_COOKIES=false
```

Choose a unique 12–128-character password. The username is case-sensitive; passwords are not trimmed. The application refuses startup without valid credentials. `.env` is ignored by git and Docker builds. The password stays in your local environment configuration; the server hashes it with ASP.NET Core Identity's salted PBKDF2 hasher for verification and never returns it to the browser or writes it to trip JSON. Keep the environment file private.

Sessions use an HttpOnly, SameSite=Strict cookie carrying an encrypted reference to a server-side ticket. They expire absolutely after eight hours (no sliding extension), are revoked on logout, and are invalid after an application/container restart. Sessions are not stored in localStorage. Data Protection keys and tickets are ephemeral; no extra persistent authentication database is needed. Changing/resetting credentials means editing `.env` and recreating the container with `docker compose up -d`; trips remain in the data volume. Sign out asks about unsaved edits. If a session expires during editing, an in-page sign-in link lets you sign in in a new tab and retry saving the original edits.

Direct access to `/` or `/index.html` redirects unauthenticated visitors to `/login.html`. All trip, search and routing APIs require a session; anonymous calls return 401 before reaching a provider or the trip store. Login assets and `/health` remain public. Auth/session responses and planner HTML are marked `Cache-Control: no-store`. State-changing API calls, including login/logout, require an ASP.NET antiforgery token in `X-CSRF-TOKEN`; cross-origin writes are also rejected. Scripts must keep a cookie jar, fetch `/api/auth/session` for a token, sign in with JSON at `/api/auth/login`, then fetch a fresh session/token before writing. Login is limited to ten attempts per minute across this single-account installation, with generic failure messages.

For trusted LAN access, change the port binding to `${ROADTRIP_PORT:-8088}:8080`, restrict it with your firewall, and use `http://YOUR-SERVER-IP:8088`. HTTP does not encrypt credentials or trip data: use HTTPS when accessed beyond a trusted local connection. Cookies become Secure automatically on direct HTTPS requests. For an HTTPS reverse proxy, set `ROAM_SECURE_COOKIES=true` and `ROAM_TRUSTED_PROXY` to the proxy's actual IP address, preserve the original Host header and forward the scheme with `X-Forwarded-Proto`. Only explicitly trusted proxies (plus framework loopback defaults) can supply forwarded information; untrusted headers do not change the scheme/IP. Direct .NET/image deployments use `Auth__Username`, `Auth__Password`, `Auth__SecureCookies` and `Auth__TrustedProxy` instead of Compose's ROAM_* names.

The travel emblem in `wwwroot/assets/roam-adventure.png` was generated for this project: campervan, surfboards, palm, sea, mountains and sun on a transparent background.

## Park4Night integration

The application calls the guest nearby endpoint documented by [gtoselli/park4night-api](https://github.com/gtoselli/park4night-api) directly from .NET. There is no Python service or account/token configuration. OpenStreetMap and Park4Night are queried together, so one provider failing does not hide the other's results. A warning identifies an unavailable source. `GET /api/campsites/search` returns `{ campsites, warnings }`; the original `/api/campsites` endpoint still returns a combined array for compatibility.

This is an **unofficial, unsupported endpoint**, not an official developer API. Its response carries a notice that the data is not public and asks consumers to stop parsing; it can change or become unavailable. The adapter makes one nearby request per centre, uses the application's own User-Agent, and does not use account impersonation, pagination or grid scraping. Use is subject to the provider's terms/access policy. No review text, photographs or user profile information is imported.

Park4Night results are cached in memory for 15 minutes (five minutes for a valid empty response), with a minimum one-second request gap. Changing only the radius reuses the same centre cache. Coordinates and exact straight-line distances are validated locally. The provider selects its own nearest-result limit (the live guest response currently returns 100 places), so a larger radius does not guarantee every place in that area is returned.

- Campings (`C`), free/paid/private motorhome areas (`ACC_G`, `ACC_P`, `ACC_PR`), motorhome parking without services (`PSS`) and farm stays (`F`) appear under campings/camper sites with specific labels.
- Day/night parking (`P`) and nature spots (`PN`) appear under **Other overnight spots** / **All overnight types**. Their category is not a guarantee of current permission to stay; inspect the source listing.
- Day-only parking, picnic areas, service-only points, rest areas and unknown categories are excluded.
- Nearby same-type listings with matching normalized names are merged conservatively, keeping both source links and combining known facilities. Distinct neighbouring businesses remain separate; some uncertain duplicates can remain.
- Ratings and review counts are shown when supplied by Park4Night. Follow the Park4Night link for current details, restrictions, reviews and availability. Selecting a place retains its source and rating in the saved trip.

Disable or change the provider with Compose environment settings:

```yaml
Park4Night__Enabled: "false"
Park4Night__SearchUrl: https://guest.park4night.com/services/V4.1/lieuxGetFilter.php
```

Set `Park4Night__Enabled` to `true` (the default) to include it. The configured endpoint must expose the same response contract; no authentication workaround is attempted if access is denied.
