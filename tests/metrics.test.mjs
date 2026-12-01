import assert from 'node:assert/strict';
import test from 'node:test';
import { priceForFuel, readRefuel, readingsFrom, summarize } from '../metrics.js';

function draft(fields) {
  const values = new FormData();
  for (const [name, value] of Object.entries({
    filled_on: '2026-03-20',
    fuel_type: 'sp95-e10',
    total_eur: '65,20',
    full_tank: 'on',
    ...fields,
  })) values.set(name, value);
  return values;
}

function saved(id, date, fields = {}) {
  return {
    ...readRefuel(draft({ filled_on: date, ...fields }), id, '2026-12-01'),
    created_at: date + 'T09:30:00Z',
  };
}

test('accepts a comma decimal and derives volume or price from the ticket', () => {
  const byPrice = readRefuel(draft({ price_per_liter_eur: '1,630' }), 'one', '2026-12-01');
  assert.equal(byPrice.total_cents, 6_520);
  assert.equal(byPrice.volume_ml, 40_000);
  const byVolume = readRefuel(draft({ liters: '40' }), 'two', '2026-12-01');
  assert.equal(byVolume.price_millis_per_liter, 1_630);
  assert.throws(() => readRefuel(draft({ liters: '45', price_per_liter_eur: '1,630' }), 'three', '2026-12-01'), /ticket/);
});

test('does not infer consumption across a partial fill or for the first fill', () => {
  const first = saved('one', '2026-01-02', { liters: '40', distance_km: '500' });
  const partial = { ...saved('two', '2026-01-08', { liters: '20', distance_km: '200' }), is_full: false };
  const full = saved('three', '2026-01-18', { liters: '40', distance_km: '400' });
  const next = saved('four', '2026-02-05', { liters: '40', distance_km: '625' });
  const rows = readingsFrom([next, partial, first, full]);
  assert.deepEqual(rows.map(row => row.consumption), [null, null, null, 6.4]);
});

test('uses direct readings and does not infer a trip across incompatible fuels', () => {
  const gasoline = saved('one', '2026-01-01', { liters: '40' });
  const diesel = saved('two', '2026-01-15', { fuel_type: 'gazole', liters: '45', distance_km: '750' });
  const measured = saved('three', '2026-01-29', { fuel_type: 'gazole', liters: '38', distance_km: '650', consumption_l_per_100km: '5,10' });
  const rows = readingsFrom([gasoline, diesel, measured]);
  assert.equal(rows[1].consumption, null);
  assert.equal(rows[2].consumption, 5.1);
  assert.equal(rows[2].source, 'counter');
});

test('weights comparable measurements by kilometers or by liters', () => {
  const rows = readingsFrom([
    saved('one', '2026-05-01', { total_eur: '50', liters: '25', distance_km: '500', consumption_l_per_100km: '5' }),
    saved('two', '2026-05-10', { total_eur: '90', liters: '50', distance_km: '1000', consumption_l_per_100km: '7' }),
    saved('three', '2026-05-20', { fuel_type: 'gazole', total_eur: '60', liters: '40' }),
  ]);
  assert.equal(priceForFuel(rows, 'sp95-e10'), 140 / 75);
  assert.equal(priceForFuel(rows, 'gazole'), 1.5);
  assert.equal(summarize(rows).consumption, (5 * 500 + 7 * 1000) / 1500);
  assert.equal(summarize(rows).cents, 20_000);
});
