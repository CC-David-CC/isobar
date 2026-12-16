import { L } from './libraries.js';
import { AlertsLayer } from './alerts-layer.js';
import { addBasemap, canDrawBasemap } from './basemap.js';
import { FIELDS, FLOW_LEVELS } from './catalog/fields.js';
import { IMAGERY } from './catalog/imagery.js';
import {
  CURRENTS, FIELD_GROUPS, LEGENDS, LIGHTNING, MODELS, openingView, PANE_ORDER, RADAR, radarProductConfig, SATELLITE, WIND, wmsImageConfig,
} from './config.js';
import { el } from './dom.js';
import { FieldLayer } from './field-layer.js';
import { FlowLayer } from './flow-layer.js';
import { wrapLongitude } from './geo.js';
import { GlobeMap } from './globe.js';
import { fitGlobeZoom } from './globe-helpers.js';
import {
  GlobeAirportLayer, GlobeAlertsLayer, GlobeArcgisLayer, GlobeCycloneLayer, GlobeEventLayer, GlobeFieldLayer, GlobeFlowLayer,
  GlobeGibsLayer, GlobeIsobarLayer, GlobeWmsLayer,
} from './globe-layers.js';
import { GridService } from './grid-service.js';
import { ArcgisLayer, GibsLayer } from './image-layers.js';
import { IsobarLayer } from './isobars.js';
import { Panel } from './panel.js';
import { AirportLayer, CycloneLayer, EventLayer } from './points-layers.js';
import { PlaceSearch } from './search.js';
import { placesPanel } from './places-panel.js';
import * as preferences from './store.js';
import { ForecastStrip } from './strip.js';
import { Timeline } from './timeline.js';
import { defaultSystem, describeWind, formatValue, fullSpeed, SYSTEMS } from './units.js';
import { WmsLayer } from './wms-layer.js';

import { Lifetime } from './lifetime.js';

