// Percurso completo da manutenção, como acontece na prática (dados fictícios):
// 1) o funcionário responsável avisa de um problema no link da lista semanal (texto + fotos);
// 2) o revisor abre a vistoria desse alojamento e o problema aparece lá para dizer se foi resolvido;
// 3) a vistoria exporta o relatório (PDF) com o problema, a resposta, as fotos e a assinatura;
// 4) a pendência marca-se como tratada com a data, o valor e o que foi feito.
// Mais: robustez do link (foto ilegível, só foto, reenvio, link antigo), relatório em PT/ES, texto perigoso escapado e permissões.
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
import { inspectionHtml } from '../public/relatorio.js';

process.env.ALOJ_LOGIN_MAX = '1000';
const PW = 'Teste-Aloj-2026!';
const jpeg = (n = 400) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const SIGN = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(600, 1)]).toString('base64')}`;
const day = (k = 0) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
const allOk = () => Object.fromEntries(CHECK_ITEMS.map((i) => [i.key, { st: 'ok', obs: '' }]));

/** Servidor com BD vazia, utilizadores fictícios e um alojamento (Astúrias) com um responsável e o link da lista semanal. */
async function setup() {
  const db = await openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aloj-mf-')), 't.sqlite'));
  for (const [email, name, role, delegation] of [['g@t.pt', 'Gestor Teste', 'gestor'], ['rev@t.pt', 'Revisor Ast', 'coordenador', 'asturias'], ['cat@t.pt', 'Coord Cat', 'coordenador', 'catalunha'],
    ['adm@t.pt', 'Admin Ast', 'administrativo', 'asturias'], ['dir@t.pt', 'Diretor', 'diretor']]) await upsertUser(db, { email, name, password: PW, role, delegation });
  const server = http.createServer(createApp(db)); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email) => {
    const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
    const cookie = l.headers.get('set-cookie').split(';')[0], csrf = (await l.json()).csrf;
    return async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
      const type = r.headers.get('content-type') ?? '';
      return { status: r.status, type, json: type.includes('json') ? await r.json() : null, bytes: type.includes('image') ? (await r.arrayBuffer()).byteLength : 0 };
    };
  };
  const g = await login('g@t.pt');
  const house = (await g('PUT', '/api/houses', { name: 'Piso Ficticio Centro', delegation: 'asturias', capacity: 4, rent: 600, address: 'Calle Inventada 1, Oviedo' })).json.id;
  const wid = (await g('PUT', '/api/workers', { name: 'RESPONSAVEL FICTICIO', delegation: 'asturias' })).json.id;
  assert.equal((await g('POST', '/api/stays/enter', { house_id: house, worker_id: wid, date: '2026-11-01', reason: 'Início de obra' })).status, 200);
  assert.equal((await g('PUT', `/api/houses/${house}/responsible`, { worker_id: wid })).status, 200);
  const newLink = async () => { const r = await g('POST', `/api/houses/${house}/checkin`, {}); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.url.split('/').pop(); };
  const token = await newLink();
  /** O funcionário envia a lista semanal (sem sessão), com ou sem problema. */
  const worker = (tk, problem) => fetch(`${base}/api/lista/${tk}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ present: [wid], new_names: [], note: '', problem }) });
  return { server, base, login, g, house, wid, token, newLink, worker };
}
/** Vistoria completa e válida; `over` muda o que for preciso. */
const visit = (house, pending, over = {}) => ({ house_id: house, visit_date: day(), lang: 'es', kind: 'piso', occupants: 1, supervisor: 'Revisor Ast', manager_name: 'RESPONSAVEL FICTICIO', manager_phone: '',
  keys: [{ place: 'Puerta principal', expected: 2, found: 2, obs: '' }], items: allOk(), pending, problems: [], general: pending.some((p) => !p.resolved) ? 'reparar' : 'ok', signature: SIGN, received_by: '', photos: [], ...over });

