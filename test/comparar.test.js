import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { fleetCompare, fuelVat } from '../src/server/frota.js';

test('frota: comparação com o mês anterior só a partir da BD (km, sem motorista, combustível sem IVA)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-'));
  const db = await openDb(path.join(dir, 't.sqlite'));
  const trip = (id, day, plate, km, driver) => db.run('INSERT INTO fleet_trips(id, day, plate, start, km, driver_id, driver) VALUES (?,?,?,?,?,?,?)', [id, day, plate, `${day}T10:00:00.000Z`, km, driver, driver ? 'Motorista Teste' : null]);
  const sync = async (from, n) => { for (let i = 0; i < n; i++) { const d = new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10); await db.run("INSERT OR REPLACE INTO fleet_sync(kind, day, synced_at) VALUES ('trips', ?, ?)", [d, '2026-12-01T00:00:00.000Z']); } };
  await trip(1, '2026-10-05', 'ZZ-01-AA', 100, 'd1'); await trip(2, '2026-10-06', 'ZZ-01-AA', 100, null);
  await trip(3, '2026-11-05', 'ZZ-01-AA', 150, 'd1'); await trip(4, '2026-11-06', 'ZZ-02-BB', 50, 'd2'); await trip(5, '2026-11-07', 'ZZ-02-BB', 30, null);
  await sync('2026-10-01', 31); await sync('2026-11-01', 30);
  const tx = (op, at, amount, country) => db.run('INSERT INTO fuel_tx(op, label, at, litres, amount, country, imported_at) VALUES (?,?,?,?,?,?,?)', [op, 'FONSECA99', at, 10, amount, country, at]);
  await tx('a', '2026-10-10T08:00:00.000Z', 121, 'ESPAÑA'); await tx('b', '2026-11-10T08:00:00.000Z', 123, 'PORTUGAL'); await tx('c', '2026-11-11T08:00:00.000Z', 121, '-');
  const r = await fleetCompare(db, { from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', pfrom: '2026-10-01T00:00:00.000Z', pto: '2026-11-01T00:00:00.000Z' });
  assert.equal(r.cur.km, 230); assert.equal(r.prev.km, 200);
  assert.equal(r.cur.noCard, 1); assert.equal(r.cur.drivers, 2); assert.equal(r.cur.moved, 2);
  assert.equal(r.cur.tripsComplete, true); assert.equal(r.prev.tripsComplete, true);
  assert.equal(r.cur.fuel.net, 200); assert.equal(r.prev.fuel.net, 100); // 123/1,23 + 121/1,21 ; 121/1,21
  assert.equal(fuelVat('PORTUGAL'), 23); assert.equal(fuelVat('ESPAÑA'), 21);
  const s = await fleetCompare(db, { from: '2026-09-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z', pfrom: '2026-08-01T00:00:00.000Z', pto: '2026-09-01T00:00:00.000Z' });
  assert.equal(s.prev.tripsComplete, false); assert.equal(s.prev.fuel, null); // sem dados → sem comparação
});