export function startIsobar(root, surface, {placeKey, places, defaultView, guest = false, location: deviceLocation, setTitle}) {
const transient = new Map();
const load = guest ? (key,fallback) => transient.get(key) ?? fallback : preferences.load;
const save = guest ? (key,value) => transient.set(key,value) : preferences.save;
const STATUS_TICK_MS = 30_000;
const DEFAULT_FILL_OPACITY = 0.72;
const byId = (id) => root.getElementById(id);
const lifetime = new Lifetime();
const alive = () => !lifetime.disposed;
try {

// ---- Map ----
const map = L.map(byId('map'), { zoomControl: false, minZoom: 2, maxZoom: 11, worldCopyJump: true });
map.isobarSignal = lifetime.signal;
lifetime.add(() => {
  // Leaflet 1.9.4 leaves its 250 ms zoom completion timer running after
  // remove() deletes the map pane. Mark this instance's transition finished.
  map._animatingZoom = false;
  map.remove();
});
const opening = defaultView ?? openingView(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset());
if (opening.bounds) map.fitBounds(opening.bounds, { animate: false });
else map.setView(opening.center, opening.zoom, { animate: false });
map.attributionControl.setPrefix('Leaflet');
L.control.zoom({ position: 'bottomright' }).addTo(map);
PANE_ORDER.forEach((name, index) => {
  const pane = map.createPane(name);
  pane.style.zIndex = 300 + index * 5;
  pane.style.pointerEvents = name === 'clickable' ? 'auto' : 'none';
});

// The credits can wrap when layers change or when the window narrows.
const flatCredits = map.attributionControl.getContainer();
const timelineBox = byId('timeline');
let activeCredits = flatCredits;
function sizeMapControls() {
  surface.style.setProperty('--credit-height', `${Math.ceil(activeCredits.getBoundingClientRect().height)}px`);
  surface.style.setProperty('--timeline-height', `${Math.ceil(timelineBox.getBoundingClientRect().height)}px`);
}
const creditWatcher = new ResizeObserver(sizeMapControls);
creditWatcher.observe(flatCredits, { box: 'border-box' });
creditWatcher.observe(timelineBox, { box: 'border-box' });
lifetime.add(() => creditWatcher.disconnect());

const notice = byId('notice');
const baseMapMessages = {
  onUnavailable: () => {
    if (!alive()) return;
    notice.textContent = "The base map didn't fully load. Weather layers still work.";
    notice.hidden = false;
  },
  onSlow: () => {
    if (!alive()) return;
    notice.textContent = 'The base map is slow to load. Weather layers still work.';
    notice.hidden = false;
  },
  onLoaded: () => { if (alive()) notice.hidden = true; },
};
let flatBasemap = null;
const startFlatBasemap = () => {
  if (!alive()) return;
  flatBasemap = addBasemap(map, { labelsPane: 'labels', ...baseMapMessages });
};
lifetime.add(() => { flatBasemap?.then((basemap) => basemap?.remove()); flatBasemap = null; });

// ---- Preferences ----
const savedUnits = load('units');
let system = SYSTEMS[savedUnits] ? savedUnits : defaultSystem(navigator.language);
const savedModel = load('model');
let model = MODELS.some((item) => item.id === savedModel) ? savedModel : 'gfs';
const prefersStillness = matchMedia('(prefers-reduced-motion: reduce)').matches;
const savedLayers = load('layers');
const enabled = new Set(Array.isArray(savedLayers) ? savedLayers : prefersStillness ? [opening.radar] : ['wind', opening.radar]);
if (enabled.delete('worldradar')) enabled.add('satellite');
const windStyle = { ...WIND.style, ...(load('windStyle') ?? {}) };
let windLevel = load('windLevel') ?? 'flow10';
if (!FLOW_LEVELS.some((level) => level.id === windLevel)) windLevel = 'flow10';
let fillOpacity = load('fillOpacity') ?? DEFAULT_FILL_OPACITY;

// ---- Time ----
const service = new GridService();
lifetime.add(() => service.dispose());
let fill = null;
let fillId = null;
const timeline = new Timeline(timelineBox, {
  surface,
  onChange: () => updateTimedLayers(),
});
lifetime.add(() => timeline.dispose());
const getTime = () => timeline.time();
const getModel = () => model;

// ---- Overlays ----
let panel = null;
const statusFor = (id) => (status) => { if (alive()) panel?.setStatus(id, status); };
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;

const stormBox = el('div', { class: 'storm-list' });
const showStorms = (storms) => {
  stormBox.replaceChildren(...storms.map((storm) => el('button', {
    type: 'button',
    class: 'text-button',
    text: storm.name,
    onClick: () => {
      view.goTo(storm.lat, storm.lng, 5);
      panel.closeOnPhone();
    },
  })));
};

const windExtras = () => {
  const level = el('select', {
    'aria-label': 'Height of the wind lines',
    onChange: (event) => {
      windLevel = event.target.value;
      save('windLevel', windLevel);
      controllers.wind.update({ fieldId: windLevel });
    },
  }, ...FLOW_LEVELS.map(({ id, name }) => el('option', { value: id, text: name })));
  level.value = windLevel;
  const slider = (label, key, min, max, fromStyle, toStyle) => {
    const input = el('input', {
      type: 'range',
      min,
      max,
      step: 1,
      value: String(fromStyle(windStyle[key])),
      'aria-label': label,
      onChange: (event) => {
        windStyle[key] = toStyle(Number(event.target.value));
        save('windStyle', windStyle);
        controllers.wind.setStyle({ [key]: windStyle[key] });
      },
    });
    return el('label', { class: 'mini-control' }, el('span', { text: label }), input);
  };
  return el('details', {},
    el('summary', { text: 'Wind settings' }),
    el('label', { class: 'mini-control' }, el('span', { text: 'Height' }), level),
    slider('Line speed', 'velocityScale', 2, 20, (x) => x * 1000, (x) => x / 1000),
    slider('Line count', 'density', 2, 12, (x) => Math.round(x * 1000), (x) => x / 1000),
    slider('Trail length', 'trail', 88, 98, (x) => x * 100, (x) => x / 100),
  );
};

// The same layers draw on the flat map or the globe. These are the classes for each.
const FLAT_LAYERS = {
  AirportLayer, AlertsLayer, ArcgisLayer, CycloneLayer, EventLayer, FieldLayer, FlowLayer, GibsLayer, IsobarLayer, WmsLayer,
};
const GLOBE_LAYERS = {
  AirportLayer: GlobeAirportLayer,
  AlertsLayer: GlobeAlertsLayer,
  ArcgisLayer: GlobeArcgisLayer,
  CycloneLayer: GlobeCycloneLayer,
  EventLayer: GlobeEventLayer,
  FieldLayer: GlobeFieldLayer,
  FlowLayer: GlobeFlowLayer,
  GibsLayer: GlobeGibsLayer,
  IsobarLayer: GlobeIsobarLayer,
  WmsLayer: GlobeWmsLayer,
};

function makeControllers(target, kinds) {
  return {
    wind: new kinds.FlowLayer(target, service, { fieldId: windLevel, getModel, getTime, onStatus: statusFor('wind'), pane: 'wind', attribution: WIND.attribution, style: windStyle }),
    radar: new kinds.WmsLayer(target, RADAR, statusFor('radar')),
    lightning: new kinds.WmsLayer(target, LIGHTNING, statusFor('lightning')),
    satellite: new kinds.WmsLayer(target, SATELLITE, statusFor('satellite')),
    alerts: new kinds.AlertsLayer(target, statusFor('alerts')),
    cyclones: new kinds.CycloneLayer(target, { onStatus: statusFor('cyclones'), onStorms: showStorms, pane: 'clickable', attribution: `Cyclones: ${link('https://www.gdacs.org/', 'GDACS')}` }),
    isobars: new kinds.IsobarLayer(target, service, { getModel, getTime, onStatus: statusFor('isobars'), pane: 'isobars', attribution: WIND.attribution }),
    currents: new kinds.FlowLayer(target, service, { fieldId: 'currents', getModel, getTime, onStatus: statusFor('currents'), pane: 'currents', attribution: CURRENTS.attribution, style: { ...CURRENTS.style }, thin: 1 }),
    airports: new kinds.AirportLayer(target, {
      onStatus: statusFor('airports'),
      pane: 'clickable',
      attribution: `Airports: ${link('https://mesonet.agron.iastate.edu/', 'Iowa Environmental Mesonet')}`,
      getSystem: () => system,
      onForecast: (point) => {
        view.closePopup();
        openForecast(point);
      },
    }),
    events: new kinds.EventLayer(target, { onStatus: statusFor('events'), pane: 'clickable', attribution: `Events: ${link('https://eonet.gsfc.nasa.gov/', 'NASA EONET')}` }),
  };
}

const overlayDefinitions = [
  { id: 'wind', name: 'Wind flow', timed: true, legend: (units) => ({ stops: WIND.style.colorScale, low: 'Calm', high: `${fullSpeed(WIND.style.maxVelocity, units)}+` }), extras: windExtras },
  { id: 'radar', name: 'Radar (US)', legend: LEGENDS.radar },
  { id: 'lightning', name: 'Lightning', legend: LEGENDS.lightning },
  { id: 'satellite', name: 'Satellite', legend: LEGENDS.satellite },
  { id: 'alerts', name: 'Alerts', hint: LEGENDS.alerts.note },
  { id: 'cyclones', name: 'Tropical cyclones', hint: LEGENDS.cyclones.note, extras: () => stormBox },
  { id: 'isobars', name: 'Pressure lines', timed: true, hint: LEGENDS.isobars.note },
  { id: 'currents', name: 'Ocean currents', timed: true, legend: LEGENDS.currents },
  { id: 'airports', name: 'Airports', legend: LEGENDS.airports },
  { id: 'events', name: 'Fires and natural events', hint: LEGENDS.events.note },
];

// The kind of map showing now, and its layers.
let viewMode = 'flat';
let layerKinds = FLAT_LAYERS;
let layerTarget = map;
let controllers = makeControllers(layerTarget, layerKinds);
for (const id of enabled) if (!Object.hasOwn(controllers, id)) enabled.delete(id);

// ---- Color the map: one at a time ----
const fieldCredit = `Forecasts: ${link('https://www.nco.ncep.noaa.gov/', 'NOAA')}, ${link('https://www.ecmwf.int/en/forecasts/datasets/open-data', 'ECMWF')}`;
const fills = [...FIELDS, ...IMAGERY];
const fillById = new Map(fills.map((entry) => [entry.id, entry]));
const hasValues = (entry) => Boolean(entry?.ramp);

function wmsFill(config, entry) {
  const layer = new layerKinds.WmsLayer(layerTarget, { ...config, pane: 'fill', opacity: fillOpacity }, statusFor(entry.id));
  layer.setOpacity = (opacity) => {
    layer.options.opacity = opacity;
    for (const part of layer.parts) part.frame?.setOpacity(opacity);
  };
  layer.at = () => NaN;
  layer.update = () => {};
  return layer;
}

function makeFillController(entry) {
  const shared = { onStatus: statusFor(entry.id), pane: 'fill', opacity: fillOpacity };
  if (entry.kind === 'gibs') return new layerKinds.GibsLayer(layerTarget, entry, { ...shared, attribution: link('https://earthdata.nasa.gov/gibs', 'NASA GIBS') });
  if (entry.kind === 'arcgis') return new layerKinds.ArcgisLayer(layerTarget, entry, { ...shared, attribution: link('https://www.weather.gov/', 'NOAA/NWS') });
  if (entry.kind === 'wms') return wmsFill(wmsImageConfig(entry), entry);
  if (entry.kind === 'radarProduct') return wmsFill(radarProductConfig(entry), entry);
  return new layerKinds.FieldLayer(layerTarget, service, entry, { ...shared, getModel, getTime, attribution: fieldCredit });
}

function setFill(id) {
  if (fill) {
    fill.stop();
    fill = null;
  }
  const entry = id ? fillById.get(id) : null;
  fillId = entry ? id : null;
  save('fill', fillId);
  panel.setActiveFill(entry ?? null, { opacity: fillOpacity });
  if (entry) {
    fill = makeFillController(entry);
    fill.start();
    panel.closeOnPhone();
  }
  refreshTimelineVisibility();
  refreshReadout();
}

// ---- Layer switching ----
function setOverlay(id, on) {
  panel.setOverlayOn(id, on);
  if (on) {
    enabled.add(id);
    controllers[id].start();
  } else {
    enabled.delete(id);
    controllers[id].stop();
    panel.setStatus(id, undefined);
  }
  save('layers', [...enabled]);
  refreshTimelineVisibility();
  if (!on) refreshReadout();
}

function refreshTimelineVisibility() {
  const timedOverlay = overlayDefinitions.some((item) => item.timed && enabled.has(item.id));
  timeline.setVisible(timedOverlay || fill instanceof FieldLayer);
}

function updateTimedLayers() {
  for (const { timed, id } of overlayDefinitions) {
    if (timed && enabled.has(id)) controllers[id].update();
  }
  fill?.update();
}

panel = new Panel({
  root, surface, signal: lifetime.signal,
  overlays: overlayDefinitions,
  groups: FIELD_GROUPS,
  fills,
  models: MODELS,
  pinned: Array.isArray(load('pinned')) ? load('pinned') : [],
  getSystem: () => system,
  onOverlay: setOverlay,
  onFill: (id) => setFill(id === fillId ? null : id),
  onClearFill: () => setFill(null),
  onOpacity: (opacity) => {
    fillOpacity = opacity;
    save('fillOpacity', opacity);
    fill?.setOpacity(opacity);
  },
  onModel: (id) => {
    model = id;
    save('model', model);
    updateTimedLayers();
  },
  onPinned: (ids) => save('pinned', ids),
});
panel.setModel(model);

// Keep the "2 min old" labels moving between data updates.
const statusTimer = setInterval(() => {
  if (!document.hidden) {
    panel.refreshStatuses();
    if (strip.isOpen) strip.renderAlerts();
  }
}, STATUS_TICK_MS);
lifetime.add(() => clearInterval(statusTimer));

// ---- Forecast strip ----
let spot = null;
let followSpot = false;
const hint = byId('hint');

const keepSpotInView = () => {
  if (!spot || !followSpot) return;
  const stripHeight = byId('strip').offsetHeight;
  const railHeight = surface.clientWidth <= 640 ? byId('rail').offsetHeight : 0;
  view.keepSpotInView(spot.lat, spot.lng, { top: railHeight, bottom: stripHeight });
};

// The active color layer's value at a spot, for the forecast strip and the readout.
function mapValueAt(lat, lng) {
  if (!fill || !hasValues(fill.entry)) return null;
  const value = fill.at(lat, lng);
  if (value !== value) return null;
  const { name, unit, categories } = fill.entry;
  return `${name}: ${formatValue(value, unit, system, categories)}`;
}

let search = null;
let placeControls = null;
const strip = new ForecastStrip(byId('strip'), {
  surface,
  getSystem: () => system,
  getMapValue: mapValueAt,
  fieldContext: () => ({service, model, time: getTime()}),
  onOpened: keepSpotInView,
  onClosed: () => {
    stopTracking();
    setTitle?.('');
    view.clearSpot();
    spot = null;
    view.focus();
  },
  isSaved: (place) => search.isSaved(place),
  onToggleSaved: (place) => placeControls ? placeControls.saveOrManage(place) : search.toggleSaved(place),
  updateSave: places ? (button, point) => placeControls.updateButton(button, point) : null,
});

lifetime.add(() => strip.dispose());

function openForecast(where) {
  if (!alive()) return;
  if (!where.device) stopTracking();
  const lng = Math.abs(where.lng) <= 180 ? where.lng : wrapLongitude(where.lng);
  const point = { ...where, lat: where.lat, lng };
  placeControls?.clearConfirmation();
  spot = { lat: where.lat, lng: where.lng };
  view.setSpot(spot.lat, spot.lng);
  followSpot = true;
  hint.hidden = true;
  save('hintDismissed', true);
  const label = [point.name, point.admin1, point.country || point.countryCode].filter(Boolean).join(', ');
  setTitle?.(label);
  strip.open(point);
}

const onMapClick = (where) => {
  openForecast(where);
  panel.closeOnPhone();
};

// What the rest of the page asks of the flat map. The globe answers the same questions.
let flatSpot = null;
const flatView = {
  position() {
    const { lat, lng } = map.getCenter();
    return { lat, lng, zoom: map.getZoom() };
  },
  goTo(lat, lng, minZoom) {
    map.setView([lat, lng], Math.max(map.getZoom(), minZoom));
  },
  setSpot(lat, lng) {
    if (flatSpot) {
      flatSpot.setLatLng([lat, lng]);
      return;
    }
    flatSpot = L.marker([lat, lng], {
      icon: L.divIcon({ className: 'spot-marker', iconSize: [24, 24] }),
      interactive: false,
      keyboard: false,
    }).addTo(map);
  },
  clearSpot() {
    if (flatSpot) map.removeLayer(flatSpot);
    flatSpot = null;
  },
  keepSpotInView(lat, lng, { top, bottom }) {
    map.panInside([lat, lng], { paddingTopLeft: [20, top + 20], paddingBottomRight: [20, bottom + 60] });
  },
  closePopup: () => map.closePopup(),
  focus: () => map.getContainer().focus({ preventScroll: true }),
};
let view = flatView;

map.on('dragstart', takeOver);
map.on('click', (event) => onMapClick(event.latlng));
// Keyboard users can pan with the arrow keys and press Enter for the spot at the map's center.
map.on('keypress', ({ originalEvent }) => {
  if (originalEvent.key === 'Enter' && root.activeElement === map.getContainer()) openForecast(map.getCenter());
});
root.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || byId('saved-dialog')?.open) return;
  if (byId('about').open) { byId('about').close(); byId('about-open').focus(); }
  else if (strip.isOpen) strip.close();
}, { signal: lifetime.signal });
hint.hidden = load('hintDismissed', false);

