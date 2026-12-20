import test from 'node:test';
import assert from 'node:assert/strict';
import { ForecastStrip } from '../js/strip.js';
import {activeAlerts, forecastFromSnapshot} from '../js/webos-forecast.js';

const now = Date.parse('2026-06-07T12:00:00Z');
const time = offset => new Date(now + offset).toISOString();
function snapshot() {
  return {provider: 'nws', place: {name: 'Kent'}, timezone: 'America/New_York',
    forecastIssuedAt: time(-60000), fetchedAt: time(0), hourly: [{time: time(0), temperature: 12, windSpeed: 36, summary: 'Light rain'}],
    daily: [{source: 'forecast', date: '2026-06-08', max: 20, min: 12},
      {source: 'climate', date: '2026-06-09', max: 28, min: 10}],
    alertStatus: 'current', alertsValidUntil: time(60_000), freshness: {stale: false},
    alerts: [{headline: 'Expired warning', expires: time(-1000)}, {headline: 'Active warning', expires: time(15_000)}]};
}

test('shared forecast converts wind units, keeps missing probability and excludes climate averages', () => {
  const data = forecastFromSnapshot(snapshot(), 41, -81, now);
  assert.equal(data.hours[0].windMs, 10);
  assert.equal(data.issuedAt, now - 60000);
  assert.equal(data.hours[0].tempC, 12);
  assert.equal(data.hours[0].rainPercent, null);
  assert.equal(data.days.length, 1);
  assert.equal(data.hours[0].summary, 'Light rain');
  assert.deepEqual(data.alerts.alerts.map(alert => alert.event), ['Active warning']);
});

test('stale or expired alert feeds and snapshots never supply active warnings', () => {
  for (const overrides of [{freshness: {stale: true}}, {alertsValidUntil: time(-1)}, {alertsValidUntil: null}, {alertStatus: 'unavailable'}]) {
    assert.deepEqual(activeAlerts({...snapshot(), ...overrides}, now), {state: 'failed', alerts: []});
  }
  assert.deepEqual(activeAlerts({...snapshot(), provider: 'met-no', alertStatus: 'outside-coverage'}, now), {state: 'notCovered', alerts: []});
});

test('the forecast strip names the local period for a point or saved place and keeps the selected units', () => {
  const now = Date.parse('2026-12-19T23:40:00-05:00');
  const present = '2026-12-19T23:00:00-05:00';
  const later = '2026-12-20T01:00:00-05:00';
  for (const [start, system, label, value] of [
    [present, 'imperial', 'Forecast', '28°F'],
    [later, 'imperial', 'Forecast', '28°F'],
    [later, 'metric', 'Cached forecast', '-2°C'],
  ]) {
    const data = forecastFromSnapshot({
      ...snapshot(), current: {time: present, temperature: 2, source: 'observation'},
      freshness: {stale: system === 'metric'},
      hourly: [{time: start, temperature: -2, kind: 'cloudy'}],
    }, 34, -85, now);
    const place = {};
    let description;
    const point = start === later ? {name: 'Cedartown', admin1: 'GA', countryCode: 'US'} : {};
    ForecastStrip.prototype.renderHead.call({
      point, place, getSystem: () => system, forecast: {state: 'ready', data},
      now: {replaceChildren(text) { description = text; }},
    });
    const stamp = new Date(start).toLocaleString(undefined, {
      timeZone: 'America/New_York', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    });
    assert.equal(place.textContent, start === later ? 'Cedartown, GA, US' : 'Kent');
    assert.ok(description.includes(label + ' for ' + stamp + ' · ' + value), description);
    assert.doesNotMatch(description, /This hour|36°F|observed/i);
  }
});
