// Controlo de frota do escritório (Excel «CONTROLE FROTA TARJETA»): que cartão de combustível está em que viatura.
// Só o master importa. A app compara com as associações/sugestões e:
//  - associa os cartões em que a folha coincide (ou é a única informação), depois de o master rever;
//  - guarda a informação do escritório para alertar quando a app «não coincide com a informação do escritório»;
//  - os cartões administrativos só são listados (resolvem-se à mão).
// O ficheiro não é guardado; só a tabela cartão → viatura do escritório (fleet_office_cards).
import ExcelJS from 'exceljs';
import { plateKey } from './frota.js';
import { fuelReport, cardKind, linkCard } from './combustivel.js';

// Gralha evidente na folha: a matrícula do escritório não existe na frota e difere da real só num carácter
// ou em dois caracteres seguidos trocados (ex.: BT-07-EU ↔ BT-07-UE, 4744-JRZ ↔ 4744JR2, 5293-JMH ↔ 5993JMH).
export function isTypo(a, b) {
  const x = plateKey(a), y = plateKey(b);
  if (x === y || x.length !== y.length) return false;
  const d = [...x].map((ch, i) => (ch !== y[i] ? i : -1)).filter((i) => i >= 0);
  return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && x[d[0]] === y[d[1]] && x[d[1]] === y[d[0]]);
}
// Mesma viatura: igual, ou gralha (uma das duas matrículas não existe na frota, por isso não são duas viaturas reais).
const samePlate = (a, b, inFleet) => plateKey(a) === plateKey(b) || (!(inFleet.has(plateKey(a)) && inFleet.has(plateKey(b))) && isTypo(a, b));
const fail = (status, message) => Object.assign(new Error(message), { status });
const cell = (v) => String(v && typeof v === 'object' ? (v.richText ? v.richText.map((x) => x.text).join('') : v.result ?? v.text ?? '') : v ?? '').trim();
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Secção da folha → tipo de associação (viatura com Cartrack é sempre «frota»). */
export const OFFICE_SECTIONS = { particulares: 'Veículos particulares (funcionários)', propria: 'Frota própria', alugada: 'Frota alugada', administracao: 'Veículos da administração', outra: 'Outra' };
const sectionOf = (t) => { const s = norm(t); return /PARTICULAR/.test(s) ? 'particulares' : /ALUGAD/.test(s) ? 'alugada' : /PROPRIA/.test(s) ? 'propria' : /ADMINISTRA/.test(s) ? 'administracao' : 'outra'; };

/** Lê o livro: a folha de controlo mais recente («ATUALIZADA dd-mm») e a «DADOS 2»/«DADOS» (n.º completo do cartão → cartão). */
export async function parseOffice(buf) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { throw fail(422, 'Não foi possível ler o ficheiro. Se tiver palavra-passe, retire-a no Excel e volte a importar.'); }
  const header = (ws) => { for (let r = 1; r <= Math.min(10, ws.rowCount); r++) { const v = Array.from(ws.getRow(r).values.slice(1), cell).map(norm); const ic = v.findIndex((x) => /^COCHE$|^VIATURA$|^VEICULO$/.test(x)), it = v.findIndex((x) => /MATRICULA TARJETA|CARTAO/.test(x)); if (ic >= 0 && it >= 0) return { row: r, ic, it, im: v.findIndex((x) => x === 'MARCA'), io: v.findIndex((x) => x === 'MODELO') }; } return null; };
  const candidates = wb.worksheets.map((ws) => ({ ws, h: header(ws), m: /(\d{1,2})\s*-\s*(\d{1,2})/.exec(ws.name) })).filter((x) => x.h);
  if (!candidates.length) throw fail(422, 'Não encontrei a folha de controlo (colunas «COCHE» e «MATRICULA TARJETA»).');
  // a mais recente pelo «dd-mm» do nome; sem data, a última do livro
  const score = (x) => (x.m ? Number(x.m[2]) * 100 + Number(x.m[1]) : -1);
  const pick = candidates.reduce((a, b) => (score(b) > score(a) || (score(b) === score(a) && candidates.indexOf(b) > candidates.indexOf(a)) ? b : a));
  const { ws, h } = pick;
  const rows = []; let section = 'outra', sectionTxt = '';
  ws.eachRow((r, i) => {
    if (i <= h.row) return;
    const v = Array.from(r.values.slice(1), cell);
    if (v[0] && v.filter((x) => x === v[0]).length >= 3) { section = sectionOf(v[0]); sectionTxt = v[0]; return; } // linha de título da secção (células unidas)
    const plate = v[h.ic] ?? '', card = v[h.it] ?? '';
    if (!plate && !card) return;
    rows.push({ section, sectionTxt, plate: plate.toUpperCase(), card: card.toUpperCase(), brand: h.im >= 0 ? v[h.im] ?? '' : '', model: h.io >= 0 ? v[h.io] ?? '' : '' });
  });
  const numbers = new Map(); // «515798002-A» → últimos 4 do número
  for (const ws2 of wb.worksheets.filter((w) => /^DADOS/i.test(w.name))) ws2.eachRow((r, i) => { if (i === 1) return; const v = Array.from(r.values.slice(1), cell); const num = v[0].replace(/\D/g, ''); if (num.length >= 8 && v[1]) numbers.set(plateKey(v[1]), num.slice(-4)); });
  return { sheet: ws.name, rows, numbers };
}