// ---- Finding a place ----
search = new PlaceSearch({
  placeKey: places ? null : placeKey,
  places,
  root,
  input: byId('place-input'),
  list: byId('place-results'),
  onPick: (place) => {
    view.goTo(place.lat, place.lng, 7);
    panel.closeOnPhone();
    openForecast(place);
  },
});

lifetime.add(() => search.dispose());
if (places) {
  placeControls = placesPanel(root, surface, places, {
    signal: lifetime.signal,
    visit: point => search.pick(point),
    refresh: () => {
      search.refreshPlaces();
      if (strip.isOpen) strip.renderTools();
    },
  });
  search.controls = placeControls;
}
let noticeTimer;
lifetime.add(() => clearTimeout(noticeTimer));
const showNotice = (text) => {
  if (!alive()) return;
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
};

// The marker may use the precise fix. Only a rounded cell reaches the forecast strip.
let tracking;
function stopTracking() {
  tracking?.abort();
  tracking = undefined;
  byId('locate').setAttribute('aria-pressed', 'false');
}
function takeOver() {
  followSpot = false;
  stopTracking();
  if (strip.point?.device) strip.close();
}
lifetime.add(stopTracking);
byId('place-input').addEventListener('input', (event) => {
  if (!tracking) return;
  takeOver();
  event.target.focus();
}, {signal:lifetime.signal});
byId('locate').addEventListener('click', () => {
  if (tracking) { takeOver(); return; }
  if (!deviceLocation && !navigator.geolocation) {
    showNotice("This browser can't share your location.");
    return;
  }
  const before = view.position();
  const control = tracking = new AbortController();
  const {signal} = control;
  byId('locate').setAttribute('aria-pressed', 'true');
  let timer;
  let deviceSpot, latest;
  let due = 0;
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    if (deviceSpot && spot === deviceSpot) {
      spot = null;
      view.clearSpot();
    }
  }, {once:true});
  const fix = ({latitude, longitude}) => {
    if (!alive() || signal.aborted) return;
    const lat = Number(latitude.toFixed(2)), lng = Number(longitude.toFixed(2));
    spot = deviceSpot = {lat:latitude,lng:longitude};
    view.goTo(latitude, longitude, 8);
    view.setSpot(latitude, longitude);
    followSpot = true;
    latest = {lat,lng};
    const sameCell = () => strip.point?.device && strip.point.lat === latest.lat && strip.point.lng === latest.lng;
    if (timer !== undefined || sameCell()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (signal.aborted || !alive() || sameCell()) return;
      due = performance.now() + 1200;
      placeControls?.clearConfirmation();
      hint.hidden = true;
      setTitle?.('My location');
      strip.open({...latest,name:'My location',device:true});
    }, Math.max(0, due - performance.now()));
  };
  const failed = () => {
    if (!alive() || signal.aborted) return;
    takeOver();
    if (deviceSpot) view.goTo(before.lat, before.lng, before.zoom);
    showNotice("Couldn't get your location. Search for a place instead.");
  };
  if (deviceLocation) deviceLocation.watch(fix,failed,{signal});
  else navigator.geolocation.getCurrentPosition(position => fix(position.coords), failed,
    {timeout:10000, enableHighAccuracy:true, maximumAge:0});
});

