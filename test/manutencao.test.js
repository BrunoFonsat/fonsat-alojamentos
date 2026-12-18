// Manutenção: problema relatado no link do responsável → pendência; vistoria com assinatura obrigatória cria pendências e
// cruza as pendências já abertas (resolvida / ainda não); tratar com valor; permissões por delegação; o diretor não vê. Dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';
import { CHECK_ITEMS } from '../public/checklist.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';
// JPEG mínimo válido o bastante para a verificação (assinatura FFD8) e PNG «assinatura» com > 200 bytes
const JPEG = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const SIGN = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(600, 1)]).toString('base64')}`;
const today = () => new Date().toISOString().slice(0, 10);

async function boot() {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-m-')), 't.sqlite'));
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor Teste', password: PW, role: 'gestor' });
  await upsertUser(db, { email: 'c@t.pt', name: 'Coord Ast', password: PW, role: 'coordenador', delegation: 'asturias' });
  await upsertUser(db, { email: 'k@t.pt', name: 'Coord Cat', password: PW, role: 'coordenador', delegation: 'catalunha' });
  await upsertUser(db, { email: 'd@t.pt', name: 'Diretor', password: PW, role: 'diretor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    const call = async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json().catch(() => null), type: r.headers.get('content-type') };
    };
    return call;
  };
  return { server, base, login };
}
const allOk = () => Object.fromEntries(CHECK_ITEMS.map((i) => [i.key, { st: 'ok', obs: '' }]));

test('manutenção: problema no link do responsável, vistoria assinada que cruza pendências, tratar e permissões', async () => {
  const { server, base, login } = await boot();
  try {
    const g = await login('g@t.pt'), c = await login('c@t.pt'), k = await login('k@t.pt'), d = await login('d@t.pt');
    const hA = (await g('PUT', '/api/houses', { name: 'Piso Teste 1', delegation: 'asturias', capacity: 4, rent: 600 })).json.id;
    const wid = (await g('PUT', '/api/workers', { name: 'PESSOA FICTICIA', delegation: 'asturias' })).json.id;
    const en = await g('POST', '/api/stays/enter', { house_id: hA, worker_id: wid, date: '2026-11-01', reason: 'Início de obra' });
    assert.equal(en.status, 200, JSON.stringify(en.json));
    const e1 = { worker_id: wid };
    assert.equal((await g('PUT', `/api/houses/${hA}/responsible`, { worker_id: e1.worker_id })).status, 200);
    const ck = await g("POST", `/api/houses/${hA}/checkin`, {}); assert.equal(ck.status, 200, JSON.stringify(ck.json)); const token = ck.json.url.split("/").pop();

    // responsável: lista + problema com foto → pendência «Responsável»; reenviar atualiza a mesma
    const send = (problem) => fetch(`${base}/api/lista/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ present: [e1.worker_id], new_names: [], note: '', problem }) });
    assert.equal((await send({ text: 'O esquentador não aquece', photos: [JPEG] })).status, 200);
    assert.equal((await send({ text: 'O esquentador não aquece nada\nna casa de banho', photos: [JPEG, JPEG] })).status, 200);
    let L = (await c('GET', '/api/manutencao')).json;
    assert.equal(L.issues.length, 1);
    const r1 = L.issues[0];
    assert.equal(r1.source, 'responsavel'); assert.equal(r1.title, 'O esquentador não aquece nada'); assert.equal(r1.photos.length, 2); assert.equal(r1.status, 'aberta');
    assert.equal(r1.due_date > r1.occurred_on, true);
    // foto servida como JPEG só a quem vê o alojamento
    const ph = await c('GET', `/api/manutencao/foto/${r1.photos[0]}`); assert.equal(ph.status, 200); assert.equal(ph.type, 'image/jpeg');
    assert.equal((await k('GET', `/api/manutencao/foto/${r1.photos[0]}`)).status, 404);
    assert.equal((await k('GET', '/api/manutencao')).json.issues.length, 0);
    assert.equal((await d('GET', '/api/manutencao')).status, 404); // diretor não vê a manutenção
    assert.equal((await g('GET', '/api/data')).json.maintOpen.length, 1);
    // foto que não é JPEG é recusada
    assert.equal((await c('POST', '/api/manutencao', { house_id: hA, occurred_on: today(), title: 'x', priority: 'normal', photos: ['data:image/png;base64,AAAA'] })).status, 422);

    // vistoria: começa com a pendência aberta do responsável
    const st = (await c('GET', `/api/manutencao/vistoria/inicio?house=${hA}`)).json;
    assert.equal(st.open.length, 1); assert.equal(st.open[0].id, r1.id); assert.equal(st.occupants, 1); assert.equal(st.manager.name, 'PESSOA FICTICIA');
    const V = { house_id: hA, visit_date: today(), lang: 'es', kind: 'piso', occupants: 1, supervisor: 'Coord Ast', keys: [{ place: 'Puerta', expected: 3, found: 2, obs: '' }],
      items: { ...allOk(), gas: { st: 'mal', obs: 'Olor a gas en la cocina' } }, pending: [{ id: r1.id, resolved: true, obs: 'Cambiado' }], problems: [{ text: 'Persiana rota en el salón', reported: '' }],
      general: 'urgente', signature: SIGN, photos: [{ ref: 'item:gas', data: JPEG }, { ref: `pend:${r1.id}`, data: JPEG }] };
    assert.match((await c('POST', '/api/manutencao/vistorias', { ...V, signature: '' })).json.error, /assinatura/);
    assert.match((await c('POST', '/api/manutencao/vistorias', { ...V, pending: [] })).json.error, /foi resolvida/);
    assert.match((await c('POST', '/api/manutencao/vistorias', { ...V, items: { ...V.items, gas: { st: 'mal', obs: '' } } })).json.error, /Descreva/);
    assert.match((await c('POST', '/api/manutencao/vistorias', { ...V, items: { ...V.items, fechaduras: { st: 'na', obs: '' } } })).json.error, /Falta responder/);
    assert.match((await c('POST', '/api/manutencao/vistorias', { ...V, general: 'ok' })).json.error, /Tudo bem/);
    assert.equal((await k('POST', '/api/manutencao/vistorias', V)).status, 404); // coordenador de outra delegação
    const v = await c('POST', '/api/manutencao/vistorias', V);
    assert.equal(v.status, 200, JSON.stringify(v.json));
    assert.deepEqual([v.json.created, v.json.resolved], [3, 1]); // gás + chaves + persiana; a do responsável resolvida
    L = (await c('GET', '/api/manutencao')).json;
    const gas = L.issues.find((i) => i.item_key === 'gas');
    assert.equal(gas.priority, 'urgente'); assert.equal(gas.source, 'vistoria'); assert.equal(gas.photos.length, 1);
    assert.equal(L.issues.find((i) => i.item_key === 'chaves').title, 'Chaves em falta: Puerta');
    const r1b = L.issues.find((i) => i.id === r1.id);
    assert.equal(r1b.status, 'tratada'); assert.match(r1b.resolution, /confirmada resolvida — Cambiado/);
    assert.equal(r1b.photos.length, 3); // as 2 do responsável + a da vistoria
    const full = (await c('GET', `/api/manutencao/vistorias/${v.json.id}`)).json;
    assert.equal(full.pending[0].resolved, true); assert.equal(full.photos.length, 4); assert.equal(full.items.gas.st, 'mal'); // fotos: 2 do responsável + 2 da vistoria
    assert.equal((await k('GET', `/api/manutencao/vistorias/${v.json.id}`)).status, 404);

    // nova vistoria: as que ficaram abertas aparecem; «ainda não» fica no histórico e continua aberta
    const st2 = (await c('GET', `/api/manutencao/vistoria/inicio?house=${hA}`)).json;
    assert.equal(st2.open.length, 3);
    const v2 = await c('POST', '/api/manutencao/vistorias', { ...V, keys: [], items: allOk(), problems: [], photos: [], general: 'reparar',
      pending: st2.open.map((i) => ({ id: i.id, resolved: i.item_key !== 'gas' && i.id !== gas.id ? true : false, obs: '' })) });
    assert.equal(v2.status, 200, JSON.stringify(v2.json));
    L = (await c('GET', '/api/manutencao')).json;
    const gas2 = L.issues.find((i) => i.id === gas.id);
    assert.equal(gas2.status, 'aberta'); assert.match(gas2.hist.at(-1).text, /continua por resolver/);

    // tratar com valor; reabrir pede motivo; anular
    assert.equal((await c('POST', `/api/manutencao/${gas.id}`, { action: 'tratar', resolved_on: today(), cost: '85,50', resolution: '' })).status, 422);
    assert.equal((await c('POST', `/api/manutencao/${gas.id}`, { action: 'tratar', resolved_on: today(), cost: '85,50', resolution: 'Técnico de gás reparou a ligação' })).status, 200);
    L = (await c('GET', '/api/manutencao')).json;
    assert.equal(L.issues.find((i) => i.id === gas.id).cost, 85.5);
    assert.equal((await c('POST', `/api/manutencao/${gas.id}`, { action: 'reabrir', reason: '' })).status, 422);
    assert.equal((await c('POST', `/api/manutencao/${gas.id}`, { action: 'reabrir', reason: 'Voltou a cheirar' })).status, 200);
    assert.equal((await c('POST', `/api/manutencao/${gas.id}`, { action: 'anular', reason: 'Repetida' })).status, 200);
    assert.equal((await k('POST', `/api/manutencao/${gas.id}`, { action: 'em_curso' })).status, 404);
    assert.equal((await d('POST', `/api/manutencao/${gas.id}`, { action: 'em_curso' })).status, 403);
    // registo à mão pelo gestor
    const m = await g('POST', '/api/manutencao', { house_id: hA, occurred_on: today(), title: 'Lâmpada da entrada', priority: 'baixa', photos: [JPEG] });
    assert.equal(m.status, 200);
    assert.equal((await g('GET', '/api/manutencao')).json.issues.find((i) => i.id === m.json.id).source, 'gestor');
  } finally { server.close(); }
});
