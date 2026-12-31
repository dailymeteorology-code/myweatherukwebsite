/* Which graphics are in force, and what the sheet makes of them (src/components/graphics/graphicForm.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeGraphics, detailsFrom, formOf, momentOf, newForm, progressOf, recordOf, ukInputAt } from '../src/components/graphics/graphicForm.js';

const NOW = Date.parse('2026-12-31T12:00:00Z');
const g = (id, o = {}) => ({ id, published: true, is_forecast: true, created_date: '2026-12-31T08:00:00Z', in_force_from: '2026-12-31T09:00', expires_at: '2027-01-01T06:00', ...o });
const ids = (rows, now = NOW) => activeGraphics(rows, now).map((i) => i.graphic.id);

test('times are the UK clock, in summer too', () => {
  assert.equal(momentOf('2026-12-31T09:00'), Date.parse('2026-12-31T09:00:00Z'));
  assert.equal(momentOf('2026-07-01T09:00'), Date.parse('2026-07-01T08:00:00Z'));
  assert.equal(momentOf('2026-07-01T09:00:00Z'), Date.parse('2026-07-01T09:00:00Z'));
  assert.equal(momentOf(''), null);
  assert.equal(ukInputAt(Date.parse('2026-07-01T08:00:00Z')), '2026-07-01T09:00');
});

test('only what is in force or coming up: not the ended, the archived, the unpublished, nor a saved drawing', () => {
  const rows = [g('on'), g('ended', { expires_at: '2026-12-31T11:59' }), g('put away', { is_archived: true }), g('draft', { published: false }),
    g('drawing', { graphic_tool_state: { tool: 'winter' } }), g('later', { in_force_from: '2026-12-31T18:00' }), g('open', { expires_at: null })];
  assert.deepEqual(new Set(ids(rows)), new Set(['on', 'later', 'open']));
  assert.deepEqual(activeGraphics(rows, NOW).filter((i) => i.soon).map((i) => i.graphic.id), ['later']);
});

test('an update stands in place of what it updates, which does not come back when the update ends', () => {
  const rows = [g('first', { expires_at: '2027-01-02T00:00' }), g('second', { parent_forecast_id: 'first', created_date: '2026-12-31T09:00:00Z' }), g('third', { parent_forecast_id: 'second', created_date: '2026-12-31T10:00:00Z' })];
  const [only, ...rest] = activeGraphics(rows, NOW);
  assert.equal(rest.length, 0);
  assert.equal(only.graphic.id, 'third');
  assert.deepEqual(only.earlier.map((x) => x.id), ['second', 'first']);
  assert.deepEqual(ids(rows, Date.parse('2027-01-01T12:00:00Z')), []);
  assert.deepEqual(ids(rows.map((x) => (x.id === 'third' ? { ...x, is_archived: true } : x))), []);
});

test('how far through its time a graphic is', () => {
  assert.equal(progressOf(g('a', { in_force_from: '2026-12-31T06:00', expires_at: '2026-12-31T18:00' }), NOW), 0.5);
  assert.equal(progressOf(g('a', { expires_at: null }), NOW), null);
});

test('what is filled in comes back as it was saved', () => {
  const saved = recordOf({ ...newForm(), title: 'Gales', image_url: '/uploads/a.png', weather_conditions: ['Wind'], impact_levels: ['Slight'], in_force_from: '2026-12-31T09:00', expires_at: '2027-01-01T06:00' });
  const f = formOf({ id: 'x', ...saved }, (l) => l);
  for (const k of ['title', 'image_url', 'in_force_from', 'expires_at']) assert.equal(f[k], saved[k], k);
  assert.deepEqual(f.weather_conditions, ['Wind']);
  assert.deepEqual(f.impact_levels, ['Slight']);
});

test('an earlier graphic gives its details, never its picture nor its times', () => {
  const old = g('old', { title: 'Old', image_url: '/uploads/old.png', weather_conditions: ['Snow'], impact_levels: ['Slight'] });
  const form = { ...newForm(), title: 'Mine', image_url: '/uploads/new.png', in_force_from: '2027-01-05T09:00', expires_at: '2027-01-06T09:00' };
  const f = detailsFrom(old, form, (l) => l);
  assert.equal(f.title, 'Mine');
  assert.equal(f.image_url, '/uploads/new.png');
  assert.equal(f.in_force_from, '2027-01-05T09:00');
  assert.deepEqual(f.weather_conditions, ['Snow']);
  assert.equal(detailsFrom(old, form, (l) => l, { times: true }).expires_at, '2027-01-01T06:00');
});