test('percurso: o funcionário avisa → o revisor vê-o na vistoria → PDF → marcado como tratado e como foi feito', async () => {
  const { server, login, g, house, token, worker } = await setup();
  try {
    const rev = await login('rev@t.pt');
    // 1) o funcionário avisa no link (em espanhol, com 2 fotos)
    const r = await worker(token, { text: 'El calentador no calienta\nEn el baño pequeño desde el lunes', photos: [jpeg(), jpeg(500)] });
    assert.equal(r.status, 200, await r.text());
    // aparece na Manutenção do revisor como pendência aberta do «Responsável», com as fotos e prazo
    let L = (await rev('GET', '/api/manutencao')).json;
    assert.equal(L.issues.length, 1);
    const p = L.issues[0];
    assert.equal(p.source, 'responsavel'); assert.equal(p.status, 'aberta'); assert.equal(p.priority, 'normal');
    assert.equal(p.title, 'El calentador no calienta'); assert.match(p.details, /baño pequeño/);
    assert.equal(p.photos.length, 2); assert.equal(p.occurred_on, day()); assert.equal(p.due_date, day(15));
    assert.equal((await rev('GET', '/api/data')).json.maintOpen.filter((x) => x.house_id === house).length, 1); // número no menu e na ficha
    for (const id of p.photos) { const f = await rev('GET', `/api/manutencao/foto/${id}`); assert.equal(f.status, 200); assert.equal(f.type, 'image/jpeg'); assert.ok(f.bytes > 400); }

    // 2) o revisor abre a vistoria do alojamento: o aviso do funcionário está lá, com texto, origem e fotos
    const st = (await rev('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).json;
    assert.equal(st.house.name, 'Piso Ficticio Centro');
    assert.equal(st.open.length, 1);
    assert.deepEqual({ id: st.open[0].id, title: st.open[0].title, source: st.open[0].source, photos: st.open[0].photos }, { id: p.id, title: p.title, source: 'responsavel', photos: p.photos });
    // não deixa enviar sem dizer se foi resolvido
    assert.match((await rev('POST', '/api/manutencao/vistorias', visit(house, []))).json.error, /foi resolvida/);
    assert.match((await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id: p.id, resolved: null }]))).json.error, /foi resolvida/);
    // nem sem assinatura
    assert.match((await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id: p.id, resolved: false }], { signature: '' }))).json.error, /assinatura/);
    // «ainda não»: continua aberta, com a nota e a foto da vistoria
    const v = await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id: p.id, resolved: false, obs: 'Sigue sin agua caliente' }], { photos: [{ ref: `pend:${p.id}`, data: jpeg(600) }] }));
    assert.equal(v.status, 200, JSON.stringify(v.json));
    assert.deepEqual([v.json.created, v.json.resolved], [0, 0]);
    L = (await rev('GET', '/api/manutencao')).json;
    let p2 = L.issues.find((x) => x.id === p.id);
    assert.equal(p2.status, 'aberta'); assert.equal(p2.photos.length, 3);
    assert.match(p2.hist.at(-1).text, /continua por resolver — Sigue sin agua caliente/); assert.equal(p2.hist.at(-1).by, 'Revisor Ast');
    assert.equal(L.inspections.length, 1); assert.equal(L.inspections[0].general, 'reparar');

    // 3) exportar o PDF: o relatório tem o problema do funcionário, a resposta, a foto e a assinatura
    const full = await rev('GET', `/api/manutencao/vistorias/${v.json.id}`);
    assert.equal(full.status, 200);
    const html = inspectionHtml(full.json, (k) => ({ asturias: 'Astúrias' }[k] ?? k));
    assert.match(html, /REVISIÓN DE ALOJAMIENTO/);
    assert.match(html, /Piso Ficticio Centro · Calle Inventada 1, Oviedo/);
    assert.match(html, /PENDIENTES ANTERIORES/);
    assert.match(html, /El calentador no calienta<\/td><td>\d{2}\/\d{2}\/\d{4}<\/td><td class="ko">Todavía no<\/td><td>Sigue sin agua caliente/);
    assert.match(html, /Firma del supervisor/); assert.ok(html.includes(SIGN));
    const imgs = [...html.matchAll(/\/api\/manutencao\/foto\/(\d+)/g)].map((m) => Number(m[1]));
    assert.equal(imgs.length, 3); // as 2 fotos do funcionário + a tirada na vistoria
    assert.deepEqual(imgs.slice(0, 2), p.photos);
    for (const id of imgs) assert.equal((await rev('GET', `/api/manutencao/foto/${id}`)).status, 200); // cada foto do PDF abre
    assert.equal([...html.matchAll(/<figcaption>El calentador no calienta<\/figcaption>/g)].length, 3);
    assert.match(html, /☐ Todo bien<\/span><span><b class="y">✔<\/b> Hay problemas que reparar/);
    assert.match(html, /Astúrias/);

    assert.equal((await rev('POST', `/api/manutencao/${p.id}`, { action: 'fotos', photos: [jpeg()] })).status, 200);
    assert.equal((await rev('GET', `/api/manutencao/vistorias/${v.json.id}`)).json.photos.length, 3); // foto posterior não muda o relatório já feito

    // 4) marcar como tratado: tem de dizer o que foi feito; datas e valor validados
    const treat = (body) => rev('POST', `/api/manutencao/${p.id}`, { action: 'tratar', resolved_on: day(), cost: '120,50', resolution: 'Canalizador cambió el termostato del calentador', ...body });
    assert.match((await treat({ resolution: '' })).json.error, /O que foi feito/);
    assert.match((await treat({ resolved_on: day(-30) })).json.error, /antes da ocorrência/);
    assert.match((await treat({ resolved_on: day(2) })).json.error, /futuro/);
    assert.match((await treat({ cost: 'abc' })).json.error, /Valor gasto/);
    assert.equal((await rev('POST', `/api/manutencao/${p.id}`, { action: 'em_curso' })).status, 200);
    assert.equal((await treat({})).status, 200);
    p2 = (await rev('GET', '/api/manutencao')).json.issues.find((x) => x.id === p.id);
    assert.equal(p2.status, 'tratada'); assert.equal(p2.cost, 120.5); assert.equal(p2.resolved_on, day());
    assert.equal(p2.resolution, 'Canalizador cambió el termostato del calentador');
    assert.match(p2.hist.at(-1).text, /Tratada a .* · 120,5 €: Canalizador cambió/);
    assert.deepEqual(p2.hist.map((x) => x.text.split(/[: ]/)[0]), ['Registada', 'Vistoria', '1', 'Em', 'Tratada']);
    assert.match((await treat({})).json.error, /já não está aberta/); // não se trata duas vezes
    // fica no histórico de edições e sai da lista de abertas, do menu e da próxima vistoria
    assert.ok((await g('GET', `/api/audit?house=${house}`)).json.some((a) => a.entity === 'maint' && /Tratada .*120,5 €/.test(a.summary)));
    assert.equal((await rev('GET', '/api/data')).json.maintOpen.length, 0);
    assert.equal((await rev('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).json.open.length, 0);
  } finally { server.close(); }
});

