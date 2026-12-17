import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { countryOf, fleetBorders } from '../src/server/frota.js';

test('fronteiras: país pela morada e viagens que mudam de país (resumo diário + pontas do período)', async () => {
  assert.equal(countryOf('Rua Fictícia 1, 4700-000 Braga, Portugal'), 'PT');
  assert.equal(countryOf('Calle Falsa 2, 33930 Langreo (Asturias), Spain'), 'ES');
  assert.equal(countryOf('Route Inventée, Perpignan, France'), 'FR');
  assert.equal(countryOf('Carrer Fictici, Andorra la Vella, Andorra'), 'AD');
  assert.equal(countryOf('Location Error'), null);
  assert.equal(countryOf(''), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-'));
  const db = await openDb(path.join(dir, 't.sqlite'));
  const trip = (id, start, plate, km, from, to, driver) => db.run('INSERT INTO fleet_trips(id, day, plate, start, end_at, km, from_addr, to_addr, driver_id, driver) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [id, start.slice(0, 10), plate, start, start, km, from, to, driver ? 'd1' : null, driver]);
  await trip(1, '2026-12-01T08:00:00.000Z', 'AA-00-AA', 250, 'X, Porto, Portugal', 'Y, Vigo, Spain', 'Condutor Fictício');
  await trip(2, '2026-12-02T08:00:00.000Z', 'AA-00-AA', 40, 'Y, Vigo, Spain', 'Z, Vigo, Spain', null);
  await trip(3, '2026-12-03T08:00:00.000Z', 'BB-11-BB', 300, 'W, Girona, Spain', 'V, Perpignan, France', null);
  await trip(4, '2026-12-04T08:00:00.000Z', 'BB-11-BB', 10, 'Location Error', 'V, Perpignan, France', null);
  await trip(5, '2026-12-05T23:30:00.000Z', 'BB-11-BB', 20, 'V, Perpignan, France', 'W, Girona, Spain', null); // ponta: depois do último dia inteiro
  for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) await db.run("INSERT INTO fleet_sync(kind, day, synced_at) VALUES ('trips', ?, '2026-12-10T00:00:00.000Z')", [d]);
  const q = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-05T23:59:00.000Z' };
  const r = await fleetBorders(db, q);
  assert.equal(r.trips, 5);
  assert.deepEqual(r.crossings.map((c) => `${c.plate} ${c.o}>${c.d}`), ['BB-11-BB FR>ES', 'BB-11-BB ES>FR', 'AA-00-AA PT>ES']); // mais recentes primeiro
  assert.equal(r.crossings[2].driver, 'Condutor Fictício');
  assert.equal(Number((await db.get('SELECT COUNT(*) n FROM fleet_day')).n), 4); // 4 dias inteiros resumidos (o dia 5 é ponta)
  assert.deepEqual(await fleetBorders(db, q), r); // segunda vez: igual, a partir do resumo guardado
});
