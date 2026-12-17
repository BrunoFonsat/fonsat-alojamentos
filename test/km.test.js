// Quilometragem: regras «X km em N dias» (janela móvel), alertas e «tratado» (a contagem recomeça). Cartrack simulada, dados fictícios.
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
import { fillsIdle } from '../src/server/frota.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';

test('quilometragem: regras configuráveis por master e gestores; alerta acima do limite; tratado com nota recomeça a contagem', async () => {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-km-')), 't.sqlite'));
  for (const [email, role] of [['m@t.pt', 'master'], ['g@t.pt', 'gestor'], ['d@t.pt', 'diretor']]) await upsertUser(db, { email, name: role, password: PW, role });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  };
  const ctTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + '+00';
  const now = Date.now(), D = 864e5;
  const TRIPS = [ // AA: 3 000 km nos últimos 20 dias; BB: 400 km
    { trip_id: 1, registration: 'AA-00-AA', start_timestamp: ctTime(now - 20 * D), trip_distance: 1000e3 },
    { trip_id: 2, registration: 'AA-00-AA', start_timestamp: ctTime(now - 10 * D), trip_distance: 1000e3 },
    { trip_id: 3, registration: 'AA-00-AA', start_timestamp: ctTime(now - 5 * D), trip_distance: 1000e3 },
    { trip_id: 4, registration: 'BB-11-BB', start_timestamp: ctTime(now - 3 * D), trip_distance: 400e3 },
  ];
  const ct = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); res.writeHead(200, { 'content-type': 'application/json' });
    if (u.pathname === '/rest/vehicles/status') return res.end(JSON.stringify({ data: [{ vehicle_id: 1, registration: 'AA-00-AA', location: {} }, { vehicle_id: 2, registration: 'BB-11-BB', location: {} }] }));
    if (u.pathname === '/rest/trips') {
      const a = new Date(u.searchParams.get('start_timestamp').replace(' ', 'T') + 'Z'), b = new Date(u.searchParams.get('end_timestamp').replace(' ', 'T') + 'Z');
      return res.end(JSON.stringify({ data: TRIPS.filter((t) => { const s = new Date(t.start_timestamp.replace(' ', 'T').replace('+00', 'Z')); return s >= a && s < b; }), meta: { last_page: 1 } }));
    }
    res.end(JSON.stringify({ data: [] }));
  });
  await new Promise((r) => ct.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { CARTRACK_URL: `http://127.0.0.1:${ct.address().port}/rest`, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' }); resetFleetCache();
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt'), d = await login('d@t.pt');
    assert.equal((await d('GET', '/api/frota/km')).status, 404);
    assert.equal((await g('POST', '/api/frota/km/regras', { km: 50, days: 30 })).status, 422);
    assert.equal((await g('POST', '/api/frota/km/regras', { km: 5000, days: 200 })).status, 422);
    assert.equal((await g('POST', '/api/frota/km/regras', { km: 2000, days: 30 })).status, 200); // gestor também configura
    assert.equal((await m('POST', '/api/frota/km/regras', { km: 5000, days: 60 })).status, 200);
    let r = await g('GET', '/api/frota/km');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.rules.length, 2);
    assert.equal(r.json.alerts.length, 1);
    const a = r.json.alerts[0];
    assert.deepEqual({ plate: a.plate, limit: a.limit, days: a.days, km: a.km }, { plate: 'AA-00-AA', limit: 2000, days: 30, km: 3000 });
    assert.equal(r.json.vehicles.find((v) => v.plate === 'BB-11-BB').km30, 400);
    // tratar exige nota; depois a contagem dessa regra para essa viatura recomeça
    assert.equal((await g('POST', '/api/frota/km/tratar', { plate: 'AA-00-AA', rule: a.rule, km: a.km, note: '' })).status, 422);
    assert.equal((await g('POST', '/api/frota/km/tratar', { plate: 'AA-00-AA', rule: a.rule, km: a.km, note: 'Trocada para obra mais perto (fictícia)' })).status, 200);
    r = await g('GET', '/api/frota/km');
    assert.equal(r.json.alerts.length, 0);
    assert.equal(r.json.handled[0].note, 'Trocada para obra mais perto (fictícia)');
    // desativar a regra: deixa de contar
    const rule = r.json.rules.find((x) => x.km === 2000);
    assert.equal((await m('POST', '/api/frota/km/regras', { id: rule.id, km: 2000, days: 30, active: false })).status, 200);
    r = await m('GET', '/api/frota/km');
    assert.equal(r.json.rules.find((x) => x.id === rule.id).active, 0);
    assert.equal((await m('POST', '/api/frota/km/regras/apagar', { id: rule.id })).status, 200);
    assert.equal((await m('GET', '/api/frota/km')).json.rules.length, 1);

    // catálogo de alertas (Configurações › Alertas): valores por defeito, validação, gravação e uso no resumo
    assert.equal((await d('GET', '/api/frota/alertas/config')).status, 404);
    let c = await g('GET', '/api/frota/alertas/config');
    assert.equal(c.status, 200);
    assert.deepEqual({ on: c.json.types.velocidade.on, kmh: c.json.types.velocidade.params.kmh }, { on: true, kmh: 140 });
    assert.equal(c.json.types.fora_horas.on, false);
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'velocidade', params: { kmh: 20 } })).status, 422);
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'fora_horas', params: { windows: [{ days: [1], from: '25:00', to: '06:00' }] } })).status, 422);
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'fora_horas', params: { windows: [{ days: [], from: '22:00', to: '06:00' }] } })).status, 422); // sem dias
    assert.equal(c.json.types.fora_horas.params.windows.length, 2); // por defeito: noite + fim de semana
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'inventado', params: {} })).status, 404);
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'velocidade', on: false, params: { kmh: 160 } })).status, 200);
    assert.equal((await m('POST', '/api/frota/alertas/config', { key: 'parada', params: { h: 72 } })).status, 200);
    assert.equal((await m('POST', '/api/frota/alertas/config', { key: 'fora_horas', on: true, params: { windows: [{ name: 'Sempre', days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00' }, { days: [8, 3], from: '10:00', to: '09:00' }] } })).status, 200);
    c = await m('GET', '/api/frota/alertas/config');
    assert.deepEqual({ on: c.json.types.velocidade.on, kmh: c.json.types.velocidade.params.kmh, by: c.json.types.velocidade.by }, { on: false, kmh: 160, by: 'gestor' });
    const s = await g('GET', `/api/frota/resumo?from=${encodeURIComponent(new Date(now - 30 * D).toISOString())}`);
    assert.equal(s.status, 200, JSON.stringify(s.json));
    assert.equal(s.json.stopH, 72); assert.equal(s.json.alertCfg.velocidade.params.kmh, 160);
    const aa = s.json.vehicles.find((v) => v.plate === 'AA-00-AA');
    assert.equal(aa.night, 3); // intervalo 00:00–23:59: todas as viagens contam como «fora de horas»
    assert.equal(aa.offW[0][0], 3); // janela «Sempre» (dia inteiro, todos os dias)
    assert.equal(s.json.offTrips.trips.filter((t) => t.plate === 'AA-00-AA').length, 3); assert.equal(s.json.offTrips.total, s.json.vehicles.reduce((n, v) => n + v.night, 0)); assert.ok(s.json.offTrips.trips.every((t) => t.w.includes(0)));
  } finally {
    await fillsIdle();
    server.close(); ct.close(); resetFleetCache();
    for (const k of ['CARTRACK_URL', 'CARTRACK_USER', 'CARTRACK_KEY']) delete process.env[k];
  }
});