/** Rótulo do cartão na app a partir do da folha. Administrativos «515798002-A» → «515798002-<últimos 4>» (pela folha DADOS). */
function appLabel(card, numbers) {
  const k = plateKey(card);
  if (!k) return null;
  if (/^\d{6,}[A-Z]$/.test(k)) { const l4 = numbers.get(k); return l4 ? `${k.slice(0, -1)}-${l4}` : null; }
  return k;
}

/** Compara a folha com a app. Não grava nada. */
export async function officePlan(db, buf) {
  const { sheet, rows, numbers } = await parseOffice(buf);
  const range = await db.get('SELECT MIN(at) a, MAX(at) b FROM fuel_tx');
  const rep = range.a ? await fuelReport(db, { from: `${range.a.slice(0, 10)}T00:00:00.000Z`, to: new Date(+new Date(range.b) + 864e5).toISOString() }) : { cards: [], suggestions: [], fleet: [] };
  const cards = new Map(rep.cards.map((c) => [c.label, c]));
  const sug = new Map(rep.suggestions.filter((s) => s.plate).map((s) => [s.label, s]));
  // com Cartrack: na lista atual da frota ou com abastecimentos detetados pela centralina
  const inFleet = new Set([...rep.fleet.map((v) => plateKey(v.plate)), ...(await db.all('SELECT DISTINCT plate FROM fleet_fills')).map((r) => plateKey(r.plate))]);
  // cartão em mais de uma viatura na folha → não se associa (conflito no próprio escritório)
  const platesOf = new Map();
  for (const r of rows) { const l = appLabel(r.card, numbers), pk = plateKey(r.plate); if (l && pk) { if (!platesOf.has(l)) platesOf.set(l, new Set()); platesOf.get(l).add(pk); } }
  const done = new Set();
  const first = new Map((await db.all('SELECT label, MIN(at) a FROM fuel_tx GROUP BY label')).map((r) => [r.label, r.a.slice(0, 10)]));
  const items = [], admin = [], seen = new Set();
  for (const r of rows) {
    const label = appLabel(r.card, numbers), c = label ? cards.get(label) : null, kind = c?.kind ?? (label ? cardKind(label) : null), pk = plateKey(r.plate);
    if (label) seen.add(label);
    if (label && pk && done.has(`${label}|${pk}`)) continue; // linha repetida (mesmo cartão e viatura)
    if (label && pk) done.add(`${label}|${pk}`);
    const base = { label, sheetCard: r.card, plate: r.plate, brand: r.brand, model: r.model, section: r.section, n: c?.n ?? 0, litres: c?.litres ?? 0 };
    if (kind === 'administrativo' || /^\d{6,}-?[A-Z]?$/.test(plateKey(r.card))) { admin.push({ ...base, last4: label?.split('-')[1] ?? null, current: c?.current ?? null }); continue; }
    if (!label) { items.push({ ...base, action: 'sem_cartao', why: 'Linha da folha sem cartão' }); continue; }
    if (!pk) { items.push({ ...base, action: 'sem_viatura', why: 'Linha da folha sem viatura' }); continue; }
    if (!c) { items.push({ ...base, action: 'sem_abastecimentos', why: 'Cartão sem abastecimentos nos extratos importados' }); continue; }
    const type = r.section === 'particulares' ? 'funcionario' : inFleet.has(pk) ? 'frota' : 'alugado';
    const cur = c.current && c.current.type !== 'nenhum' && c.current.plate ? plateKey(c.current.plate) : null;
    const s = sug.get(label);
    const app = cur ? { plate: c.current.plate, source: 'associado' } : kind === 'matricula' ? { plate: label, source: 'cartao' } : s ? { plate: s.plate, source: 'sugestao', hits: s.hits, of: s.of } : null;
    const since = first.get(label) ?? new Date().toISOString().slice(0, 10);
    const entry = { ...base, kind, type, since, app };
    if ((platesOf.get(label)?.size ?? 0) > 1) { items.push({ ...entry, action: 'nao_coincide', why: `O escritório tem este cartão em ${platesOf.get(label).size} viaturas` }); continue; }
    if (app && plateKey(app.plate) !== pk && samePlate(app.plate, r.plate, inFleet)) {
      // gralha: associa à matrícula real (a que existe na frota; se nenhuma existir, a da folha)
      const real = inFleet.has(plateKey(app.plate)) && !inFleet.has(pk) ? app.plate : r.plate;
      const done = app.source === 'associado' && plateKey(app.plate) === plateKey(real);
      items.push({ ...entry, plate: real, typo: r.plate, type: r.section === 'particulares' ? 'funcionario' : inFleet.has(plateKey(real)) ? 'frota' : 'alugado', action: done ? 'ja' : 'associar', why: `Gralha evidente: a folha diz ${r.plate}, a viatura é ${real}` });
      continue;
    }
    if (app && samePlate(app.plate, r.plate, inFleet)) items.push({ ...entry, action: app.source === 'sugestao' ? 'associar' : 'ja', why: app.source === 'associado' ? 'Já associado à mesma viatura' : app.source === 'cartao' ? 'Cartão com a matrícula da própria viatura' : 'A sugestão da app coincide com a folha' });
    else if (r.section === 'particulares') items.push({ ...entry, action: 'associar', why: 'Viatura de funcionário (sem rastreio)' });
    else if (!app) items.push({ ...entry, action: 'associar', why: 'Só a folha indica a viatura (a app não tem sugestão)' });
    else items.push({ ...entry, action: 'nao_coincide', why: app.source === 'associado' ? 'Associado na app a outra viatura' : app.source === 'cartao' ? 'O cartão tem a matrícula de outra viatura' : 'A sugestão da app aponta outra viatura' });
  }
  const missing = rep.cards.filter((c) => c.kind !== 'matricula' && c.kind !== 'administrativo' && c.n && !seen.has(c.label))
    .map((c) => ({ label: c.label, n: c.n, litres: c.litres, app: sug.get(c.label) ? { plate: sug.get(c.label).plate, hits: sug.get(c.label).hits, of: sug.get(c.label).of } : null }));
  // sem Cartrack as sugestões e a lista da frota ficam incompletas: o ecrã avisa e não pré-marca o que só a folha indica
  return { sheet, items, admin, missing, sections: OFFICE_SECTIONS, cartrack: rep.fleetError ?? null };
}