// ---- Readout under the pointer ----
const readout = byId('readout');
let pointer = null;
let readoutQueued = false;
let readoutFrame;
lifetime.add(() => cancelAnimationFrame(readoutFrame));

function refreshReadout() {
  if (!pointer) {
    readout.hidden = true;
    return;
  }
  const lines = [];
  const value = mapValueAt(pointer.lat, pointer.lng);
  if (value) lines.push(value);
  const wind = controllers.wind.at(pointer.lat, pointer.lng);
  if (wind) lines.push(describeWind(wind.speed, wind.fromDegrees, system));
  const current = controllers.currents.at(pointer.lat, pointer.lng);
  if (current && current.speed > 0) lines.push(`Current ${current.speed.toFixed(2)} m/s`);
  readout.hidden = lines.length === 0;
  readout.replaceChildren(...lines.map((line) => el('span', { text: line })));
}

const canHover = matchMedia('(hover: hover)').matches;
const onPointerMoved = (where) => {
  // A tap also sends a mouse event, which would leave a stale reading on phones.
  if (!canHover) return;
  pointer = where;
  if (!where) {
    readout.hidden = true;
    return;
  }
  if (readoutQueued) return;
  readoutQueued = true;
  readoutFrame = requestAnimationFrame(() => {
    if (!alive()) return;
    readoutQueued = false;
    refreshReadout();
  });
};
map.on('mousemove', ({ latlng }) => onPointerMoved(latlng));
map.on('mouseout', () => onPointerMoved(null));

