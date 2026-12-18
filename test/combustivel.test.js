// Combustível: extrato Cepsa (ficheiro fictício gerado aqui) × abastecimentos da centralina (Cartrack simulada).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';
import { resetFleetCache } from '../src/server/cartrack.js';
import { fillsIdle } from '../src/server/frota.js';
import { stationTime, fuelOf, cardKind } from '../src/server/combustivel.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';

test('combustível: hora do posto → UTC (Espanha/Portugal, com mudança de hora); produtos; tipos de cartão', () => {
  assert.equal(stationTime('10/10/2026 10:00:00', 'ESPAÑA'), '2026-10-10T08:00:00.000Z'); // verão: UTC+2
  assert.equal(stationTime('31/10/2026 23:08:01', 'ESPAÑA'), '2026-10-31T22:08:01.000Z'); // inverno: UTC+1
  assert.equal(stationTime('01/10/2026 10:00:00', 'PORTUGAL'), '2026-10-01T09:00:00.000Z');
  assert.equal(stationTime('lixo', 'ESPAÑA'), null);
  assert.deepEqual(['DIESEL STAR', 'DIESEL OPTIM', 'GASOLINA 95', 'OPTIMA 98', 'ECOBLUE', 'G.ECOBLUE 5'].map(fuelOf), ['gasoleo', 'gasoleo', 'gasolina', 'gasolina', 'adblue', 'adblue']);
  assert.deepEqual(['AA-00-AA', 'FONSECA01', '515798002A', '1234-BCD'].map(cardKind), ['matricula', 'generico', 'administrativo', 'matricula']);
});

async function cepsaFile(rows) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('data');
  ws.addRow(['Relatório fictício']); ws.addRow([]);
  ws.addRow(['Cartão', 'Descrição', 'Matricula', 'Nivel', 'Lugar', 'Local', 'Fatura', 'Data e hora', 'Quilômetros', 'Nº Operação', 'Conceito', 'Litros / Unidades', 'Montante Operação', '% IMPOSTO', 'Moeda']);
  for (const r of rows) ws.addRow([r.card ?? '7000000000001234', 'Nome Fictício', r.label, 'Empresa Fictícia', r.place ?? 'E.S. FICTÍCIA', 'ESPAÑA', 'F1', r.at, '0000000', r.op, r.product ?? 'DIESEL STAR', r.litres, r.litres * 1.6, '21', 'EUR']);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

