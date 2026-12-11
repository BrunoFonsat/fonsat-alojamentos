// Perfil «Diretor»: vê todas as delegações, só consulta, sem telefones; só grava as suas definições (limite e ocupação mínima).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';
async function boot(file) {
  const db = await openDb(file ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-d-')), 't.sqlite'));
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'master' }); // desde 11/12/2026 só o master gere utilizadores
  await upsertUser(db, { email: 'gest@t.pt', name: 'Gestor Só', password: PW, role: 'gestor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email, password = PW) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (l.status !== 200) return { status: l.status };
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: /json/.test(r.headers.get('content-type') ?? '') ? await r.json() : null };
    };
  };
  return { server, login, db };
}
async function newDirector(g, login) {
  const r = await g('POST', '/api/users', { name: 'Diretor Exemplo', email: 'd@t.pt', role: 'diretor', delegation: 'porto' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = await login('d@t.pt', r.json.tempPassword);
  assert.equal((await d('POST', '/api/auth/password', { current: r.json.tempPassword, password: PW })).status, 200);
  return d;
}

test('diretor: vê todas as delegações, sem telefones nem motivos, e não altera nada', async () => {
  const { server, login } = await boot();
  try {
    const g = await login('g@t.pt');
    const hA = (await g('PUT', '/api/houses', { name: 'Oviedo 1', delegation: 'asturias', capacity: 2, rent: 500, fixed_expenses: 100 })).json.id;
    const hP = (await g('PUT', '/api/houses', { name: 'Porto 1', delegation: 'porto', capacity: 3, rent: 600 })).json.id;
    const w1 = (await g('PUT', '/api/workers', { name: 'Pessoa Teste Um', phone: '600000001', profession: 'Pedreiro', company: 'Obra X' })).json.id;
    await g('PUT', '/api/workers', { name: 'Pessoa Sem Casa', phone: '600000002' });
    assert.equal((await g('POST', '/api/stays/enter', { house_id: hA, worker_id: w1, date: '2026-01-10', reason: 'Início de obra' })).status, 200);

    const d = await newDirector(g, login);
    const me = (await d('GET', '/api/auth/me')).json.user;
    assert.equal(me.role, 'diretor'); assert.equal(me.delegation, null); // o diretor vê sempre todas
    const data = (await d('GET', '/api/data')).json;
    assert.deepEqual(data.houses.map((x) => x.id).sort(), [hA, hP].sort());
    assert.deepEqual(data.workers, [{ id: w1, name: 'Pessoa Teste Um', profession: 'Pedreiro' }]); // só quem tem registos; sem telefone nem empresa
    assert.deepEqual(Object.keys(data.stays[0]).sort(), ['end_date', 'house_id', 'id', 'room_id', 'start_date', 'worker_id']);
    assert.deepEqual(data.checkins, []);
    assert.ok(data.houses.every((x) => !('responsible_id' in x)));
    assert.equal(data.dir.cost_limit, null); assert.equal(data.dir.low_occ, 50);

    // só leitura no servidor
    assert.equal((await d('PUT', '/api/houses', { id: hA, name: 'Oviedo 1', delegation: 'asturias' })).status, 403);
    assert.equal((await d('POST', '/api/stays/leave', { stay_id: data.stays[0].id, date: '2026-02-01', reason: 'x' })).status, 403);
    assert.equal((await d('GET', '/api/audit')).status, 403);
    assert.equal((await d('GET', '/api/users')).status, 403);
    assert.equal((await d('GET', '/api/excel/exportar?delegacao=porto')).status, 403);
  } finally { server.close(); }
});

test('diretor: define o limite de custo por pessoa e a ocupação mínima; fica no histórico; só ele', async () => {
  const { server, login } = await boot();
  try {
    const g = await login('g@t.pt');
    const d = await newDirector(g, login);
    const gs = await login('gest@t.pt');
    assert.equal((await gs('PUT', '/api/settings/diretor', { cost_limit: 150, low_occ: 50 })).status, 403); // o gestor não; o master sim
    assert.equal((await d('PUT', '/api/settings/diretor', { cost_limit: -1, low_occ: 50 })).status, 422);
    assert.equal((await d('PUT', '/api/settings/diretor', { cost_limit: 150, low_occ: 0 })).status, 422);
    assert.equal((await d('PUT', '/api/settings/diretor', { cost_limit: 'abc', low_occ: 50 })).status, 422);
    const r = await d('PUT', '/api/settings/diretor', { cost_limit: '150,5', low_occ: '40' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.cost_limit, 150.5); assert.equal(r.json.low_occ, 40);
    assert.equal(r.json.history.length, 2);
    assert.match(r.json.history.map((x) => x.summary).join(' | '), /Limite de custo por pessoa: sem limite → 150,5 €/);
    // gravar sem mudar nada não cria histórico; vazio = sem limite
    assert.equal((await d('PUT', '/api/settings/diretor', { cost_limit: 150.5, low_occ: 40 })).json.history.length, 2);
    const off = (await d('PUT', '/api/settings/diretor', { cost_limit: '', low_occ: 40 })).json;
    assert.equal(off.cost_limit, null); assert.equal(off.history.length, 3);
    // o gestor vê estas alterações no histórico de edições
    assert.ok((await g('GET', '/api/audit')).json.some((a) => /Ocupação mínima: 50 % → 40 %/.test(a.summary)));
  } finally { server.close(); }
});

test('diretor: o gestor cria, edita e não lhe dá delegação; migração de uma BD antiga mantém os utilizadores', async () => {
  // BD com a tabela users antiga (sem «diretor» no CHECK) e uma palavra-passe temporária por mudar
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-m-')), 'old.sqlite');
  const c = createClient({ url: `file:${file}` });
  await c.executeMultiple(`CREATE TABLE users(id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('gestor','coordenador','administrativo')), delegation TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL,
    must_change INTEGER NOT NULL DEFAULT 0 CHECK(must_change IN (0,1)), CHECK(role<>'coordenador' OR delegation IS NOT NULL), CHECK(role<>'gestor' OR delegation IS NULL));
    INSERT INTO users VALUES(7,'a@t.pt','Admin Antigo','x','administrativo','porto',1,'2026-01-01',1);`);
  c.close();
  const { server, login, db } = await boot(file);
  try {
    const old = await db.get('SELECT * FROM users WHERE id=7');
    assert.equal(old.role, 'administrativo'); assert.equal(old.delegation, 'porto'); assert.equal(old.must_change, 1);
    const g = await login('g@t.pt');
    const r = await g('POST', '/api/users', { name: 'Dir', email: 'd2@t.pt', role: 'diretor' });
    assert.equal(r.status, 200);
    const list = (await g('GET', '/api/users')).json;
    const dir = list.find((x) => x.email === 'd2@t.pt');
    assert.equal(dir.role, 'diretor'); assert.equal(dir.delegation, null);
    assert.equal((await g('PUT', `/api/users/${dir.id}`, { role: 'diretor', delegation: 'asturias' })).status, 200);
    assert.equal((await db.get('SELECT delegation FROM users WHERE id=?', [dir.id])).delegation, null);
  } finally { server.close(); }
});

test('master: tudo o que o gestor faz, mais as definições do Diretor; só um master cria ou tira o perfil master', async () => {
  const { server, login, db } = await boot();
  try {
    await upsertUser(db, { email: 'm@t.pt', name: 'Master', password: PW, role: 'master', delegation: 'porto' });
    const g = await login('gest@t.pt'), m = await login('m@t.pt');
    assert.equal((await db.get("SELECT delegation FROM users WHERE email='m@t.pt'")).delegation, null);
    // só o master gere utilizadores; o gestor vê o histórico mas não gere utilizadores
    assert.equal((await g('GET', '/api/users')).status, 403);
    assert.equal((await g('POST', '/api/users', { name: 'X', email: 'x@t.pt', role: 'coordenador', delegation: 'porto' })).status, 403);
    assert.equal((await g('GET', '/api/audit')).status, 200);
    assert.equal((await g('GET', '/api/checkins/historico')).status, 200);
    const data = (await m('GET', '/api/data')).json;
    assert.equal(data.dir.low_occ, 50);
    assert.equal((await m('PUT', '/api/houses', { name: 'Casa M', delegation: 'porto', capacity: 2, rent: 400 })).status, 200);
    assert.equal((await m('PUT', '/api/settings/diretor', { cost_limit: 200, low_occ: 50 })).status, 200);
    assert.equal((await m('GET', '/api/audit')).status, 200);
    assert.equal((await g('POST', '/api/users', { name: 'Outro', email: 'o@t.pt', role: 'master' })).status, 403);
    const r = await m('POST', '/api/users', { name: 'Outro', email: 'o@t.pt', role: 'master' });
    assert.equal(r.status, 200);
    const mid = (await db.get("SELECT id FROM users WHERE email='m@t.pt'")).id;
    assert.equal((await g('PUT', `/api/users/${mid}`, { role: 'gestor' })).status, 403);
    assert.equal((await m('PUT', `/api/users/${mid}`, { role: 'gestor' })).status, 422); // não muda o próprio perfil
  } finally { server.close(); }
});