// ---- Units ----
const unitButtons = [...root.querySelectorAll('[data-units]')];
const applyUnits = () => {
  for (const button of unitButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.units === system));
    button.textContent = `°${SYSTEMS[button.dataset.units].tempUnit}`;
  }
  panel.refreshLegends();
  strip.refresh();
  refreshReadout();
};
for (const button of unitButtons) {
  button.addEventListener('click', () => {
    system = button.dataset.units;
    save('units', system);
    applyUnits();
  });
}
applyUnits();

// ---- About ----
byId('about-open').addEventListener('click', () => byId('about').show());
byId('about-close').addEventListener('click', () => byId('about').close());
byId('layer-count').textContent = String(fills.length + overlayDefinitions.length);

// ---- Flat map or globe ----
const flatContainer = byId('map');
const globeContainer = byId('globe');
const viewToggle = byId('view-toggle');
let globe = null;
lifetime.add(() => { globe?.remove(); globe = null; });

const openGlobe = (lat, lng) => {
  // On a phone the panel sits across the top and folds away, so the Earth stays centered.
  const onPhone = surface.clientWidth <= 640;
  const left = onPhone ? 0 : byId('rail').offsetLeft + byId('rail').offsetWidth;
  return GlobeMap.create(globeContainer, {
    lat,
    lng,
    zoom: fitGlobeZoom(surface.clientWidth - left, surface.clientHeight, lat, defaultView?.globeShare),
    clearOf: { left },
  }, { ...globeCallbacks, signal: lifetime.signal });
};