test('combustível: importar (sem duplicar), conciliar com a Cartrack, alertas, sugestão e associação de cartões genéricos; só master e gestores', async () => {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-fu-')), 't.sqlite'));
  await upsertUser(db, { email: 'm@t.pt', name: 'Master', password: PW, role: 'master' });
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  await upsertUser(db, { email: 'd@t.pt', name: 'Diretor', password: PW, role: 'diretor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  };
  // Cartrack simulada: 1 viatura (depósito 50 L) e os abastecimentos detetados pela centralina
  const FILLS = [
    { registration: 'AA-00-AA', fill_amount_litres: 40, fill_timestamp: '2026-10-10 08:30:00+00', accurate: true },  // confere com a transação das 10:00 (Madrid)
    { registration: 'AA-00-AA', fill_amount_litres: 30, fill_timestamp: '2026-10-12 08:10:00+00', accurate: true },  // FONSECA01
    { registration: 'AA-00-AA', fill_amount_litres: 31, fill_timestamp: '2026-10-14 08:05:00+00', accurate: true },  // FONSECA01
    { registration: 'AA-00-AA', fill_amount_litres: 20, fill_timestamp: '2026-10-16 08:00:00+00', accurate: true },  // 35 L no extrato → litros a mais
    { registration: 'AA-00-AA', fill_amount_litres: 40, fill_timestamp: '2026-10-18 08:00:00+00', accurate: true },
    { registration: 'AA-00-AA', fill_amount_litres: 40, fill_timestamp: '2026-10-19 08:00:00+00', accurate: true },
  ];
  const ct = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); res.writeHead(200, { 'content-type': 'application/json' });
    if (u.pathname === '/rest/vehicles/status') return res.end(JSON.stringify({ data: [{ vehicle_id: 1, registration: 'AA-00-AA', vehicle_name: 'Carrinha', location: {} }] }));
    if (u.pathname === '/rest/vehicles') return res.end(JSON.stringify({ data: [{ vehicle_id: 1, manufacturer: 'Ford', model: 'Transit', fuel_capacity: 50 }] }));
    if (u.pathname === '/rest/fuel/fills') {
      const a = new Date(u.searchParams.get('start_timestamp').replace(' ', 'T') + 'Z'), b = new Date(u.searchParams.get('end_timestamp').replace(' ', 'T') + 'Z');
      return res.end(JSON.stringify({ data: FILLS.filter((f) => { const t = new Date(f.fill_timestamp.replace(' ', 'T').replace('+00', 'Z')); return t >= a && t < b; }) }));
    }
    res.end(JSON.stringify({ data: [] }));
  });
  await new Promise((r) => ct.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { CARTRACK_URL: `http://127.0.0.1:${ct.address().port}/rest`, CARTRACK_USER: 'FICT00001', CARTRACK_KEY: 'chave-ficticia' }); resetFleetCache();
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt'), d = await login('d@t.pt');
    const file = await cepsaFile([
      { op: 'OP1', label: 'AA-00-AA', at: '10/10/2026 10:00:00', litres: 40 },                       // confere
      { op: 'OP2', label: 'AA-00-AA', at: '11/10/2026 10:00:00', litres: 45 },                       // sem abastecimento detetado
      { op: 'OP3', label: 'FONSECA01', at: '12/10/2026 10:00:00', litres: 30 },                      // por associar (sugere AA-00-AA)
      { op: 'OP4', label: 'FONSECA01', at: '14/10/2026 10:00:00', litres: 30 },
      { op: 'OP5', label: 'AA-00-AA', at: '16/10/2026 10:00:00', litres: 35 },                       // litros a mais (20 detetados)
      { op: 'OP6', label: 'AA-00-AA', at: '17/10/2026 10:00:00', litres: 60 },                       // mais do que o depósito + sem abastecimento
      { op: 'OP7', label: 'AA-00-AA', at: '18/10/2026 10:00:00', litres: 40 },
      { op: 'OP8', label: 'AA-00-AA', at: '19/10/2026 10:00:00', litres: 40, product: 'GASOLINA 95' }, // combustível diferente do habitual
      { op: 'OP9', label: 'AA-00-AA', at: '19/10/2026 10:05:00', litres: 2, product: 'ECOBLUE' },      // AdBlue: junta-se e não conta
      { op: 'OP10', label: '515798002A', at: '20/10/2026 10:00:00', litres: 20 },                    // administrativo
    ]);
    assert.ok([403, 404].includes((await d('POST', '/api/frota/combustivel/importar', { file, name: 'f.xlsx' })).status)); // diretor: só leitura e sem acesso
    let r = await g('POST', '/api/frota/combustivel/importar', { file, name: 'transacciones-cepsa-ficticio.xlsx' });
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.added, 10);
    r = await m('POST', '/api/frota/combustivel/importar', { file, name: 'de novo.xlsx' });
    assert.equal(r.json.added, 0); assert.equal(r.json.repeated, 10); // não duplica
    assert.equal((await m('POST', '/api/frota/combustivel/importar', { file: Buffer.from('não é excel').toString('base64') })).status, 422);
    // do cartão guarda-se só o rótulo e os 4 últimos dígitos; a «Descrição» (pode ter nomes) não
    const raw = JSON.stringify(await db.all('SELECT * FROM fuel_tx'));
    assert.ok(!raw.includes('7000000000001234') && raw.includes('"1234"') && !raw.includes('Nome Fictício'));

    const q = '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z';
    await g('GET', q); await fillsIdle(); // copia os abastecimentos da centralina
    r = await g('GET', q);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const at = (day) => r.json.rows.find((x) => x.at.startsWith(`2026-10-${day}`));
    assert.equal(at('10').status, 'ok'); assert.equal(at('10').detected, 40);
    assert.deepEqual(at('11').reasons, ['sem_abastecimento']);
    assert.equal(at('12').status, 'por_associar');
    assert.deepEqual(at('16').reasons, ['litros_a_mais']);
    assert.ok(at('17').reasons.includes('acima_deposito') && at('17').reasons.includes('sem_abastecimento'));
    assert.deepEqual(at('19').reasons, ['combustivel_errado']); assert.equal(at('19').litres, 40); assert.equal(at('19').adblue, 2);
    assert.equal(at('20').kind, 'administrativo'); assert.equal(at('20').status, 'por_associar');
    // € dos alertas (botão ℹ): valor pago do extrato; fuelAmount sem AdBlue (base do preço por litro das estimativas)
    assert.equal(at('11').amount, 72); assert.equal(at('11').fuelAmount, 72); assert.equal(at('11').noAmount, false);
    assert.equal(at('19').amount, 67.2); assert.equal(at('19').fuelAmount, 64);
    assert.equal(at('11').other, undefined); // nenhuma outra viatura abasteceu à mesma hora
    assert.equal(typeof r.json.params.sensorPct, 'number');
    const s = r.json.suggestions.find((x) => x.label === 'FONSECA01');
    assert.deepEqual({ plate: s.plate, hits: s.hits, of: s.of, since: s.since }, { plate: 'AA-00-AA', hits: 2, of: 2, since: '2026-10-12' });
    // associar o genérico à viatura a partir de 12/10: as transações passam a ser conferidas
    assert.equal((await m('POST', '/api/frota/combustivel/cartao', { label: 'FONSECA01', type: 'frota', plate: 'AA-00-AA', since: '2026-10-12' })).status, 200);
    r = await g('GET', q);
    assert.deepEqual(r.json.rows.filter((x) => x.label === 'FONSECA01').map((x) => x.status), ['ok', 'ok']);
    // trocar o cartão de carro a 13/10: a de 12/10 continua com a viatura antiga, a de 14/10 passa a «carro de funcionário»
    await m('POST', '/api/frota/combustivel/cartao', { label: 'FONSECA01', type: 'funcionario', plate: '00-XX-00', since: '2026-10-13' });
    r = await g('GET', q);
    assert.deepEqual(r.json.rows.filter((x) => x.label === 'FONSECA01').map((x) => x.status), ['ok', 'sem_cartrack']);
    const card = r.json.cards.find((c) => c.label === 'FONSECA01');
    assert.equal(card.links.length, 2); assert.equal(card.current.type, 'funcionario');
    assert.equal((await m('POST', '/api/frota/combustivel/cartao', { label: 'NAOEXISTE', type: 'frota', plate: 'X', since: '2026-10-01' })).status, 404);
    assert.equal((await m('POST', '/api/frota/combustivel/cartao', { label: 'FONSECA01', type: 'frota', plate: '', since: '2026-10-01' })).status, 422);
    assert.equal((await d('GET', q)).status, 404);
    // combustível de cada viatura (Configurações da frota): sugestão dos extratos; o configurado manda no «combustível errado»
    assert.equal((await d('GET', '/api/frota/combustivel/tipos')).status, 404);
    let tp = await g('GET', '/api/frota/combustivel/tipos');
    assert.equal(tp.status, 200, JSON.stringify(tp.json));
    assert.deepEqual((({ plate, fuel, suggestion, tank }) => ({ plate, fuel, suggestion, tank }))(tp.json.vehicles[0]), { plate: 'AA-00-AA', fuel: null, suggestion: 'gasoleo', tank: 50 });
    assert.equal((await g('POST', '/api/frota/combustivel/tipos', { plate: 'AA-00-AA', fuel: 'hidrogenio' })).status, 422);
    assert.equal(at('10').tank, 50); assert.equal(at('19').habitualSource, 'extrato');
    assert.equal((await g('POST', '/api/frota/combustivel/tipos', { items: [{ plate: 'AA-00-AA', fuel: 'gasolina' }] })).status, 200);
    tp = await m('GET', '/api/frota/combustivel/tipos');
    assert.equal(tp.json.vehicles[0].fuel, 'gasolina'); assert.equal(tp.json.vehicles[0].by, 'Gestor');
    r = await g('GET', q);
    assert.ok(!at('19').reasons.includes('combustivel_errado'));
    assert.ok(at('10').reasons.includes('combustivel_errado')); assert.equal(at('10').habitualSource, 'config'); assert.equal(at('10').fuelType, 'gasolina');
    assert.equal((await g('POST', '/api/frota/combustivel/tipos', { plate: 'AA-00-AA', fuel: '' })).status, 200); // apagar volta à sugestão
    assert.equal((await g('GET', '/api/frota/combustivel/tipos')).json.vehicles[0].fuel, null);
  } finally {
    await fillsIdle();
    server.close(); ct.close(); resetFleetCache();
    for (const k of ['CARTRACK_URL', 'CARTRACK_USER', 'CARTRACK_KEY']) delete process.env[k];
  }
});

