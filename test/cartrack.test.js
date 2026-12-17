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
import { fillsIdle } from '../src/server/frota.js';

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
    if (req.headers.authorization === `Basic ${Buffer.from('FICT00001:falha-servico').toString('base64')}`) { res.writeHead(503); res.end('{}'); return; }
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
    assert.equal(r.status, 503); assert.match(r.json.error, /não está configurada/);
    Object.assign(process.env, { CARTRACK_URL: ct.url, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' });
    // outros perfis: a rota não existe
    assert.equal((await g('GET', '/api/frota')).status, 404);
    assert.equal((await d('GET', '/api/frota')).status, 404);
    r = await m('GET', '/api/frota');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(ct.seen.some((x) => x.url === '/rest/vehicles/status'));
    const [a, b] = r.json.vehicles;
    assert.deepEqual(a, { id: 101, plate: 'AA-00-AA', name: 'Carrinha 1', kind: 'van', model: 'Ford Tourneo Custom', type: 'Van', colour: 'Branco', tank: null, lat: 43.36, lng: -5.85, at: '2026-12-14 10:00:00+00:00', speed: 54, ignition: true, idling: false, bearing: 90, addr: 'Rua Fictícia 1, Oviedo' });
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
    // motivos legíveis: falha do serviço deles e falta de ligação
    process.env.CARTRACK_KEY = 'falha-servico'; resetFleetCache();
    r = await m('GET', '/api/frota');
    assert.equal(r.status, 502); assert.match(r.json.error, /falha no serviço deles \(erro 503\)/);
    process.env.CARTRACK_URL = 'http://127.0.0.1:9/rest'; resetFleetCache();
    r = await m('GET', '/api/frota');
    assert.equal(r.status, 502); assert.match(r.json.error, /Não foi possível ligar ao servidor da Cartrack/);
  } finally {
    server.close(); ct.srv.close(); resetFleetCache();
    for (const k of ['CARTRACK_URL', 'CARTRACK_USER', 'CARTRACK_KEY']) delete process.env[k];
  }
});