test('percurso: a vistoria seguinte confirma «resolvida» → fecha com a data da visita; relatório em português', async () => {
  const { server, login, house, token, worker } = await setup();
  try {
    const rev = await login('rev@t.pt');
    assert.equal((await worker(token, { text: 'A janela do quarto não fecha', photos: [] })).status, 200);
    const id = (await rev('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).json.open[0].id;
    const v = await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id, resolved: true, obs: 'Trocado o fecho' }], { lang: 'pt' }));
    assert.equal(v.status, 200, JSON.stringify(v.json)); assert.equal(v.json.resolved, 1);
    const p = (await rev('GET', '/api/manutencao')).json.issues.find((x) => x.id === id);
    assert.equal(p.status, 'tratada'); assert.equal(p.resolved_on, day()); assert.match(p.resolution, /confirmada resolvida — Trocado o fecho/);
    const html = inspectionHtml((await rev('GET', `/api/manutencao/vistorias/${v.json.id}`)).json);
    assert.match(html, /VISTORIA AO ALOJAMENTO/); assert.match(html, /PENDÊNCIAS ANTERIORES/);
    assert.match(html, /A janela do quarto não fecha<\/td><td>[\d/]+<\/td><td class="ok">Resolvida<\/td><td>Trocado o fecho/);
    assert.match(html, /<b class="y">✔<\/b> Tudo bem/);
    // a vistoria pode cruzar também pendências vindas de outra vistoria: «Mal» cria nova, a seguinte resolve-a
    const v2 = await rev('POST', '/api/manutencao/vistorias', visit(house, [], { items: { ...allOk(), pragas: { st: 'mal', obs: 'Cucarachas en la cocina' } }, general: 'reparar' }));
    assert.equal(v2.json.created, 1);
    const open = (await rev('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).json.open;
    assert.deepEqual(open.map((x) => [x.title, x.source]), [['Pragas (baratas, percevejos, roedores)', 'vistoria']]);
  } finally { server.close(); }
});