const globeCallbacks = {
  onClick: onMapClick,
  onPointer: onPointerMoved,
  onDragStart: takeOver,
  ...baseMapMessages,
};

const showToggle = () => {
  viewToggle.textContent = viewMode === 'globe' ? 'Flat map' : '3D globe';
  viewToggle.setAttribute('aria-pressed', String(viewMode === 'globe'));
};

// Each kind of map holds a lot of memory, which matters most on phones, so only one exists at a time.
function useGlobe(next) {
  next.isobarSignal = lifetime.signal;
  globe = next;
  flatContainer.hidden = true;
  flatBasemap?.then((basemap) => basemap?.remove());
  flatBasemap = null;
  view = next;
  viewMode = 'globe';
  layerKinds = GLOBE_LAYERS;
  layerTarget = next;
  activeCredits = next.creditBox;
  creditWatcher.observe(activeCredits, { box: 'border-box' });
  sizeMapControls();
}

function useFlat({ lat, lng, zoom }) {
  if (globe) {
    creditWatcher.unobserve(globe.creditBox);
    globe.remove();
    globe = null;
  }
  flatContainer.hidden = false;
  activeCredits = flatCredits;
  sizeMapControls();
  map.invalidateSize({ animate: false });
  map.setView([lat, lng], Math.min(Math.max(Math.round(zoom), map.getMinZoom()), map.getMaxZoom()), { animate: false });
  startFlatBasemap();
  view = flatView;
  viewMode = 'flat';
  layerKinds = FLAT_LAYERS;
  layerTarget = map;
}

