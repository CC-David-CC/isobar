import assert from 'node:assert/strict';
import test from 'node:test';
import { accountPlace, mapPlace, placeLabels, SavedPlaces } from '../js/saved-places.js';
import { createLocationStore } from '../js/locations.js';

const a = { id: 'A', name: 'Aster', lat: 42.5, lon: -6.25, admin1: 'Hill', country: 'Example', countryCode: 'ZZ', timezone: 'UTC' };
const b = { id: 'B', name: 'Beryl', lat: -5.5, lon: 6.2 };
const hidden = { id: 'C', name: 'Coral', lat: 53, lon: -1 };
const current = () => ({ places: [a, b, hidden], homeId: 'A', hiddenIds: ['C'] });

function fixture(initial = current(), legacy = []) {
  const file = { data: initial, writes: [] };
  file.places = new SavedPlaces({
    async load() { return structuredClone(file.data); },
    async save(data) {
      if (file.reject) throw Error('Version changed');
      file.writes.push(data);
      file.data = structuredClone(data);
    },
  }, legacy);
  return file;
}

test('standalone and anonymous windows get no account adapter', () => {
  assert.equal(createLocationStore({}), null);
  assert.equal(createLocationStore({storage: {signedInSubject: () => null}}), null);
});

test('the map preserves geocoder IDs, regions, time zones and longitude on a round trip', () => {
  const point = mapPlace(a);
  assert.equal(point.lng, -6.25);
  assert.equal(point.detail, 'Hill, Example');
  assert.deepEqual(accountPlace(point), a);
  assert.deepEqual(accountPlace({lat: 0, lng: 0, name: 'Origin', detail: 'Coordinates'}),
    {id: 'geo:0,0', name: 'Origin', lat: 0, lon: 0});
  assert.throws(() => accountPlace({...point, lat: 91}), /coordinates/);
  assert.throws(() => accountPlace({...point, name: 'a'.repeat(121)}), /shorter/);
  assert.throws(() => accountPlace({...point, id: 'a'.repeat(257)}), /shorter/);
});

test('empty shared storage never uploads or truncates older bookmarks on launch', async () => {
  const legacy = Array.from({length: 105}, (_, n) => ({
    name: 'Browser place ' + n, lat: 0, lng: n, detail: 'Old district',
  }));
  const { places, writes } = fixture(null, legacy);
  await places.reload();
  assert.equal(places.legacy.length, 105);
  assert.equal(places.home, undefined);
  assert.deepEqual(writes, []);
  await places.change('save', legacy[104]);
  assert.deepEqual(writes[0], {
    places: [{id: 'geo:0,104', name: 'Browser place 104', lat: 0, lon: 104, admin1: 'Old district'}],
    homeId: null, hiddenIds: [],
  });
  assert.equal(places.legacy.length, 105);
});

test('opening and inspecting a place never changes Home or clears hidden places', async () => {
  const { places, writes } = fixture();
  await places.reload();
  assert.deepEqual(places.visible, [a, b]);
  assert.deepEqual(places.match(mapPlace(b)), b);
  assert.deepEqual(places.home, a);
  await places.change('hide', a);
  await places.change('home', hidden);
  await places.change('save', mapPlace(b));
  assert.equal(writes.length, 0);
  await places.change('home', b);
  assert.equal(places.home.id, 'B');
  await places.change('hide', a);
  assert.deepEqual(places.value.hiddenIds, ['C', 'A']);
  await places.change('show', a);
  assert.deepEqual(places.value.hiddenIds, ['C']);
  await places.change('remove', b);
  assert.equal(places.value.homeId, null);
  assert.deepEqual(places.value.hiddenIds, ['C']);
  await places.change('remove', hidden);
  assert.deepEqual(places.value, { places:[a], homeId:null, hiddenIds:[] });
});

test('a stale write leaves the local view intact and blocks further edits until explicit reload', async () => {
  const f = fixture();
  const { places, writes } = f;
  await places.reload();
  f.reject = true;
  await places.change('remove', a);
  assert.equal(places.needsReload, true);
  assert.deepEqual(places.value, current());
  assert.match(places.message, /Reload/);
  f.reject = false;
  f.data = { places:[b, hidden], homeId:'B', hiddenIds:['C'] };
  await places.change('show', hidden);
  assert.deepEqual(writes, []);
  await places.reload();
  assert.deepEqual(places.value, f.data);
  assert.deepEqual(writes, []);
  await places.change('show', hidden);
  assert.deepEqual(writes[0], { places:[b, hidden], homeId:'B', hiddenIds:[] });
});

test('the 101st save leaves all existing places intact', async () => {
  const existing = Array.from({length:100}, (_, i) => ({
    ...a, id: String(i), lon: i,
  }));
  const { places, writes } = fixture({ places:existing, homeId:null, hiddenIds:['55'] });
  await places.reload();
  await places.change('save', mapPlace(b));
  assert.match(places.message, /100 places/);
  assert.deepEqual(writes, []);
  assert.equal(places.value.places.length, 100);
  assert.deepEqual(places.value.hiddenIds, ['55']);
});

test('double actions cannot interleave a write or reset its version state', async () => {
  let release;
  let loads = 0, writes = 0;
  const places = new SavedPlaces({
    load: async () => { loads++; return current(); },
    save: () => { writes++; return new Promise(resolve => { release = resolve; }); },
  });
  await places.reload();
  const pending = places.change('home', b);
  await places.change('remove', a);
  await places.reload();
  assert.equal(places.busy, true);
  assert.equal(places.home.id, 'A');
  assert.equal(loads, 1);
  assert.equal(writes, 1);
  release();
  await pending;
  assert.equal(places.home.id, 'B');
  assert.equal(places.busy, false);
});

test('buttons disambiguate repeated names while unique names stay short', () => {
  const countryOnly = { ...a, admin1: undefined, country: undefined };
  const points = [a, b, { ...a, id: 'A2' }, countryOnly].map(mapPlace);
  assert.deepEqual(placeLabels(points), ['Aster, Hill, Example (1)', 'Beryl', 'Aster, Hill, Example (2)', 'Aster, ZZ']);
  assert.equal(accountPlace(points[3]).admin1, undefined);
  assert.deepEqual(placeLabels([points[0], { name: 'ASTER', detail: 'Legacy' }]),
    ['Aster, Hill, Example', 'ASTER, Legacy']);
});