test('link do funcionário: foto ilegível não perde a lista, só foto, sem problema, reenvio e link antigo', async () => {
  const { server, login, house, token, newLink, worker } = await setup();
  try {
    const rev = await login('rev@t.pt');
    // sem texto nem foto: lista recebida, nenhuma pendência
    assert.equal((await worker(token, { text: '   ', photos: [] })).status, 200);
    assert.equal((await worker(token, undefined)).status, 200);
    assert.equal((await rev('GET', '/api/manutencao')).json.issues.length, 0);
    // foto ilegível (PNG, HEIC…) + uma boa: a lista e o problema entram, a ilegível fica de fora e anotada
    assert.equal((await worker(token, { text: 'Fuga de agua bajo el fregadero', photos: ['data:image/png;base64,AAAA', 'lixo', jpeg()] })).status, 200);
    let L = (await rev('GET', '/api/manutencao')).json.issues;
    assert.equal(L.length, 1); assert.equal(L[0].photos.length, 1);
    assert.match(L[0].hist.map((x) => x.text).join(' | '), /2 foto\(s\) não se puderam ler/);
    assert.ok((await rev('GET', '/api/data')).json.checkins.some((c) => c.answered_at)); // a lista ficou mesmo guardada
    // reenviar a mesma lista atualiza a mesma pendência (sem duplicar) e troca as fotos do funcionário
    assert.equal((await worker(token, { text: 'Fuga de agua bajo el fregadero, ya hay charco', photos: [jpeg(), jpeg()] })).status, 200);
    L = (await rev('GET', '/api/manutencao')).json.issues;
    assert.equal(L.length, 1); assert.equal(L[0].title, 'Fuga de agua bajo el fregadero, ya hay charco'); assert.equal(L[0].photos.length, 2);
    // só uma foto, sem texto, num link novo → nova pendência com título por omissão
    const t2 = await newLink();
    assert.equal((await worker(t2, { text: '', photos: [jpeg()] })).status, 200);
    L = (await rev('GET', '/api/manutencao')).json.issues;
    assert.equal(L.length, 2); assert.ok(L.some((x) => x.title === 'Problema com foto (sem descrição)'));
    // link nunca respondido e substituído por outro: fica anulado, não aceita nada nem cria pendências
    const t3 = await newLink(); await newLink();
    assert.equal((await worker(t3, { text: 'Isto não pode entrar', photos: [] })).status, 404);
    assert.equal((await rev('GET', '/api/manutencao')).json.issues.length, 2);
    // a pendência do funcionário tratada não é reaberta por um reenvio: o reenvio cria outra
    const id = L.find((x) => x.checkin_id && x.title.startsWith('Problema com foto')).id;
    assert.equal((await rev('POST', `/api/manutencao/${id}`, { action: 'tratar', resolved_on: day(), cost: '', resolution: 'Visto no local' })).status, 200);
    assert.equal((await worker(t2, { text: 'Outra vez o mesmo', photos: [] })).status, 200);
    L = (await rev('GET', '/api/manutencao')).json.issues;
    assert.equal(L.find((x) => x.id === id).status, 'tratada'); assert.equal(L.length, 3);
    assert.equal(L.find((x) => x.id === id).cost, null); // sem valor indicado
  } finally { server.close(); }
});

