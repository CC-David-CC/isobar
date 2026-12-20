# Weather Maps in WebOS

**20 December 2026** · [Isobar source 2a2d1987](https://github.com/CC-David-CC/isobar/tree/2a2d1987acd39554c07c8472c57a5e23fefe0770) · [Viewer assembly](https://github.com/CC-David-CC/WebOS/blob/12f69a08059add02c2d55c896c86af15d8858b2f/scripts/build_viewer.mjs)

## Compare forecasts for a place

1. Open **Weather & Maps → Weather Maps**. Search for a city and region, enter coordinates or tap a point on the map. On the flat map, use the arrow keys to move and **Enter** to get a forecast at the center.
2. Check the place, local time and source under **Forecast**. The first hourly forecast can differ from the current observation in Weather. Use **Compare models** to compare available model readings for the point. A missing field can show **Unavailable**.
3. Open **All layers** on a narrow screen. Pick a layer and use the time slider when available. Use **Back to now** to return to the current period.
4. To revisit a location, use **Save place**, then **Saved places → Visit**. **Set as Home** changes the startup place shared with Weather. A visit alone leaves Home unchanged. If another window saved first, choose **Reload places** and review the list.

## Which app answers QCodex?

Isobar owns the `weather-maps` launcher, map, layers and timeline. The [Pohoda app](https://github.com/CC-David-CC/pohoda/blob/6ce6ae4035edea47ae25e65d935c6015a578b6bf/WEBOS.md) owns `weather`. Both signed-in apps use the [shared places adapter](https://github.com/CC-David-CC/WebOS/blob/12f69a08059add02c2d55c896c86af15d8858b2f/assembly/viewer/weather-locations.mjs) and `Weather Places.json` in Files. Reopen the other app after saving. Guest bookmarks last for the window.

For example, ask signed-in browser QCodex, “What is tomorrow’s forecast for Portland, Maine in °F?” The single Weather MCP function `mcp__weather__forecast` opens or reuses **Weather**. On viewer `e0108600` it was one of 28 offered app functions. Neither that set nor the 274-function review catalog includes a dedicated map tool. The host command `list-weather-places` reports visible labels and Home. Layer selection, model comparison and map navigation are manual.

## Packaging and checks

WebOS packages [app.mjs](../app.mjs), the tracked `js`, `css` and `vendor` trees, icon, license and shared adapter. [Hosting details](../WEBOS.md) cover the WebGL globe, flat map, workers, public tiles and model grids. Point forecasts and place searches use the WebOS weather service. These dependencies run in the browser independently of the ARM64 QCodex guest.

[Local Chromium checks](../README.md) on 12 December exercised shared places with Intel UHD 620 and SwiftShader, including touch emulation and keyboard use. See the [saved places](../test/saved-places.test.js), [forecast](../test/webos-weather.test.js) and [window lifecycle](../test/webos-lifecycle.test.js) tests. A fresh signed map session on `e0108600`, physical phone rendering and live data coverage remain unverified. To check a release, visit two same-name cities in different regions, reopen Weather and verify that only an explicit Home change persists.
