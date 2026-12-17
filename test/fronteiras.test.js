import test from 'node:test';
import assert from 'node:assert/strict';
import { countryOf, fleetBorders } from '../src/server/frota.js';

test('fronteiras: país pela morada e viagens que mudam de país', async () => {
  assert.equal(countryOf('Rua Fictícia 1, 4700-000 Braga, Portugal'), 'PT');
  assert.equal(countryOf('Calle Falsa 2, 33930 Langreo (Asturias), Spain'), 'ES');
  assert.equal(countryOf('Route Inventée, Perpignan, France'), 'FR');
  assert.equal(countryOf('Carrer Fictici, Andorra la Vella, Andorra'), 'AD');
  assert.equal(countryOf('Location Error'), null);
  assert.equal(countryOf(''), null);
  const rows = [
    { id: 1, plate: 'AA-00-AA', start: '2026-12-01T08:00:00Z', end_at: '2026-12-01T11:00:00Z', km: 250, from_addr: 'X, Porto, Portugal', to_addr: 'Y, Vigo, Spain', driver: 'Condutor Fictício' },
    { id: 2, plate: 'AA-00-AA', start: '2026-12-02T08:00:00Z', end_at: '2026-12-02T09:00:00Z', km: 40, from_addr: 'Y, Vigo, Spain', to_addr: 'Z, Vigo, Spain', driver: null },
    { id: 3, plate: 'BB-11-BB', start: '2026-12-03T08:00:00Z', end_at: '2026-12-03T12:00:00Z', km: 300, from_addr: 'W, Girona, Spain', to_addr: 'V, Perpignan, France', driver: null },
    { id: 4, plate: 'BB-11-BB', start: '2026-12-04T08:00:00Z', end_at: '2026-12-04T09:00:00Z', km: 10, from_addr: 'Location Error', to_addr: 'V, Perpignan, France', driver: null },
  ];
  const db = { all: async () => rows };
  const r = await fleetBorders(db, { from: '2026-12-01T00:00:00Z', to: '2026-12-10T00:00:00Z' });
  assert.equal(r.trips, 4);
  assert.deepEqual(r.crossings.map((c) => `${c.plate} ${c.o}>${c.d}`), ['BB-11-BB ES>FR', 'AA-00-AA PT>ES']); // mais recentes primeiro
  assert.equal(r.crossings[1].driver, 'Condutor Fictício');
});
