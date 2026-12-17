import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { upsertUser } from '../src/server/auth.js';
import { cleanExtraction, contractReader, extractClaude, extractOpenAI, readFailure } from '../src/server/contrato.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';
const PDF = Buffer.from('%PDF-1.4\n% contrato de teste\n%%EOF').toString('base64');

async function boot(extractContract) {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-')), 't.sqlite'));
  await upsertUser(db, { email: 'gestor@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  await upsertUser(db, { email: 'cat@t.pt', name: 'Coord Cat', password: PW, role: 'coordenador', delegation: 'catalunha' });
  await upsertUser(db, { email: 'dir@t.pt', name: 'Diretor', password: PW, role: 'diretor' });
  const server = http.createServer(createApp(db, { extractContract })); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = async (email) => {
    let cookie = '', csrf = '';
    const call = async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const ct = r.headers.get('content-type') ?? '';
      return { status: r.status, headers: r.headers, json: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
    };
    const l = await call('POST', '/api/auth/login', { email, password: PW }); csrf = l.json?.csrf;
    return call;
  };
  return { server, client };
}

test('contrato: leitura sugere campos; ficheiro guardado no alojamento; permissões', async () => {
  let got = null;
  const { server, client } = await boot(async (f) => { got = f; return { fields: { owner_name: { value: 'María López', quote: 'Dña. María López' }, rent: { value: 650, quote: '650 euros' } }, notes: null }; });
  try {
    const g = await client('gestor@t.pt');
    assert.equal((await g('GET', '/api/data')).json.features.contractAI, true);
    const r = await g('POST', '/api/contrato/ler', { name: 'contrato.pdf', mime: 'application/pdf', data: PDF });
    assert.equal(r.status, 200);
    assert.equal(r.json.fields.owner_name.value, 'María López');
    assert.equal(got.mime, 'application/pdf');
    // tipo e tamanho
    assert.equal((await g('POST', '/api/contrato/ler', { name: 'x.exe', mime: 'application/x-msdownload', data: PDF })).status, 422);
    assert.equal((await g('POST', '/api/contrato/ler', { name: 'big.pdf', mime: 'application/pdf', data: Buffer.alloc(3 * 1024 * 1024 + 10).toString('base64') })).status, 413);
    // diretor: só leitura
    const d = await client('dir@t.pt');
    assert.equal((await d('POST', '/api/contrato/ler', { name: 'c.pdf', mime: 'application/pdf', data: PDF })).status, 403);
    // guardar o ficheiro com o alojamento
    const id = (await g('PUT', '/api/houses', { name: 'Ciano', delegation: 'asturias', owner_name: 'María López', rent: '650' })).json.id;
    assert.equal((await g('POST', `/api/houses/${id}/contrato`, { name: 'contrato.pdf', mime: 'application/pdf', data: PDF })).status, 200);
    const files = (await g('GET', '/api/data')).json.files;
    assert.equal(files.length, 1); assert.equal(files[0].house_id, id); assert.equal(files[0].data, undefined); // a lista não leva o conteúdo
    const dl = await g('GET', `/api/ficheiros/${files[0].id}`);
    assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'application/pdf'); assert.equal(dl.buf.toString('base64'), PDF);
    assert.equal((await d('GET', `/api/ficheiros/${files[0].id}`)).status, 200); // o diretor vê (só consulta)
    // coordenador de outra delegação: nem vê nem anexa
    const c = await client('cat@t.pt');
    assert.equal((await c('GET', `/api/ficheiros/${files[0].id}`)).status, 404);
    assert.equal((await c('POST', `/api/houses/${id}/contrato`, { name: 'c.pdf', mime: 'application/pdf', data: PDF })).status, 404);
    // fica no histórico
    const a = (await g('GET', `/api/audit?house=${id}`)).json;
    assert.ok(a.some((x) => /Contrato «contrato\.pdf» anexado/.test(x.summary)));
  } finally { server.close(); }
});

test('contrato: sem chave da API a leitura fica desligada, mas anexar funciona', async () => {
  const { server, client } = await boot(null);
  try {
    const g = await client('gestor@t.pt');
    assert.equal((await g('GET', '/api/data')).json.features.contractAI, false);
    assert.equal((await g('POST', '/api/contrato/ler', { name: 'c.pdf', mime: 'application/pdf', data: PDF })).status, 503);
    const id = (await g('PUT', '/api/houses', { name: 'Sem IA', delegation: 'porto' })).json.id;
    assert.equal((await g('POST', `/api/houses/${id}/contrato`, { name: 'c.pdf', mime: 'application/pdf', data: PDF })).status, 200);
  } finally { server.close(); }
});

test('contrato: falha da leitura dá mensagem clara (sem detalhes internos)', async () => {
  const { server, client } = await boot(async () => { throw new Error('ligação recusada a api.anthropic.com'); });
  try {
    const g = await client('gestor@t.pt');
    const r = await g('POST', '/api/contrato/ler', { name: 'c.pdf', mime: 'application/pdf', data: PDF });
    assert.equal(r.status, 502); assert.doesNotMatch(r.json.error, /api\.anthropic\.com/);
  } finally { server.close(); }
});

test('contrato: valida o que o modelo devolve', () => {
  const r = cleanExtraction({
    owner_name: { value: '  Juan Pérez ', quote: 'D. Juan Pérez' }, rent: { value: 650.456, quote: 'x' }, deposit_amount: { value: -5, quote: 'x' },
    address: { value: null, quote: null }, contract_start: { value: '2026-12-01', quote: 'x' }, contract_end: { value: '2026-01-01', quote: 'x' }, notes: 'ok',
  });
  assert.equal(r.fields.owner_name.value, 'Juan Pérez');
  assert.equal(r.fields.rent.value, 650.46);
  assert.equal(r.fields.deposit_amount, undefined); // negativo: sem sugestão
  assert.equal(r.fields.address, undefined);
  assert.equal(r.fields.contract_start.value, '2026-12-01');
  assert.equal(r.fields.contract_end, undefined); // fim antes do início: sem sugestão
  assert.equal(cleanExtraction({ contract_start: { value: '2026-02-31', quote: null } }).fields.contract_start, undefined);
});

test('contrato: fornecedor pela chave configurada (Anthropic primeiro, depois OpenAI)', () => {
  assert.equal(contractReader({}), null);
  assert.equal(contractReader({ OPENAI_API_KEY: 'x' }), null); // desligada sem ALOJ_CONTRATO_IA=on
  const on = { ALOJ_CONTRATO_IA: 'on' };
  assert.equal(contractReader(on), null);
  assert.equal(contractReader({ ...on, OPENAI_API_KEY: 'x' }), extractOpenAI);
  assert.equal(contractReader({ ...on, ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'y' }), extractClaude);
});

test('contrato: a mensagem de erro diz a causa', () => {
  assert.match(readFailure({ status: 401 }).msg, /chave .* inválida/);
  assert.match(readFailure({ status: 429, code: 'insufficient_quota', message: 'You exceeded your current quota' }).msg, /créditos/);
  assert.match(readFailure({ status: 404, code: 'model_not_found' }).msg, /acesso ao modelo/);
  assert.equal(readFailure(Object.assign(new Error('x'), { status: 422, ours: true })).status, 422);
});