test('combustível: cartões administrativos «515798002-» (sem letra no extrato) separados pelos 4 últimos dígitos; letra definida à mão; migração dos já importados', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-fa-')), file0 = path.join(dir, 't.sqlite');
  let db = await openDb(file0);
  // importação antiga: os 5 cartões ficavam num só rótulo «515798002»
  await db.run("INSERT INTO fuel_tx(op, label, last4, at, place, country, product, litres, amount, km, imported_at) VALUES ('V1','515798002','9999','2026-10-02T10:00:00.000Z','P','ESPAÑA','DIESEL STAR',30,45,NULL,'2026-11-01T00:00:00.000Z')");
  await db.run("INSERT INTO fuel_cards(label, kind) VALUES ('515798002','matricula')");
  db = await openDb(file0); // ao reabrir migra
  assert.equal((await db.get("SELECT label FROM fuel_tx WHERE op='V1'")).label, '515798002-9999');
  assert.deepEqual(await db.all('SELECT label, kind FROM fuel_cards'), [{ label: '515798002-9999', kind: 'administrativo' }]);
  assert.equal(cardKind('515798002-0433'), 'administrativo'); assert.equal(cardKind('515798002A'), 'administrativo'); assert.equal(cardKind('4192-HHB'), 'matricula');

  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'g@t.pt', password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    const g = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
    const file = await cepsaFile([
      { op: 'A1', label: '515798002-', card: '7000000000400433', at: '05/10/2026 10:00:00', litres: 40 },
      { op: 'A2', label: '515798002-', card: '7000000000402827', at: '06/10/2026 10:00:00', litres: 35 },
      { op: 'A3', label: '515798002-', card: '7000000000400433', at: '07/10/2026 10:00:00', litres: 20 },
      { op: 'A4', label: 'FONSECA77', at: '08/10/2026 10:00:00', litres: 30 },
    ]);
    assert.equal((await g('POST', '/api/frota/combustivel/importar', { file })).json.added, 4);
    const r = await g('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z');
    const admin = r.json.cards.filter((c) => c.kind === 'administrativo').map((c) => [c.label, c.n]).sort();
    assert.deepEqual(admin, [['515798002-0433', 2], ['515798002-2827', 1], ['515798002-9999', 1]]);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao/nome', { label: '515798002-0433', alias: 'a' })).status, 200);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao/nome', { label: '515798002-2827', alias: 'A' })).status, 409); // letra repetida
    assert.equal((await g('POST', '/api/frota/combustivel/cartao/nome', { label: 'NAOEXISTE', alias: 'B' })).status, 404);
    const r2 = await g('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z');
    assert.equal(r2.json.cards.find((c) => c.label === '515798002-0433').alias, 'A');
    assert.equal((await g('POST', '/api/frota/combustivel/cartao/nome', { label: '515798002-2827', alias: '515798002 - c' })).status, 200);
    assert.equal((await g('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z')).json.cards.find((c) => c.label === '515798002-2827').alias, 'C');
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-0433', type: 'frota', plate: '00-AA-00', since: '2026-10-01' })).status, 200);
    const r3 = await g('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z');
    assert.equal(r3.json.cards.find((c) => c.label === '515798002-0433').current.plate, '00-AA-00');
    // pessoa: só nos administrativos; carro, pessoa ou os dois
    const wid = Number((await db.run("INSERT INTO workers(name) VALUES ('Pessoa Fictícia')")).lastInsertRowid);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-2827', type: 'nenhum', since: '2026-10-01', worker_id: wid })).status, 200);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-0433', type: 'frota', plate: '00-AA-00', since: '2026-10-06', worker_id: wid })).status, 200);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-9999', type: 'nenhum', since: '2026-10-01', worker_id: 999999 })).status, 422);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: 'FONSECA77', type: 'nenhum', since: '2026-10-01', worker_id: wid })).status, 422);
    const r4 = (await g('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z')).json;
    const a2 = r4.rows.find((r) => r.label === '515798002-2827');
    assert.equal(a2.status, 'so_pessoa'); assert.equal(a2.person, 'Pessoa Fictícia'); assert.equal(a2.plate, null);
    const a3 = r4.rows.filter((r) => r.label === '515798002-0433');
    assert.deepEqual(a3.map((r) => [r.plate, r.person]), [['00-AA-00', null], ['00-AA-00', 'Pessoa Fictícia']]); // 05/10 antes da pessoa, 07/10 depois
    assert.equal(r4.cards.find((c) => c.label === '515798002-0433').current.person, 'Pessoa Fictícia');
  } finally { server.close(); }
});
