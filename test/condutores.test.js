import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openDb } from '../src/server/db.js';
import { driversData, saveDriverPhoto } from '../src/server/condutores.js';

// Cartrack fictícia: 2 condutores (um com foto), 3 chaves (atribuída, livre, perdida) e o histórico de cada chave
const FOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DRIVERS = [
  { driver_id: 'd1', first_name: 'Condutor', last_name: 'Fictício Um', status: 'Activo', phone_number: '+351 000 000 001', license_number: 'XX-0000001', license_valid_end: '2020-01-31', logo_image_base64: FOTO, groups: [{ group_id: 1, name: 'DELEGAÇÃO TESTE' }], email: 'nao@guardar.pt' },
  { driver_id: 'd2', first_name: 'Condutora', last_name: 'Fictícia Dois', status: 'Inactivo', phone_number: '', license_number: '', license_valid_end: null, logo_image_base64: '', groups: [] },
];
const TAGS = [
  { identification_tag_id: 't1', identification_tag: 'AA000001', status: 'ASSIGNED', first_seen_ts: '2026-01-01 00:00:00+00', assignment: { assignment_id: 'a2', driver_id: 'd1', driver_tag_description: '031', assigned_ts: '2026-10-30 08:00:00+00', unassigned_ts: null } },
  { identification_tag_id: 't2', identification_tag: 'AA000002', status: 'UNASSIGNED', assignment: null },
  { identification_tag_id: 't3', identification_tag: 'AA000003', status: 'LOST', assignment: null },
];
const HIST = {
  t1: [{ assignment_id: 'a2', driver_id: 'd1', first_name: 'Condutor', last_name: 'Fictício Um', driver_tag_description: '031', assigned_ts: '2026-10-30 08:00:00+00', unassigned_ts: null, lost: false },
    { assignment_id: 'a1', driver_id: 'd2', first_name: 'Condutora', last_name: 'Fictícia Dois', driver_tag_description: '031', assigned_ts: '2026-02-01 08:00:00+00', unassigned_ts: '2026-03-01 08:00:00+00', lost: false }],
  t2: [{ assignment_id: 'a3', driver_id: 'd2', first_name: 'Condutora', last_name: 'Fictícia Dois', driver_tag_description: '077', assigned_ts: '2026-04-01 08:00:00+00', unassigned_ts: '2026-05-01 08:00:00+00', lost: false }],
  t3: [{ assignment_id: 'a4', driver_id: 'd1', first_name: 'Condutor', last_name: 'Fictício Um', driver_tag_description: '090', assigned_ts: '2026-06-01 08:00:00+00', unassigned_ts: '2026-07-01 08:00:00+00', lost: true }],
};

test('condutores: cópia da Cartrack (campos mínimos), chaves, histórico no pedido seguinte e miniatura da foto', async () => {
  let calls = 0;
  const srv = http.createServer((req, res) => {
    calls++;
    const u = new URL(req.url, 'http://x'), page = Number(u.searchParams.get('page') ?? 1);
    let body = { data: [] };
    if (u.pathname === '/rest/drivers') body = { data: page === 1 ? DRIVERS : [], meta: { last_page: 1 } };
    else if (u.pathname === '/rest/drivers/tags') body = { data: TAGS, meta: { last_page: 1 } };
    else { const m = u.pathname.match(/^\/rest\/drivers\/tags\/(t\d)\/history$/); if (m) body = { data: HIST[m[1]] }; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { CARTRACK_URL: `http://127.0.0.1:${srv.address().port}/rest`, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' });
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-'));
    const db = await openDb(path.join(dir, 't.sqlite'));
    let r = await driversData(db);
    assert.equal(r.syncError, null);
    assert.equal(r.drivers.length, 2);
    const d1 = r.drivers.find((x) => x.id === 'd1');
    assert.deepEqual({ name: d1.name, active: d1.active, groups: d1.groups, licenseEnd: d1.licenseEnd, photoPending: d1.photoPending }, { name: 'Condutor Fictício Um', active: true, groups: ['DELEGAÇÃO TESTE'], licenseEnd: '2020-01-31', photoPending: true });
    assert.equal(r.drivers.find((x) => x.id === 'd2').active, false);
    assert.ok(!JSON.stringify(r).includes('nao@guardar.pt'), 'o email não é guardado');
    assert.deepEqual(r.tags.map((t) => `${t.tag} ${t.status}`), ['AA000001 ASSIGNED', 'AA000002 UNASSIGNED', 'AA000003 LOST']);
    assert.equal(r.tags[0].description, '031');
    // histórico: no mesmo pedido da cópia completa ou no seguinte (limite de tempo do Vercel)
    if (r.histPending) { assert.equal(r.histPending, 3); r = await driversData(db); }
    assert.equal(r.histPending, 0);
    assert.equal(r.history.length, 4);
    assert.equal(r.history.find((x) => x.tagId === 't3').lost, true);
    assert.equal(r.tags.find((t) => t.id === 't2').description, '077', 'chave livre fica com o n.º da última atribuição');
    // segundo pedido: nada mudou → não volta a pedir o histórico
    const before = calls; r = await driversData(db); assert.equal(calls, before, 'cópia recente: não chama a Cartrack');
    // miniatura: só JPEG pequeno e da foto atual
    const hash = (await db.get("SELECT photo_src FROM fleet_drivers WHERE driver_id='d1'")).photo_src;
    await assert.rejects(saveDriverPhoto(db, 'd1', { thumb: FOTO, hash }), /Miniatura inválida/);
    await assert.rejects(saveDriverPhoto(db, 'd1', { thumb: 'data:image/jpeg;base64,AAAA', hash: 'outra' }), /mudou/);
    await saveDriverPhoto(db, 'd1', { thumb: 'data:image/jpeg;base64,AAAA', hash });
    r = await driversData(db);
    assert.equal(r.drivers.find((x) => x.id === 'd1').photo, 'data:image/jpeg;base64,AAAA');
    assert.equal(r.drivers.find((x) => x.id === 'd1').photoPending, false);
  } finally {
    srv.close(); delete process.env.CARTRACK_URL; delete process.env.CARTRACK_USER; delete process.env.CARTRACK_KEY;
  }
});
