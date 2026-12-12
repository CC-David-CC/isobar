// Shared WebOS adapter, shipped alongside both app packages by the viewer.
export function createLocationStore(host) {
  const owner = host?.storage?.signedInSubject?.();
  if (!owner) return null;
  let store;
  async function connect() {
    if (!store) {
      const url = new URL('../weather-locations.mjs', import.meta.url);
      const module = await import(url.href);
      store ??= module.openWeatherLocations(host, owner);
    }
    return store;
  }
  return {
    load: async () => (await connect()).load(),
    save: async value => (await connect()).save(value),
  };
}
