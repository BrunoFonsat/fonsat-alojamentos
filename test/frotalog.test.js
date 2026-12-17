import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';

const PW = 'segredo-forte-123';

test('histórico da frota: só o master vê; regista alterações com antes → depois; reconstrói o que já existia', async () => {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-fl-')), 't.sqlite'));
  for (const [email, role] of [['m@t.pt', 'master'], ['g@t.pt', 'gestor'], ['d@t.pt', 'diretor']]) await upsertUser(db, { email, name: role, password: PW, role });
  // já existia antes do histórico: uma associação de cartão
  await db.run("INSERT INTO fuel_cards(label, kind) VALUES ('515798002-0433','administrativo')");
  await db.run("INSERT INTO fuel_card_links(label, since, type, plate, by_user, at) VALUES ('515798002-0433','2026-09-01','frota','00-AA-00','gestor','2026-09-02T08:00:00.000Z')");
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  };
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt'), d = await login('d@t.pt');
    assert.equal((await g('GET', '/api/frota/historico')).status, 404);
    assert.equal((await d('GET', '/api/frota/historico')).status, 404);

    // alterações feitas pelo gestor ficam registadas
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'velocidade', on: true, params: { kmh: 130 } })).status, 200);
    assert.equal((await g('POST', '/api/frota/alertas/config', { key: 'velocidade', on: true, params: { kmh: 130 } })).status, 200); // sem mudança: não regista
    assert.equal((await g('POST', '/api/frota/combustivel/cartao/nome', { label: '515798002-0433', alias: 'B' })).status, 200);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-0433', type: 'funcionario', plate: '11-BB-11', since: '2026-12-01' })).status, 200);
    assert.equal((await g('POST', '/api/frota/combustivel/tipos', { plate: '00-AA-00', fuel: 'gasoleo' })).status, 200);
    const wid = Number((await db.run("INSERT INTO workers(name) VALUES ('Pessoa Fictícia')")).lastInsertRowid);
    assert.equal((await g('POST', '/api/frota/combustivel/cartao', { label: '515798002-0433', type: 'frota', plate: '22-CC-22', since: '2026-12-10', worker_id: wid })).status, 200);
    assert.equal((await g('POST', '/api/frota/km/regras', { km: 3000, days: 30 })).status, 200);
    assert.equal((await g('POST', '/api/frota/km/regras', { km: 'x', days: 30 })).status, 422); // falhou: não regista

    const h = (await m('GET', '/api/frota/historico')).json;
    const txt = h.rows.map((r) => r.summary);
    assert.ok(txt.some((s) => /velocidade/i.test(s) && /140 km\/h → 130 km\/h/.test(s)), txt.join('\n'));
    assert.equal(txt.filter((s) => /velocidade/i.test(s)).length, 1);
    assert.ok(txt.includes('Cartão 515798002 (…0433): letra «B»'));
    assert.ok(txt.includes('Cartão 515798002B associado a viatura de funcionário 11-BB-11 desde 01/12/2026'));
    assert.ok(txt.includes('Combustível de 00-AA-00: gasóleo'));
    assert.ok(txt.includes('Cartão 515798002B associado a viatura da frota 22-CC-22 e a Pessoa Fictícia desde 10/12/2026'), txt.join('\n'));
    assert.ok(txt.includes('Regra de km criada: 3000 km em 30 dias'));
    assert.equal(h.rows.filter((r) => !r.rebuilt).every((r) => r.user_name === 'gestor'), true);
    const old = h.rows.find((r) => r.rebuilt);
    assert.equal(old.summary, 'Cartão 515798002 (…0433) associado a viatura da frota 00-AA-00 desde 01/09/2026');
    assert.equal(old.at, '2026-09-02T08:00:00.000Z');
    assert.equal(h.rows.filter((r) => r.rebuilt).length, 1); // a associação; as feitas depois já foram registadas ao vivo… e a reconstrução só corre uma vez
    // filtros
    assert.equal((await m('GET', '/api/frota/historico?q=11-BB')).json.rows.length, 1);
    assert.equal((await m('GET', '/api/frota/historico?kind=km')).json.rows.length, 1);
    assert.equal((await m('GET', '/api/frota/historico?to=2026-09-30')).json.rows.length, 1);
  } finally { server.close(); }
});