test('rastreio de viaturas: master e gestores; L/100 km de depósito a depósito, motoristas, viagens sem cartão, paradas +48 h, rota e cache por dia', async () => {
  const { server, login } = await boot();
  const ctTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + '+00';
  const now = Date.now(), H = 36e5;
  const t1 = now - 30 * H, t2 = now - 6 * H; // duas viagens da AA-00-AA; a BB-11-BB não anda há mais de 30 dias
  const trip = (id, start, driver) => ({ trip_id: id, vehicle_id: 101, registration: 'AA-00-AA', start_timestamp: ctTime(start), end_timestamp: ctTime(start + 2 * H),
    trip_duration_seconds: 7200, idle_time_seconds: 0, trip_distance: 200000, max_speed: 130, road_speeding_duration_seconds: 600,
    harsh_braking_events: 1, start_location: 'Rua FictÃ\u00adcia 1', end_location: 'Rua Fictícia 2',
    ...(driver ? { driver_id: 'D1', driver_name: 'Motorista', driver_surname: 'Fictício', identification_tag_id: 'T1' } : { driver_id: null, identification_tag_id: null }),
    start_coordinates: { latitude: 43.3, longitude: -5.8 }, end_coordinates: { latitude: 43.5, longitude: -5.6 } });
  const fills = [
    { vehicle_id: 101, registration: 'AA-00-AA', fill_amount_litres: 40, fill_timestamp: ctTime(t1 - H), fill_odometer: 100000000, accurate: true },
    { vehicle_id: 101, registration: 'AA-00-AA', fill_amount_litres: 30, fill_timestamp: ctTime(t2 + 3 * H), fill_odometer: 100400000, accurate: true },
  ];
  const ct = await fakeCartrack((req, res) => {
    const u = new URL(req.url, 'http://x'), q = (k) => new Date(u.searchParams.get(k)?.replace(' ', 'T') + 'Z');
    const inRange = (t) => { const d = new Date(t.replace(' ', 'T').replace('+00', 'Z')); return d >= q('start_timestamp') && d < q('end_timestamp'); };
    res.writeHead(200, { 'content-type': 'application/json' });
    if (u.pathname === '/rest/vehicles/status') return res.end(JSON.stringify(SAMPLE));
    if (u.pathname === '/rest/vehicles') return res.end(JSON.stringify({ data: [] }));
    if (u.pathname.startsWith('/rest/trips')) return res.end(JSON.stringify({ data: [trip(1, t1, true), trip(2, t2, false)].filter((t) => inRange(t.start_timestamp)), meta: { last_page: 1 } }));
    if (u.pathname === '/rest/fuel/fills') return res.end(JSON.stringify({ data: fills.filter((f) => inRange(f.fill_timestamp)) }));
    if (u.pathname === '/rest/vehicles/AA-00-AA/events') return res.end(JSON.stringify({ data: [
      { latitude: 43.3, longitude: -5.8, speed: 50, road_speed: 90, road_speeding: false, event_ts: ctTime(t2 + 60e3), driver_id: 'x' },
      { latitude: 43.4, longitude: -5.7, speed: 130, road_speed: 120, road_speeding: true, event_ts: ctTime(t2 + 120e3) },
      { latitude: 0, longitude: 0, speed: 0, event_ts: ctTime(t2 + 180e3) },
    ].filter((e) => inRange(e.event_ts)) }));
    res.end(JSON.stringify({ data: [] }));
  });
  Object.assign(process.env, { CARTRACK_URL: ct.url, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' }); resetFleetCache();
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt'), d = await login('d@t.pt');
    const qs = `from=${new Date(now - 7 * 24 * H).toISOString()}&to=${new Date(now).toISOString()}`;
    assert.equal((await d('GET', `/api/frota/resumo?${qs}`)).status, 404); // diretor (e outros perfis): não existe
    // cópia aos bocados (limite de tempo do Vercel): com orçamento 0 não copia nada e diz quantos dias faltam
    const part = await g('GET', `/api/frota/resumo?${qs}&budget=0`);
    assert.equal(part.status, 200); assert.ok(part.json.tripsPending >= 30, String(part.json.tripsPending));
    assert.equal((await g('GET', `/api/frota/resumo?${qs}`)).status, 200); // gestor vê (copia tudo)
    await fillsIdle(); // os abastecimentos copiam-se em segundo plano
    let r = await m('GET', `/api/frota/resumo?${qs}`);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.tripsPending, 0);
    const a = r.json.vehicles.find((v) => v.plate === 'AA-00-AA'), b = r.json.vehicles.find((v) => v.plate === 'BB-11-BB');
    assert.equal(a.km, 400); assert.equal(a.trips, 2); assert.equal(a.max, 130); assert.equal(a.avg, 100);
    assert.equal(a.litres, 70); assert.equal(a.fills, 2);
    assert.equal(a.l100, 7.5); // 30 L (depois do 1.º abastecimento) ÷ 400 km do conta-quilómetros
    assert.equal(a.overMin, 20); assert.equal(a.overPct, 8.3);
    assert.ok(a.stoppedH <= 5);
    assert.equal(b.stoppedH, null); assert.equal(b.km, 0); assert.equal(b.l100, null); // não andou nos últimos 30 dias
    // motoristas: só o nome do cartão; viagem sem cartão aparece à parte (com a viatura, para identificar quem a levou)
    assert.equal(r.json.drivers.length, 1);
    assert.deepEqual({ name: r.json.drivers[0].name, km: r.json.drivers[0].km, trips: r.json.drivers[0].trips, plates: r.json.drivers[0].plates }, { name: 'Motorista Fictício', km: 200, trips: 1, plates: ['AA-00-AA'] });
    assert.equal(r.json.noCard.total, 1); assert.equal(r.json.noCard.trips[0].plate, 'AA-00-AA'); assert.equal(r.json.noCard.trips[0].from, 'Rua Fictícia 1');
    assert.equal(a.noCard, 1); assert.equal(a.drivers, 1);
    assert.ok(!JSON.stringify(r.json).includes('"phone')); // nada além do nome
    // cache: dias fechados não se pedem de novo; o dia de hoje só depois de 15 min (ou com refresh=1)
    const tripsCalls = () => ct.seen.filter((x) => x.url.startsWith('/rest/trips')).length;
    const n1 = tripsCalls();
    await m('GET', `/api/frota/resumo?${qs}`);
    assert.equal(tripsCalls(), n1);
    await m('GET', `/api/frota/resumo?${qs}&refresh=1`);
    assert.ok(tripsCalls() > n1 && tripsCalls() <= n1 + 2); // só hoje (e ontem, se ainda não fechou)
    await fillsIdle();
    // período demasiado longo: erro claro
    assert.equal((await m('GET', `/api/frota/resumo?from=${new Date(now - 400 * 24 * H).toISOString()}&to=${new Date(now).toISOString()}`)).status, 422);
    // rota: viagens + pontos (sem 0,0), excesso marcado, moradas com acentos corrigidos, motorista por viagem
    const rq = `/api/frota/rota?plate=AA-00-AA&from=${new Date(t2 - H).toISOString()}&to=${new Date(now).toISOString()}`;
    r = await g('GET', rq);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.trips.length, 1); assert.equal(r.json.trips[0].from, 'Rua Fictícia 1'); assert.equal(r.json.trips[0].driver, null);
    assert.equal(r.json.points.length, 2); assert.deepEqual(r.json.points.map((p) => p[4]), [0, 1]);
    const ev = () => ct.seen.filter((x) => x.url.includes('/events')).length, e1 = ev();
    await g('GET', rq); assert.equal(ev(), e1); // pontos guardados: segundo clique não vai à Cartrack
    assert.equal((await d('GET', '/api/frota/rota?plate=AA-00-AA')).status, 404);
  } finally {
    await fillsIdle();
    server.close(); ct.srv.close(); resetFleetCache();
    for (const k of ['CARTRACK_URL', 'CARTRACK_USER', 'CARTRACK_KEY']) delete process.env[k];
  }
});
