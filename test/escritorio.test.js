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
import { isTypo } from '../src/server/escritorio.js';

const PW = 'segredo-forte-123';
delete process.env.CARTRACK_URL; delete process.env.CARTRACK_KEY; delete process.env.CARTRACK_USER;

// extrato Cepsa fictício
async function cepsaFile(rows) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('data');
  ws.addRow(['Relatório fictício']); ws.addRow([]);
  ws.addRow(['Cartão', 'Descrição', 'Matricula', 'Nivel', 'Lugar', 'Local', 'Fatura', 'Data e hora', 'Quilômetros', 'Nº Operação', 'Conceito', 'Litros / Unidades', 'Montante Operação', '% IMPOSTO', 'Moeda']);
  for (const r of rows) ws.addRow([r.card ?? '7000000000001234', 'Nome Fictício', r.label, 'Empresa Fictícia', 'E.S. FICTÍCIA', 'ESPAÑA', 'F1', r.at, '0000000', r.op, 'DIESEL STAR', r.litres, r.litres * 1.5, '21', 'EUR']);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
// controlo de frota do escritório fictício: uma folha antiga e a mais recente, mais «DADOS 2» com os números dos cartões
async function officeFile() {
  const wb = new ExcelJS.Workbook();
  const H = ['ITEM', 'DATA INICIO', 'COCHE ', 'MARCA', 'MODELO', 'MATRICULA TARJETA', 'REVISADO'];
  const old = wb.addWorksheet('ATUALIZADA 05-01'); old.addRow(H); old.addRow(['FROTA PROPRIA', 'FROTA PROPRIA', 'FROTA PROPRIA', 'FROTA PROPRIA']); old.addRow([1, '', '99-ZZ-99', 'Velha', 'X', 'FONSECA01']);
  const ws = wb.addWorksheet('ATUALIZADA 09-12'); ws.addRow(H);
  ws.addRow(['VEICULOS ADMINISTRAÇÃO', 'VEICULOS ADMINISTRAÇÃO', 'VEICULOS ADMINISTRAÇÃO', 'VEICULOS ADMINISTRAÇÃO']);
  ws.addRow([1, '', '10-AA-10', 'Marca', 'Modelo', '515798002-A']);
  ws.addRow(['FROTA PROPRIA', 'FROTA PROPRIA', 'FROTA PROPRIA', 'FROTA PROPRIA']);
  ws.addRow([2, '', '20-BB-20', 'Ford', 'Transit', 'FONSECA01']);   // só a folha indica → associar
  ws.addRow([3, '', '4444-DDD', 'Seat', 'Leon', '3333-CCC']);      // cartão com matrícula de outro carro → não coincide
  ws.addRow([4, '', '', '', '', '']);                               // linha vazia
  ws.addRow([6, '', '30-CC-30', 'Kia', 'Ceed', 'FONSECA03']);      // o mesmo cartão em duas viaturas → não coincide
  ws.addRow([7, '', '40-DD-40', 'Kia', 'Rio', 'FONSECA03']);
  ws.addRow([8, '', '20-BB-20', 'Ford', 'Transit', 'FONSECA01']);  // linha repetida (igual) → ignorada
  ws.addRow(['VEICULOS PARTICULARES', 'VEICULOS PARTICULARES', 'VEICULOS PARTICULARES', 'VEICULOS PARTICULARES']);
  ws.addRow([5, '', '2222-BBB', 'Opel', 'Corsa', '1111-AAA']);      // funcionário → associar como carro de funcionário
  const d2 = wb.addWorksheet('DADOS 2'); d2.addRow(['NUMERO DA TARJETA', 'MATRICULA DA TARJETA']); d2.addRow(['700000000000400433', '515798002-A']);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

test('controlo de frota do escritório: só master; associa o que coincide/só a folha indica; particulares como funcionário; não coincidentes viram alerta; administrativos só listados', async () => {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-of-')), 't.sqlite'));
  await upsertUser(db, { email: 'm@t.pt', name: 'Master', password: PW, role: 'master' });
  await upsertUser(db, { email: 'g@t.pt', name: 'Gestor', password: PW, role: 'gestor' });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => { const r = await fetch(base + p, { method, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  };
  try {
    const m = await login('m@t.pt'), g = await login('g@t.pt');
    const statement = await cepsaFile([
      { op: 'O1', label: 'FONSECA01', at: '05/10/2026 10:00:00', litres: 40 },
      { op: 'O2', label: '1111-AAA', at: '06/10/2026 10:00:00', litres: 30 },
      { op: 'O3', label: '3333-CCC', at: '07/10/2026 10:00:00', litres: 35 },
      { op: 'O4', label: '515798002-', card: '7000000000400433', at: '08/10/2026 10:00:00', litres: 20 },
      { op: 'O5', label: 'FONSECA09', at: '09/10/2026 10:00:00', litres: 25 },
      { op: 'O6', label: 'FONSECA03', at: '10/10/2026 10:00:00', litres: 25 },
    ]);
    assert.equal((await m('POST', '/api/frota/combustivel/importar', { file: statement })).json.added, 6);
    const file = await officeFile();

    assert.equal((await g('POST', '/api/frota/combustivel/escritorio/analisar', { file })).status, 404); // gestor não vê
    assert.equal((await m('POST', '/api/frota/combustivel/escritorio/analisar', { file: Buffer.from('não é excel').toString('base64') })).status, 422);

    const p = (await m('POST', '/api/frota/combustivel/escritorio/analisar', { file })).json;
    assert.equal(p.sheet, 'ATUALIZADA 09-12'); // a mais recente
    const by = Object.fromEntries(p.items.filter((x) => x.label).map((x) => [x.label, x]));
    assert.equal(by.FONSECA01.action, 'associar'); assert.equal(by.FONSECA01.plate, '20-BB-20'); assert.equal(by.FONSECA01.type, 'alugado'); assert.equal(by.FONSECA01.since, '2026-10-05');
    assert.equal(by['1111AAA'].action, 'associar'); assert.equal(by['1111AAA'].type, 'funcionario');
    assert.equal(by['3333CCC'].action, 'nao_coincide');
    assert.equal(p.items.filter((x) => x.label === 'FONSECA03').every((x) => x.action === 'nao_coincide'), true);
    assert.equal(p.items.filter((x) => x.label === 'FONSECA01').length, 1);
    assert.deepEqual(p.admin.map((x) => [x.sheetCard, x.last4, x.plate]), [['515798002-A', '0433', '10-AA-10']]);
    assert.deepEqual(p.missing.map((x) => x.label), ['FONSECA09']);
    // nada gravado na análise
    assert.equal(Number((await db.get('SELECT COUNT(*) n FROM fuel_card_links')).n), 0);

    const r = (await m('POST', '/api/frota/combustivel/escritorio/aplicar', { file, labels: ['FONSECA01', '1111AAA', '3333CCC', 'FONSECA03', '515798002-0433'] })).json;
    assert.equal(r.linked, 2); // só os «associar»; o não coincidente e o administrativo ficam de fora
    const links = await db.all('SELECT label, type, plate, since FROM fuel_card_links ORDER BY label');
    assert.deepEqual(links.map((l) => [l.label, l.type, l.plate, l.since]), [['1111AAA', 'funcionario', '2222-BBB', '2026-10-06'], ['FONSECA01', 'alugado', '20-BB-20', '2026-10-05']]);

    const rep = (await m('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z')).json;
    assert.deepEqual(rep.officeMismatch.map((x) => [x.label, x.office.plate, x.app.source]).sort(), [['3333CCC', '4444-DDD', 'cartao'], ['FONSECA03', '30-CC-30 / 40-DD-40', 'varias']]);
    assert.equal(rep.officeByLabel['515798002-0433'].plate, '10-AA-10');
    const row = rep.rows.find((x) => x.label === '1111AAA');
    assert.equal(row.plate, '2222-BBB'); assert.equal(row.linkType, 'funcionario'); // a associação prevalece sobre a matrícula do cartão
    // associar como o escritório resolve o alerta
    assert.equal((await m('POST', '/api/frota/combustivel/cartao', { label: '3333CCC', type: 'alugado', plate: '4444-DDD', since: '2026-10-07' })).status, 200);
    assert.deepEqual((await m('GET', '/api/frota/combustivel?from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z')).json.officeMismatch.map((x) => x.label), ['FONSECA03']);
    // histórico
    const log = (await m('GET', '/api/frota/historico')).json.rows.map((x) => x.summary);
    assert.ok(log.some((s) => /Controlo de frota do escritório importado \(folha «ATUALIZADA 09-12»\): .*2 associados/.test(s)), log.join('\n'));
    assert.ok(log.some((s) => s === 'Cartão 1111AAA associado a viatura de funcionário 2222-BBB desde 06/10/2026 (controlo do escritório)'), log.join('\n'));
  } finally { server.close(); }
});

test('escritório: gralhas evidentes de matrícula (um carácter ou dois seguidos trocados)', () => {
  assert.equal(isTypo('ZZ-01-AB', 'ZZ-01-BA'), true); // dois seguidos trocados
  assert.equal(isTypo('9999-XYZ', '9999XY2'), true); // um carácter
  assert.equal(isTypo('1111-KLM', '1711KLM'), true);
  assert.equal(isTypo('1111-KLM', '1111-KLM'), false); // igual não é gralha
  assert.equal(isTypo('1111-KLM', '2211-KLM'), false); // dois caracteres diferentes
  assert.equal(isTypo('1111-KLM', '1111-KL'), false); // tamanho diferente
});