function stopAllLayers() {
  for (const id of enabled) {
    controllers[id].stop();
    panel.setStatus(id, undefined);
  }
  fill?.stop();
  fill = null;
  view.closePopup();
  view.clearSpot();
  pointer = null;
  readout.hidden = true;
}

lifetime.add(stopAllLayers);

const resize = new ResizeObserver(() => {
  if (!alive() || !surface.clientWidth || !surface.clientHeight) return;
  if (globe) {
    const left = surface.clientWidth <= 640 ? 0 : byId('rail').offsetLeft + byId('rail').offsetWidth;
    globe.clearOf.left = left;
    globe.map.setPadding(globe.clearOf);
    globe.map.resize();
  } else map.invalidateSize({ animate: false });
  keepSpotInView();
});
resize.observe(surface);
lifetime.add(() => resize.disconnect());

function startAllLayers() {
  controllers = makeControllers(layerTarget, layerKinds);
  for (const id of enabled) controllers[id].start();
  const entry = fillId ? fillById.get(fillId) : null;
  if (entry) {
    fill = makeFillController(entry);
    fill.start();
  }
  if (spot) view.setSpot(spot.lat, spot.lng);
  refreshTimelineVisibility();
}

async function switchView(mode) {
  if (!alive() || mode === viewMode || viewToggle.disabled) return;
  viewToggle.disabled = true;
  const { lat, lng, zoom } = view.position();
  try {
    if (mode === 'globe') {
      const next = await openGlobe(lat, lng);
      if (!alive()) { next.remove(); return; }
      stopAllLayers();
      useGlobe(next);
    } else {
      stopAllLayers();
      useFlat({ lat, lng, zoom: Math.max(zoom, 3) });
    }
    save('view', viewMode);
    startAllLayers();
  } catch {
    if (!alive()) return;
    globeContainer.hidden = true;
    if (viewMode === 'flat' && !flatBasemap) startFlatBasemap();
    showNotice("Can't load the globe right now. The flat map still works.");
  }
  viewToggle.disabled = false;
  showToggle();
}

if (canDrawBasemap()) {
  viewToggle.hidden = false;
  viewToggle.addEventListener('click', () => switchView(viewMode === 'globe' ? 'flat' : 'globe'));
}

// ---- Start whatever was on last time ----
// Start in one well-defined mode, then use the same transition as the view button.
// This also handles clicks made while the initial globe style is still downloading.
const remembered = new Set(enabled);
enabled.clear();
for (const { id } of overlayDefinitions) {
  if (remembered.has(id)) setOverlay(id, true);
}
const savedFill = load('fill');
if (savedFill && fillById.has(savedFill)) setFill(savedFill);
else panel.setActiveFill(null, {});
refreshTimelineVisibility();
showToggle();
if (load('view') !== 'flat' && canDrawBasemap()) switchView('globe');
else startFlatBasemap();

return () => lifetime.dispose();
} catch (error) {
  lifetime.dispose();
  throw error;
}
}
