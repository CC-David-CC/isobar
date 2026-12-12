// The account file uses Weather's Place shape. The map and legacy browser
// bookmarks use lng and a single detail line. Keep the account data intact.
export function mapPlace(place) {
  const { lon, ...fields } = place;
  return { ...fields, lng: lon, detail: [place.admin1, place.country || place.countryCode].filter(Boolean).join(', ') };
}

// Match the list-weather-places command. Only ambiguous names need a region
// or number. Calculate labels before filtering so the buttons stay stable.
export function placeLabels(points) {
  const counts = new Map();
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1).get(key);
  for (const point of points) count(counts, point.name.toLowerCase());
  const labels = points.map(point => {
    if (counts.get(point.name.toLowerCase()) === 1) return point.name;
    const region = [point.admin1, point.country || point.countryCode].filter(Boolean).join(', ');
    return [point.name, region || point.detail].filter(Boolean).join(', ');
  });
  const totals = new Map(), seen = new Map();
  for (const label of labels) count(totals, label);
  return labels.map(label => totals.get(label) === 1 ? label : label + ' (' + count(seen, label) + ')');
}

export function accountPlace(point) {
  const { lat, lng: lon } = point;
  const name = typeof point.name === 'string' ? point.name.trim() : '';
  const id = String(point.id ?? '').trim() || `geo:${lat},${lon}`;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    throw new Error('This place has invalid coordinates. Choose another point.');
  }
  if (!name || name.length > 120 || id.length > 256) {
    throw new Error('This place needs a shorter name or identifier. Try its coordinates.');
  }
  const place = { id, name, lat, lon };
  for (const key of ['admin1', 'country', 'countryCode', 'timezone']) {
    if (typeof point[key] === 'string' && point[key]) place[key] = point[key];
  }
  if (!place.admin1 && !place.country && !place.countryCode && point.detail && point.detail !== 'Coordinates') {
    place.admin1 = point.detail;
  }
  for (const [key, max] of [['admin1', 120], ['country', 120], ['countryCode', 8], ['timezone', 80]]) {
    if (place[key] && (typeof place[key] !== 'string' || place[key].length > max)) {
      throw new Error('This place has unsupported details. Try saving its coordinates.');
    }
  }
  return place;
}

const empty = () => ({ places: [], homeId: null, hiddenIds: [] });

export class SavedPlaces {
  constructor(store, legacy = []) {
    this.store = store;
    this.legacy = Array.isArray(legacy) ? legacy.filter(item =>
      item && typeof item.name === 'string' && Number.isFinite(item.lat) && Number.isFinite(item.lng)) : [];
    this.value = empty();
    this.message = '';
    this.busy = false;
    this.needsReload = false;
  }

  get home() {
    return this.value.places.find(place => place.id === this.value.homeId);
  }

  get visible() {
    return this.value.places.filter(place => !this.hidden(place));
  }

  hidden(place) {
    return this.value.hiddenIds.includes(place.id);
  }

  match(point) {
    return this.value.places.find(place => place.id === point.id) ??
      this.value.places.find(place => Math.abs(place.lat - point.lat) < 1e-7 &&
        Math.abs(place.lon - point.lng) < 1e-7);
  }

  async reload() {
    if (this.busy) return;
    this.busy = true;
    this.message = 'Loading saved places…';
    try {
      const data = await this.store.load();
      this.value = data ?? empty();
      this.needsReload = false;
      this.message = '';
    } catch {
      this.needsReload = true;
      this.message = 'Could not load account places. Check Weather Places.json in Files and reload.';
    } finally {
      this.busy = false;
    }
  }

  async change(action, item) {
    if (this.busy || this.needsReload) return;
    const { places, hiddenIds, homeId } = this.value;
    const next = { places, hiddenIds, homeId };
    let message;
    if (action === 'save') {
      if (this.match(item)) return;
      if (places.length >= 100) {
        this.message = 'Your account has room for 100 places. Remove a saved place before adding another.';
        return;
      }
      let place;
      try { place = accountPlace(item); }
      catch (error) { this.message = error.message; return; }
      next.places = [...places, place];
      message = `Saved ${place.name} to your account.`;
    } else {
      const place = places.find(p => p.id === item.id);
      if (!place) return;
      const { id, name } = place;
      if (action === 'home') {
        if (this.hidden(place)) return;
        next.homeId = homeId === id ? null : id;
        message = next.homeId ? `${name} is now your home. The map will open there.` : 'Home cleared.';
      } else if (action === 'hide') {
        if (this.hidden(place) || homeId === id) return;
        next.hiddenIds = [...hiddenIds, id];
        message = `Hidden ${name} from suggestions.`;
      } else if (action === 'show' || action === 'remove') {
        next.hiddenIds = hiddenIds.filter(value => value !== id);
        message = `Showing ${name} in suggestions.`;
        if (action === 'remove') {
          if (homeId === id) next.homeId = null;
          next.places = places.filter(p => p.id !== id);
          message = `Removed ${name} from your account.`;
        }
      } else return;
    }
    this.busy = true;
    this.message = 'Saving to your account…';
    try {
      await this.store.save(next);
      this.value = next;
      this.message = message;
    } catch {
      // A write may have lost a version race. Do not merge, overwrite or retry implicitly.
      this.needsReload = true;
      this.message = 'Save not confirmed. Another window may have changed your places. Reload, review and try again.';
    } finally {
      this.busy = false;
    }
  }
}