/** Grava a informação do escritório e associa os cartões escolhidos (só os que o plano marca «associar»). */
export async function officeApply(db, user, buf, labels) {
  const plan = await officePlan(db, buf);
  const want = new Set(Array.isArray(labels) ? labels.map(String) : []);
  const now = new Date().toISOString(), who = user.name ?? user.email;
  // tabela do escritório: substituída por inteiro (a folha mais recente é a referência)
  await db.run('DELETE FROM fleet_office_cards');
  const byLabel = new Map();
  for (const x of [...plan.items, ...plan.admin]) if (x.label && x.plate) { const e = byLabel.get(x.label) ?? { ...x, plates: [] }; e.plates.push(x.plate); byLabel.set(x.label, e); }
  for (const [label, x] of byLabel) await db.run('INSERT INTO fleet_office_cards(label, plate, section, brand, model, sheet, by_user, at) VALUES (?,?,?,?,?,?,?,?)',
    [label, [...new Set(x.plates)].join(' / '), x.section, x.brand ?? '', x.model ?? '', plan.sheet, who, now]);
  const done = [], failed = [];
  for (const x of plan.items.filter((i) => i.action === 'associar' && want.has(i.label))) {
    try { await linkCard(db, user, { label: x.label, type: x.type, plate: x.plate, since: x.since }); done.push(x); }
    catch (e) { failed.push({ label: x.label, error: e.message }); }
  }
  return { sheet: plan.sheet, linked: done.length, failed, office: byLabel.size, done: done.map((x) => ({ label: x.label, plate: x.plate, type: x.type, since: x.since })) };
}

/** Cartões em que a app não coincide com o escritório (para os alertas). Administrativos ficam de fora (resolvem-se à mão). */
export async function officeMismatches(db, cards, suggestions, fleetPlates = []) {
  const office = await db.all('SELECT * FROM fleet_office_cards');
  if (!office.length) return { mismatches: [], office: null, byLabel: {} };
  const cardBy = new Map(cards.map((c) => [c.label, c])), sug = new Map(suggestions.filter((s) => s.plate).map((s) => [s.label, s]));
  const inFleet = new Set([...fleetPlates.map(plateKey), ...(await db.all('SELECT DISTINCT plate FROM fleet_fills')).map((r) => plateKey(r.plate))]);
  const out = [];
  for (const o of office) {
    const c = cardBy.get(o.label);
    if (!c || c.kind === 'administrativo') continue;
    if (o.plate.includes(' / ')) { out.push({ label: o.label, kind: c.kind, office: { plate: o.plate, section: o.section, brand: o.brand, model: o.model }, app: { plate: '—', source: 'varias' }, n: c.n, litres: c.litres }); continue; }
    const cur = c.current && c.current.type !== 'nenhum' && c.current.plate ? c.current.plate : null;
    const app = cur ? { plate: cur, source: 'associado' } : c.kind === 'matricula' ? { plate: c.label, source: 'cartao' } : sug.get(o.label) ? { plate: sug.get(o.label).plate, source: 'sugestao' } : null;
    if (app && !samePlate(app.plate, o.plate, inFleet)) out.push({ label: o.label, kind: c.kind, office: { plate: o.plate, section: o.section, brand: o.brand, model: o.model }, app, n: c.n, litres: c.litres });
  }
  const last = office.reduce((a, b) => (a.at > b.at ? a : b));
  const byLabel = Object.fromEntries(office.map((o) => [o.label, { plate: o.plate, section: o.section, brand: o.brand, model: o.model }]));
  return { mismatches: out, office: { sheet: last.sheet, at: last.at, by: last.by_user, cards: office.length }, byLabel };
}
