# Weather Maps for WebOS

This is the independent Isobar application. The desktop imports the named export `mount` from `app.mjs`, calls it with the window host, appends the returned `element`, and calls `dispose()` on close. The function returns synchronously. It also accepts a DOM container for a standalone harness, in which case it appends the element itself. The element’s `data-state` changes from `loading` to `ready` or `error`. Closing during startup is supported.

No build or external JS CDN is required. Serve `app.mjs`, `js/`, `css/`, `vendor/` and `favicon.svg` together with their names and relative paths intact. Ship LICENSE and the component notices in vendor. To run standalone, serve this directory with `python3 -m http.server 8000` and open the root URL. The desktop and standalone launchers use the same renderer.

## Data and storage

When you pick a point or visit a saved place, the forecast strip shows the first available hourly forecast. Its date, time and time zone belong to that place. A future period may start on the next local day. The Weather app can show a separate observed temperature. The source line in Maps gives the issue or retrieval time.

Map clicks fetch the WebOS service at `/services/weather/weather?lat=…&lon=…`; place-name searches use `/services/weather/places?q=…`. The standalone server needs those routes served at its origin for shared point forecasts and place-name searches. Without them, the map, coordinate search and model fields operate independently; the forecast strip offers a retry. NWS supplies covered US points and MET Norway supplies points outside coverage. The strip identifies the provider and forecast issue or retrieval time, flags stale responses and suppresses expired or unverified point warnings. It only plots the provider’s actual forecast periods.

GRIB2 indexes, the selected field’s HTTP 206 range, and imagery tiles travel directly between public infrastructure and the browser. Each window owns its GRIB worker and bounded decoded field cache. Selecting a detailed weather, land, air or ocean reading samples the available forecast grids. The model comparison samples surface temperature separately from NOAA GFS, ECMWF IFS and AIFS. A source with no matching field displays “Unavailable.”

The map uses NOAA MRMS, nowCOAST, GFS, GEFS and CFS, NASA GIBS and EONET, NOAA/NWS map services, GDACS and Iowa Environmental Mesonet. OpenFreeMap supplies the basemap; OpenMapTiles and OpenStreetMap receive attribution in the map and About dialog. OpenFreeMap permits commercial use. ECMWF open data and MET Norway require CC BY attribution. The deployed map does not contact RainViewer or Open-Meteo. The upstream comparison tool referencing Open-Meteo is an optional developer utility. See [OpenFreeMap](https://openfreemap.org/), [ECMWF open data](https://www.ecmwf.int/en/forecasts/datasets/open-data), [MET Norway terms](https://api.met.no/doc/TermsOfService), [RainViewer terms](https://www.rainviewer.com/api.html), and [Open-Meteo terms](https://open-meteo.com/en/terms).

Each window has an independent ShadowRoot, map, selection, timeline, polling, observers and GRIB worker. A window requests browser geolocation only after the user activates the location control. Each window keeps its own recent selections. Guest bookmarks disappear when the window closes. Standalone bookmarks use a separate browser key.

## Saved places in WebOS

The signed-in viewer ships the shared `weather-locations.mjs` adapter beside its entry module. Weather Maps and Weather share the account file `Weather Places.json`. Opening the map reads this file and centers on Home when set. Searches and visits leave the file unchanged.

- Choose **Save** beside a search result or **Save place** on a forecast. To add an older browser-only bookmark, open **Saved places** and choose **Save to account**. Browser bookmarks are retained locally. The account supports up to 100 places.
- In **Saved places**, filter by name or region, then choose **Visit** to open the forecast. **Set as Home** chooses the starting point for future launches. **Home** returns there from the map. Clear or change Home before hiding that place.
- **Hide** removes a shortcut from suggestions. **Show** brings it back. **Remove** asks for confirmation before removing the account entry in both apps.
- If another window changes the file or a save cannot be confirmed, choose **Reload places**. Review the current list before repeating your change. The app never retries a write automatically.

When the host provides an authorized command scope, `list-weather-places` takes an empty object and returns the visible place names and the Home name, or null when unset. Repeated names include a region or number. The command omits hidden entries, IDs, account details and separate latitude or longitude fields. A saved name can itself contain coordinates. Inspection leaves the editor’s file version unchanged.

## Hosting and tests

The shell CSP needs same-origin ES modules and fonts, inline styles and same-origin or blob workers. The standalone policy in index.html lists the precise upstream connect and image origins. The Leaflet image requests explicitly opt into CORS. A browser without WebGL cannot draw the vector basemap or 3D globe. Data and imagery coverage vary by place, time and product. MRMS radar is regional, while satellite imagery provides wider coverage.

Run `node --test test/*.test.js` for the local decoder, map behavior, mount lifecycle and shared-weather adapter tests. Verify interactive rendering in the target desktop and CSP after updating the vendored renderer.

For a browser regression check, use a disposable local account fixture and synthetic weather data.

1. Start with a browser bookmark and an empty account. Opening the map should send no writes. Copy the bookmark to the account, set Home and reopen. Verify the map starts there.
2. Save two places named Rome, one in Italy and one in Georgia, US. Check the accessible names of both Visit buttons and compare them with `list-weather-places`. Filter by region, visit the result and verify Home stays put.
3. Hide one Rome and confirm it leaves suggestions and the command result. Cancel a removal and verify the saved list stays intact.
4. Update the fixture in another window. Try a stale edit, reload and verify that both the other edit and any hidden places survive. Only a fresh action should issue another write.
5. Check small touch screens as well as desktop. In the flat view, zoom and immediately close the window. Wait half a second and check for delayed Leaflet errors. Repeat as a guest and in standalone mode.
