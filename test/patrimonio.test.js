// Património, investimentos e carências: gestor e coordenador registam; corrigir/transferir/abater/anular pede o código ao coordenador;
// o diretor e o administrativo só veem; nada se apaga (histórico).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser, setAuthCode } from '../src/server/auth.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!', CODE = 'codigo-teste-1';
async function boot() {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-p-')), 't.sqlite'));
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  await upsertUser(db, { email: 'c@t.pt', name: 'Coord', password: PW, role: 'coordenador', delegation: 'asturias' });
  await upsertUser(db, { email: 'd@t.pt', name: 'Diretor', password: PW, role: 'diretor' });
  await upsertUser(db, { email: 'a@t.pt', name: 'Admin', password: PW, role: 'administrativo' });
  await setAuthCode(db, CODE);
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
  };
  return { server, login };
}
const ASSET = { name: 'Cama individual', category: 'Camas', qty: 4, unit_value: '120,50', acquired: '2026-03-15', condition: 'Novo', owner: 'fonsat', notes: '' };

test('património: registar, corrigir, transferir parte e abater; coordenador precisa do código para corrigir', async () => {
  const { server, login } = await boot();
  try {
    const g = await login('g@t.pt'), c = await login('c@t.pt'), d = await login('d@t.pt'), a = await login('a@t.pt');
    const hA = (await g('PUT', '/api/houses', { name: 'Oviedo 1', delegation: 'asturias', capacity: 4, rent: 600 })).json.id;
    const hA2 = (await g('PUT', '/api/houses', { name: 'Gijón 1', delegation: 'asturias', capacity: 4, rent: 500 })).json.id;
    const hC = (await g('PUT', '/api/houses', { name: 'BCN 1', delegation: 'catalunha', capacity: 3, rent: 700 })).json.id;

    // coordenador regista sem código na sua delegação; noutra não
    const r = await c('PUT', '/api/assets', { house_id: hA, ...ASSET });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await c('PUT', '/api/assets', { house_id: hC, ...ASSET })).status, 404);
    assert.equal((await c('PUT', '/api/assets', { house_id: hA, ...ASSET, category: 'Naves' })).status, 422);
    assert.equal((await c('PUT', '/api/assets', { house_id: hA, ...ASSET, qty: 0 })).status, 422);
    // diretor e administrativo: só leitura
    assert.equal((await d('PUT', '/api/assets', { house_id: hA, ...ASSET })).status, 403);
    assert.equal((await a('PUT', '/api/assets', { house_id: hA, ...ASSET })).status, 403);

    let data = (await d('GET', '/api/data')).json;
    const it = data.assets.find((x) => x.house_id === hA);
    assert.equal(it.unit_value, 120.5); assert.equal(it.qty, 4); assert.equal(it.hist.length, 1);
    assert.deepEqual(data.catalog.assetCats.slice(0, 2), ['Camas', 'Colchões']);

    // corrigir: coordenador sem código → 403; com código → ok e fica no histórico
    assert.equal((await c('PUT', '/api/assets', { id: it.id, ...ASSET, condition: 'Bom' })).status, 403);
    assert.equal((await c('PUT', '/api/assets', { id: it.id, ...ASSET, condition: 'Bom', auth_code: CODE })).status, 200);
    // transferir 1 para Gijón (parte); não para outra delegação
    assert.equal((await c('POST', `/api/assets/${it.id}/transfer`, { qty: 1, to_house_id: hC, date: '2026-11-20', reason: 'x', auth_code: CODE })).status, 404);
    assert.equal((await c('POST', `/api/assets/${it.id}/transfer`, { qty: 9, to_house_id: hA2, date: '2026-11-20', auth_code: CODE })).status, 422);
    assert.equal((await c('POST', `/api/assets/${it.id}/transfer`, { qty: 1, to_house_id: hA2, date: '2026-11-20', reason: 'reforço', auth_code: CODE })).status, 200);
    // abater 3 (tudo o que resta) → abatido
    assert.equal((await g('POST', `/api/assets/${it.id}/writeoff`, { qty: 3, date: '2026-11-21', reason: '' })).status, 422); // motivo obrigatório
    assert.equal((await g('POST', `/api/assets/${it.id}/writeoff`, { qty: 3, date: '2026-11-21', reason: 'partidas' })).status, 200);
    assert.equal((await g('PUT', '/api/assets', { id: it.id, ...ASSET })).status, 422); // já abatido

    data = (await g('GET', '/api/data')).json;
    const orig = data.assets.find((x) => x.id === it.id), moved = data.assets.find((x) => x.house_id === hA2);
    assert.equal(orig.status, 'abatido'); assert.equal(orig.qty, 3); assert.equal(orig.condition, 'Bom');
    assert.match(orig.hist.map((x) => x.text).join(' | '), /corrigido \(estado: Novo → Bom\)/);
    assert.equal(moved.qty, 1); assert.equal(moved.status, 'ativo');
    assert.match(moved.hist.map((x) => x.text).join(' | '), /transferida de «Oviedo 1» para «Gijón 1» \(reforço\)/);
    assert.ok(data.assets.every((x) => x.hist.every((h) => h.by && h.at)));
    // o alojamento com património já não se apaga
    assert.equal((await g('POST', `/api/houses/${hA2}/delete`, {})).status, 409);
  } finally { server.close(); }
});

