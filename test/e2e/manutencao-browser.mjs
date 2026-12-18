// Teste no browser (não corre no «npm test»): percurso real da manutenção com Chrome.
// funcionário avisa no link (telemóvel, com foto) → revisor vê na vistoria, responde e assina → PDF (texto, foto do funcionário, assinatura)
// → Manutenção: marcar como tratada com valor e o que foi feito → a vistoria seguinte já não a mostra.
// Só com dados fictícios: servidor local com a BD de demonstração (npm run seed:demo), NUNCA contra o site real.
// Correr:  npm i --no-save puppeteer-core  e depois  node test/e2e/manutencao-browser.mjs
// Opções (variáveis de ambiente): E2E_URL (http://localhost:3105), E2E_EMAIL / E2E_PASS (conta de teste), E2E_CHROME (caminho do Chrome).
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
const B = process.env.E2E_URL ?? 'http://localhost:3105', LOGO = fileURLToPath(new URL('../../public/logo.jpg', import.meta.url)), TAG = `teste ${Date.now() % 100000}`;
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(B)) { console.error('Só contra um servidor local com dados fictícios.'); process.exit(2); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✖'} ${msg}`); if (!cond) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.E2E_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', timeout: 120000, protocolTimeout: 60000 });
const ctx = await browser.createBrowserContext(); const errs = [];
const page = async (w, hgt, mobile) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/422|geocod/i.test(m.text())) errs.push(m.text()); }); await p.setViewport({ width: w, height: hgt, isMobile: mobile, hasTouch: mobile }); return p; };
// sessão do revisor (master) e link novo para um alojamento com ocupantes (dados fictícios)
const rev = await page(390, 844, true);
await rev.goto(B, { waitUntil: 'networkidle0' }); await rev.type('input[type=email]', process.env.E2E_EMAIL ?? 'master@teste.local'); await rev.type('input[type=password]', process.env.E2E_PASS ?? 'fonsat1234'); await Promise.all([rev.keyboard.press('Enter'), rev.waitForNetworkIdle()]);
const { houseId, houseName, url } = await rev.evaluate(async () => {
  const csrf = (await (await fetch('/api/auth/me')).json()).csrf;
  const d = await (await fetch('/api/data')).json(); const t = new Date().toISOString().slice(0, 10);
  const cur = d.stays.filter((s) => s.start_date <= t && (!s.end_date || s.end_date > t));
  const h = d.houses.find((x) => x.responsible_id && cur.some((s) => s.house_id === x.id && s.worker_id === x.responsible_id) && x.name.startsWith('Oviedo')) ?? d.houses.find((x) => x.responsible_id);
  const r = await (await fetch(`/api/houses/${h.id}/checkin`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: '{}' })).json();
  return { houseId: h.id, houseName: h.name, url: r.url };
});
ok(!!url, `link criado para «${houseName}»`);
// 1) funcionário no telemóvel: escreve o problema, tira foto, envia
const wk = await page(390, 844, true);
await wk.goto(url, { waitUntil: 'networkidle0' });
await wk.type('textarea[aria-label]', `El horno no enciende (${TAG})`);
await (await wk.$('input[type=file]')).uploadFile(LOGO); await wk.waitForSelector('.thumbs img');
ok((await wk.$$('.thumbs img')).length === 1, 'funcionário: foto aparece em miniatura antes de enviar');
await wk.evaluate(() => [...document.querySelectorAll('.btn')].find((b) => /Enviar/.test(b.textContent)).click()); await wk.waitForSelector('.done', { timeout: 20000 });
ok(true, 'funcionário: lista enviada («¡Gracias!»)');
// 2) revisor abre a vistoria desse alojamento: o problema está lá, com a foto
await rev.bringToFront(); await rev.goto(`${B}/#/vistoria`); await rev.waitForSelector('.mhpick input'); await rev.type('.mhpick input', houseName.slice(0, 8)); await wait(300);
await rev.evaluate((n) => [...document.querySelectorAll('ul.mhouses button')].find((b) => b.querySelector('b').textContent === n).click(), houseName);
await rev.waitForSelector('.vwiz'); await wait(500); await rev.click('.vfoot .vnext'); await wait(300); // passo 2: pendências
await rev.evaluate((tag) => [...document.querySelectorAll('.vpend')].find((x) => x.innerText.includes(tag))?.scrollIntoView({ block: 'center' }), TAG); await wait(1500);
const pend = await rev.evaluate((tag) => { const el = [...document.querySelectorAll('.vpend')].find((x) => x.innerText.includes(tag)); return el ? { txt: el.innerText.replace(/\s+/g, ' '), img: [...el.querySelectorAll('img')].map((i) => i.naturalWidth) } : null; }, TAG);
ok(!!pend, `revisor: o aviso do funcionário aparece na vistoria (${pend?.txt.slice(0, 70)}…)`);
ok(pend?.img.length === 1 && pend.img[0] > 0, 'revisor: a foto do funcionário carrega na vistoria');
// responde: esta «Todavía no» (com nota), as outras pendências «Resuelto», tudo «Bien»
await rev.evaluate((tag) => { document.querySelectorAll('.vpend').forEach((el) => el.querySelector(el.innerText.includes(tag) ? '.mtg .no' : '.mtg .yes').click()); }, TAG);
await rev.evaluate((tag) => { const el = [...document.querySelectorAll('.vpend')].find((x) => x.innerText.includes(tag)); const i = el.querySelector('input[type=text]'); i.value = 'Falta pieza del técnico'; i.dispatchEvent(new Event('input')); }, TAG);
// passos seguintes: «Tudo bem nesta secção» em cada um até ao último (rever e assinar)
while (await rev.$('.vfoot .vnext')) { await rev.evaluate(() => document.querySelector('.vallok')?.click()); await wait(150); await rev.click('.vfoot .vnext'); await wait(250); }
ok(await rev.evaluate(() => !document.querySelector('ul.vsum li.miss')), 'revisor: no resumo final não falta nenhum ponto');
await rev.evaluate(() => [...document.querySelectorAll('.vgen button')].find((b) => b.classList.contains('g-reparar')).click());
ok(await rev.evaluate(() => document.querySelector('.vfoot .btn.pri').disabled), 'revisor: sem assinatura o botão de enviar está bloqueado');
await rev.click('.vsignbtn'); await rev.waitForSelector('canvas.vsigncv'); await wait(300); const bb = await (await rev.$('canvas.vsigncv')).boundingBox();
await rev.mouse.move(bb.x + 20, bb.y + 50); await rev.mouse.down(); for (let i = 0; i < 25; i++) await rev.mouse.move(bb.x + 20 + i * 10, bb.y + 50 + Math.sin(i / 3) * 20); await rev.mouse.up();
await rev.click('.vsignft .btn.pri'); await wait(300);
ok(!(await rev.evaluate(() => document.querySelector('.vfoot .btn.pri').disabled)), 'revisor: depois de assinar o botão fica ativo');
await rev.click('.vfoot .btn.pri'); await rev.waitForSelector('.vdone, .alert.bad', { timeout: 20000 });
const res = await rev.evaluate(() => (document.querySelector('.vdone') ?? document.querySelector('.alert.bad')).innerText.replace(/\s+/g, ' '));
ok(/enviada/.test(res), `revisor: vistoria enviada (${res.slice(0, 80)})`);
// 3) exportar PDF: a janela do relatório tem o aviso do funcionário, a resposta, a foto e a assinatura
await rev.evaluate(() => { const o = window.open; window.open = (...a) => { const w = o.apply(window, a); w.print = () => { window.__printed = 1; }; return w; }; });
const popup = new Promise((r) => ctx.once('targetcreated', async (t) => r(await t.page())));
await rev.evaluate(() => [...document.querySelectorAll('.vdone button')].find((b) => /PDF/.test(b.textContent)).click());
const pdf = await popup; await pdf.waitForSelector('.pg', { timeout: 20000 }); await wait(1500);
const rep = await pdf.evaluate((tag) => ({ title: document.title, row: [...document.querySelectorAll('tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).find((t) => t.includes(tag)) ?? '',
  imgs: [...document.images].map((i) => [i.getAttribute('src').slice(0, 30), i.naturalWidth]), sign: [...document.images].some((i) => i.src.startsWith('data:image/png') && i.naturalWidth > 0) }), TAG);
ok(/REVISIÓN DE ALOJAMIENTO|VISTORIA/.test(await pdf.evaluate(() => document.body.innerText)), `PDF: abre o relatório («${rep.title}»)`);
ok(/Todavía no|Ainda não/.test(rep.row) && /Falta pieza del técnico/.test(rep.row), `PDF: linha do aviso com a resposta e a nota (${rep.row})`);
ok(rep.imgs.every(([, w]) => w > 0), `PDF: todas as imagens carregam (${rep.imgs.length}: logótipo, fotos e assinatura)`); ok(await pdf.evaluate((tag) => [...document.querySelectorAll('figcaption')].some((f) => f.textContent.includes(tag)), TAG), 'PDF: inclui a foto enviada pelo funcionário, com o nome do problema');
ok(rep.sign, 'PDF: assinatura incluída');
ok(await rev.evaluate(() => window.__printed === 1), 'PDF: a impressão («Guardar como PDF») é chamada');
await pdf.bringToFront(); await pdf.close(); await rev.bringToFront();
// 4) Manutenção: encontra a pendência, marca como tratada com valor e o que foi feito
await rev.setViewport({ width: 1440, height: 900 });
await rev.goto(`${B}/#/manutencao`); await rev.waitForSelector('tbody tr.link', { timeout: 20000 });
await rev.evaluate(() => [...document.querySelectorAll('.seg button')].find((b) => /^Por resolver/.test(b.textContent))?.click()); await wait(300);
await rev.type('.toolbar .grow input', TAG); await wait(400);
const rows = await rev.evaluate(() => [...document.querySelectorAll('tbody tr.link')].map((r) => r.innerText.replace(/\s+/g, ' ')));
ok(rows.length === 1 && /Responsável/.test(rows[0]) && /Aberta/.test(rows[0]), `Manutenção: aparece aberta, origem Responsável (${rows[0]})`);
await rev.click('tbody tr.link'); await rev.waitForSelector('dialog.dlg');
const hist = await rev.evaluate(() => { document.querySelector('.mhist').open = true; return document.querySelector('.mhist').innerText.replace(/\s+/g, ' '); });
ok(/continua por resolver — Falta pieza del técnico/.test(hist), 'Manutenção: o histórico mostra o que o revisor disse na vistoria');
ok(await rev.evaluate(() => document.querySelectorAll('dialog .mphotos img').length) === 1, 'Manutenção: a foto do funcionário está na ficha');
await rev.evaluate(() => [...document.querySelectorAll('dialog button')].find((b) => /Marcar como tratada/.test(b.textContent)).click()); await wait(200);
await rev.evaluate(() => [...document.querySelectorAll('dialog button')].find((b) => /Guardar como tratada/.test(b.textContent)).click()); await wait(500);
ok(/O que foi feito: obrigatório/.test(await rev.evaluate(() => document.querySelector('dialog').innerText)), 'Manutenção: sem dizer o que foi feito não grava');
await rev.type('dialog input[inputmode=decimal]', '75,40'); await rev.type('dialog textarea', 'Técnico trocou a resistência do forno');
await rev.evaluate(() => [...document.querySelectorAll('dialog button')].find((b) => /Guardar como tratada/.test(b.textContent)).click());
await rev.waitForFunction(() => !document.querySelector('dialog.dlg'), { timeout: 15000 }); await wait(800);
await rev.evaluate(() => [...document.querySelectorAll('.seg button')].find((b) => /^Tratadas/.test(b.textContent)).click()); await wait(400);
const done = await rev.evaluate(() => [...document.querySelectorAll('tbody tr.link')].map((r) => r.innerText.replace(/\s+/g, ' ')));
ok(done.length === 1 && /Tratada/.test(done[0]) && /75,40 €/.test(done[0]), `Manutenção: em «Tratadas» com o valor (${done[0]})`);
await rev.click('tbody tr.link'); await rev.waitForSelector('dialog.dlg');
const ficha = await rev.evaluate(() => document.querySelector('dialog').innerText.replace(/\s+/g, ' '));
ok(/O que foi feito Técnico trocou a resistência do forno/.test(ficha) && /Valor gasto 75,40 €/.test(ficha), 'Manutenção: a ficha mostra como foi feito e o valor');
await rev.keyboard.press('Escape');
const k = await rev.evaluate(() => [...document.querySelectorAll('.kpi')].map((x) => x.innerText.replace(/\s+/g, ' ')).join(' | '));
ok(/Gasto em manutenção/.test(k), `Manutenção: cartões atualizados (${k})`);
// a pendência já não aparece na vistoria seguinte desse alojamento
await rev.goto(`${B}/#/vistoria/${houseId}`); await rev.waitForSelector('.vwiz'); await wait(600); await rev.click('.vfoot .vnext'); await wait(300);
ok(!(await rev.evaluate((tag) => document.body.innerText.includes(tag), TAG)), 'vistoria seguinte: a pendência tratada já não aparece');
ok(errs.length === 0, `sem erros na página${errs.length ? `: ${errs.join(' | ')}` : ''}`);
await browser.close();