test('relatório: texto escrito na app nunca vira código na janela do PDF', async () => {
  const { server, login, house, token, worker } = await setup();
  try {
    const rev = await login('rev@t.pt');
    const evil = '<img src=x onerror=alert(1)>"\'&';
    assert.equal((await worker(token, { text: evil, photos: [] })).status, 200);
    const id = (await rev('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).json.open[0].id;
    const v = await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id, resolved: false, obs: evil }], { problems: [{ text: `Persiana ${evil}`, reported: evil }], supervisor: `Rev ${evil}`, general: 'reparar' }));
    assert.equal(v.status, 200, JSON.stringify(v.json));
    const html = inspectionHtml((await rev('GET', `/api/manutencao/vistorias/${v.json.id}`)).json);
    assert.ok(!html.includes('<img src=x'), 'HTML não escapado');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
  } finally { server.close(); }
});

test('permissões: só quem gere o alojamento vê, revê, exporta e trata; o diretor não', async () => {
  const { server, base, login, house, token, worker } = await setup();
  try {
    const rev = await login('rev@t.pt'), cat = await login('cat@t.pt'), adm = await login('adm@t.pt'), dir = await login('dir@t.pt');
    assert.equal((await worker(token, { text: 'Persiana rota', photos: [jpeg()] })).status, 200);
    const p = (await rev('GET', '/api/manutencao')).json.issues[0];
    const v = await rev('POST', '/api/manutencao/vistorias', visit(house, [{ id: p.id, resolved: false }]));
    // coordenador de outra delegação: não vê nada, não abre a vistoria, o PDF nem as fotos, não trata
    assert.equal((await cat('GET', '/api/manutencao')).json.issues.length, 0);
    assert.equal((await cat('GET', `/api/manutencao/vistoria/inicio?house=${house}`)).status, 404);
    assert.equal((await cat('GET', `/api/manutencao/vistorias/${v.json.id}`)).status, 404);
    assert.equal((await cat('GET', `/api/manutencao/foto/${p.photos[0]}`)).status, 404);
    assert.equal((await cat('POST', `/api/manutencao/${p.id}`, { action: 'tratar', resolved_on: day(), resolution: 'x' })).status, 404);
    // administrativo da delegação: vê e trata
    assert.equal((await adm('GET', '/api/manutencao')).json.issues.length, 1);
    assert.equal((await adm('GET', `/api/manutencao/vistorias/${v.json.id}`)).status, 200);
    // diretor: não tem a manutenção
    for (const pth of ['/api/manutencao', `/api/manutencao/vistorias/${v.json.id}`, `/api/manutencao/foto/${p.photos[0]}`]) assert.equal((await dir('GET', pth)).status, 404);
    assert.equal((await dir('POST', `/api/manutencao/${p.id}`, { action: 'em_curso' })).status, 403);
    assert.equal((await adm('POST', `/api/manutencao/${p.id}`, { action: 'tratar', resolved_on: day(), cost: '0', resolution: 'Persiana reparada pelo senhorio' })).status, 200);
    assert.equal((await rev('GET', '/api/manutencao')).json.issues[0].status, 'tratada');
    // sem sessão: nada
    for (const pth of ['/api/manutencao', `/api/manutencao/foto/${p.photos[0]}`, `/api/manutencao/vistorias/${v.json.id}`]) assert.equal((await fetch(base + pth)).status, 401);
  } finally { server.close(); }
});
