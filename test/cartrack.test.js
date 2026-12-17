// Viaturas Cartrack (só master, em afinação): servidor Cartrack simulado com dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';
import { resetFleetCache } from '../src/server/cartrack.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';

async function boot() {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-ct-')), 't.sqlite'));
  await upsertUser(db, { email: 'm@t.pt', name: 'Master', password: PW, role: 'master' });
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  await upsertUser(db, { email: 'd@t.pt', name: 'Diretor', password: PW, role: 'diretor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf } }); return { status: r.status, json: await r.json() }; };
  };
  return { server, login };
}

/** Cartrack falsa: responde como GET /rest/vehicles/status (formato da documentação). */
async function fakeCartrack(handler) {
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push({ url: req.url, auth: req.headers.authorization }); handler(req, res); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, seen, url: `http://127.0.0.1:${srv.address().port}/rest` };
}
const SAMPLE = { data: [
  { vehicle_id: 101, registration: 'AA-00-AA', vehicle_name: 'Carrinha 1', event_ts: '2026-12-14 10:00:00+00', speed: 54, ignition: true, idling: false, bearing: 90,
    location: { updated: '2026-12-14 10:00:00+00:00', latitude: 43.36, longitude: -5.85, position_description: 'Rua Fictícia 1, Oviedo' },
    driver: { driver_id: 'x', first_name: 'Nome', last_name: 'Fictício', phone_number: '000' }, last_identification_tag_id: 'tag' },
  { vehicle_id: 102, registration: 'BB-11-BB', vehicle_name: null, ignition: false, location: { latitude: null, longitude: null } },
] };

test('frota Cartrack: só o master; campos mínimos (sem condutor); credenciais no servidor; erros explicados', async () => {
  const { server, login } = await boot();
  const ct = await fakeCartrack((req, res) => {
    if (req.headers.authorization !== `Basic ${Buffer.from('FICT00001:chave-ficticia').toString('base64')}`) { res.writeHead(401); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.startsWith('/rest/vehicles?')) { res.end(JSON.stringify({ data: [{ vehicle_id: 101, manufacturer: 'Ford', model: 'Tourneo Custom', vehicle_type: 'Van', colour: 'Branco' }, { vehicle_id: 102, manufacturer: 'Renault', model: 'Clio', vehicle_type: 'Car' }] })); return; }
    res.end(JSON.stringify(SAMPLE));
  });
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt'), d = await login('d@t.pt');
    // sem configuração: explica o que falta
    delete process.env.CARTRACK_USER; delete process.env.CARTRACK_KEY; resetFleetCache();
    let r = await m('GET', '/api/frota');
    assert.equal(r.status, 503); assert.match(r.json.error, /CARTRACK_USER/);
    Object.assign(process.env, { CARTRACK_URL: ct.url, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' });
    // outros perfis: a rota não existe
    assert.equal((await g('GET', '/api/frota')).status, 404);
    assert.equal((await d('GET', '/api/frota')).status, 404);
    r = await m('GET', '/api/frota');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(ct.seen.some((x) => x.url === '/rest/vehicles/status'));
    const [a, b] = r.json.vehicles;
    assert.deepEqual(a, { id: 101, plate: 'AA-00-AA', name: 'Carrinha 1', kind: 'van', model: 'Ford Tourneo Custom', type: 'Van', colour: 'Branco', lat: 43.36, lng: -5.85, at: '2026-12-14 10:00:00+00:00', speed: 54, ignition: true, idling: false, bearing: 90, addr: 'Rua Fictícia 1, Oviedo' });
    assert.equal(b.lat, null); assert.equal(b.kind, 'car'); assert.equal(b.model, 'Renault Clio');
    assert.ok(!JSON.stringify(r.json).includes('Fictício') && !JSON.stringify(r.json).includes('tag')); // RGPD: sem condutor
    // guarda 8 s: o segundo pedido logo a seguir não volta à Cartrack
    const n = ct.seen.length;
    assert.equal((await m('GET', '/api/frota')).json.cached, true);
    assert.equal(ct.seen.length, n);
    // lista manual: força carrinha pela matrícula (com ou sem hífens)
    process.env.CARTRACK_VANS = 'bb11bb'; resetFleetCache();
    assert.equal((await m('GET', '/api/frota')).json.vehicles[1].kind, 'van');
    delete process.env.CARTRACK_VANS;
    // chave errada: mensagem clara
    process.env.CARTRACK_KEY = 'errada'; resetFleetCache();
    r = await m('GET', '/api/frota');
    assert.equal(r.status, 502); assert.match(r.json.error, /recusou/);
  } finally {
    server.close(); ct.srv.close(); resetFleetCache();
    for (const k of ['CARTRACK_URL', 'CARTRACK_USER', 'CARTRACK_KEY']) delete process.env[k];
  }
});