test('investimentos e carências: ligadas a obra, pendentes ou desconto; validações; anular com código e histórico', async () => {
  const { server, login } = await boot();
  try {
    const g = await login('g@t.pt'), c = await login('c@t.pt'), d = await login('d@t.pt');
    const hA = (await g('PUT', '/api/houses', { name: 'Oviedo 1', delegation: 'asturias', capacity: 4, rent: 600 })).json.id;
    const hB = (await g('PUT', '/api/houses', { name: 'Oviedo 2', delegation: 'asturias', capacity: 4, rent: 400 })).json.id;
    const inv = await c('PUT', '/api/investments', { house_id: hA, date: '2026-05-10', description: 'Obras da cozinha', category: 'Obras e remodelações', value: '3.000,00', notes: 'fatura 12' });
    assert.equal(inv.status, 200, JSON.stringify(inv.json));
    const invB = (await c('PUT', '/api/investments', { house_id: hB, date: '2026-05-10', description: 'Pintura', category: 'Pintura', value: 800 })).json.id;
    assert.equal((await c('PUT', '/api/investments', { house_id: hA, date: '2026-05-10', description: 'x', category: 'Outros investimentos', value: 'abc' })).status, 422);
    assert.equal((await d('PUT', '/api/investments', { house_id: hA, date: '2026-05-10', description: 'x', category: 'Pintura', value: 1 })).status, 403);

    const G = { house_id: hA, start_date: '2026-06-01', end_date: '2026-07-31', type: 'total', reason: 'Compensação pelas obras' };
    assert.equal((await c('PUT', '/api/graces', { ...G, investment_id: inv.json.id })).status, 200);
    assert.equal((await c('PUT', '/api/graces', { ...G, investment_id: invB })).status, 422); // obra de outro alojamento
    assert.equal((await c('PUT', '/api/graces', { ...G, end_date: '2026-05-01' })).status, 422);
    assert.equal((await c('PUT', '/api/graces', { ...G, type: 'parcial', amount: 700 })).status, 422); // maior do que a renda
    assert.equal((await c('PUT', '/api/graces', { ...G, type: 'parcial', amount: 100, investment_id: 'pendente' })).status, 200);
    const free = await c('PUT', '/api/graces', { ...G, start_date: '2026-09-01', end_date: '2026-09-30', type: 'parcial', amount: '150', reason: 'Desconto negociado' });
    assert.equal(free.status, 200);

    let data = (await d('GET', '/api/data')).json;
    const gs = data.graces.filter((x) => x.house_id === hA);
    assert.equal(gs.length, 3);
    assert.equal(gs.find((x) => x.inv_pending).amount, 100);
    assert.equal(data.investments.find((x) => x.id === inv.json.id).value, 3000);

    // anular: investimento com carência associada não se anula; coordenador precisa do código
    assert.equal((await c('POST', `/api/investments/${inv.json.id}/void`, { reason: 'engano', auth_code: CODE })).status, 422);
    assert.equal((await c('POST', `/api/graces/${free.json.id}/void`, { reason: 'engano' })).status, 403);
    assert.equal((await c('POST', `/api/graces/${free.json.id}/void`, { reason: 'engano', auth_code: CODE })).status, 200);
    assert.equal((await c('PUT', '/api/graces', { id: free.json.id, ...G, auth_code: CODE })).status, 422); // anulada
    assert.equal((await c('POST', `/api/investments/${invB}/void`, { reason: 'duplicado', auth_code: CODE })).status, 200);
    // corrigir o valor do investimento fica no histórico
    assert.equal((await g('PUT', '/api/investments', { id: inv.json.id, date: '2026-05-10', description: 'Obras da cozinha', category: 'Obras e remodelações', value: 3200 })).status, 200);
    data = (await d('GET', '/api/data')).json;
    assert.equal(data.graces.find((x) => x.id === free.json.id).void, 1);
    assert.match(data.investments.find((x) => x.id === inv.json.id).hist.map((x) => x.text).join(' | '), /valor: 3000 € → 3200 €/);
    assert.equal(data.investments.find((x) => x.id === invB).void, 1);
  } finally { server.close(); }
});

test('histórico da renda: vem do histórico de edições (criação e alterações do aluguer)', async () => {
  const { server, login } = await boot();
  try {
    const g = await login('g@t.pt'), d = await login('d@t.pt');
    const id = (await g('PUT', '/api/houses', { name: 'Oviedo 1', delegation: 'asturias', capacity: 4, rent: 600 })).json.id;
    assert.equal((await g('PUT', '/api/houses', { id, name: 'Oviedo 1', delegation: 'asturias', capacity: 4, rent: 650 })).status, 200);
    assert.equal((await g('PUT', '/api/houses', { id, name: 'Oviedo 1', delegation: 'asturias', capacity: 5, rent: 650 })).status, 200); // sem mudar a renda
    const rh = (await d('GET', '/api/data')).json.rentHist.filter((r) => r.house_id === id);
    assert.deepEqual(rh.map((r) => [r.before, r.after, r.create]), [[null, 600, true], [600, 650, false]]);
  } finally { server.close(); }
});
