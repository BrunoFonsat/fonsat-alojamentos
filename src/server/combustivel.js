// Combustível (separador do Rastreio de viaturas): importar o extrato Cepsa/Moeve (.xlsx) e conciliar com os abastecimentos
// detetados pela centralina Cartrack.
// Cartões: «com matrícula» (carros próprios: o rótulo é a matrícula), «genéricos» (FONSECA01, 02…: passam de carro em carro,
// associação com histórico por data) e «administrativos» (515798002A, 002B…: secção própria; podem ter carro fixo).
// RGPD/segurança: do cartão guarda-se só o rótulo e os 4 últimos dígitos; a coluna «Descrição» não se guarda.
import ExcelJS from 'exceljs';
import { officeMismatches } from './escritorio.js';
import { createHash } from 'node:crypto';
import { fleetStatus } from './cartrack.js';
import { ensureFillsFor, plateKey } from './frota.js';
import { alertConfig } from './alertas.js';

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const DAY = 864e5;
export const MATCH_H = 3;        // abastecimento da centralina até 3 h antes/depois da transação
export const OVER_PCT = 15;      // «litros a mais»: extrato acima do detetado em mais de 15% …
export const OVER_MIN_L = 3;     // … e de 3 L
export const SMALL_L = 8;        // abaixo disto a centralina pode não detetar: não é alerta
const SENSOR_MIN = 3, SENSOR_PCT = 30; // centralina suspeita: deteta < 30% dos abastecimentos pagos (mín. 3)
const GROUP_MIN = 30;            // várias linhas do mesmo cartão em 30 min = um só abastecimento
const SUGGEST_MIN = 90;          // sugestão de viatura: abastecimento da Cartrack até 90 min …
const SUGGEST_PCT = 20;          // … com litros parecidos (±20%)

export const cardKind = (label) => (/^FONSECA\d+$/.test(plateKey(label)) ? 'generico' : /^\d{6,}[A-Z]?$/.test(plateKey(label)) ? 'administrativo' : 'matricula');
/** Cartão administrativo sem letra no extrato («515798002-»): cada cartão distingue-se pelos 4 últimos dígitos do número. */
/** Rótulo de cartão vindo do navegador: os administrativos mantêm o hífen («515798002-0433»). */
export const cardKey = (t) => { const s = String(t ?? '').trim().toUpperCase(); return /^\d{6,}-\d{4}$/.test(s) ? s : plateKey(s); };
/** Letra de um cartão administrativo: aceita «A», «-A», «515798002-A» ou «515798002 - A» → «A». */
export const cardAlias = (v) => String(v ?? '').toUpperCase().replace(/^\s*\d{6,}/, '').replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const adminLabel = (label, last4) => (/^\d{6,}$/.test(label) && last4 ? `${label}-${last4}` : label);
/** Produto → tipo: gasóleo, gasolina ou AdBlue (este não conta para litros nem alertas). */
export const fuelOf = (p) => { const s = String(p ?? '').toUpperCase(); return /ECOBLUE|ADBLUE/.test(s) ? 'adblue' : /DIESEL|GASOLEO|GASÓLEO|GASOIL/.test(s) ? 'gasoleo' : /GASOLINA|OPTIMA 9|SIN PLOMO|95|98/.test(s) ? 'gasolina' : 'outro'; };

// ---------- hora local do posto → UTC ----------
const TZ = { ESPANA: 'Europe/Madrid', 'ESPAÑA': 'Europe/Madrid', PORTUGAL: 'Europe/Lisbon' };
function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}
/** «31/10/2026 23:08:01» (hora do país do posto) → ISO UTC. */
export function stationTime(txt, country) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(txt ?? '').trim());
  if (!m) return null;
  const tz = TZ[String(country ?? '').toUpperCase().trim()] ?? 'Europe/Madrid';
  const guess = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] ?? 0));
  let t = guess - tzOffset(guess, tz);
  t = guess - tzOffset(t, tz); // segunda passagem acerta a mudança de hora
  return new Date(t).toISOString();
}

// ---------- importar ----------
const HEAD = { card: 'Cartão', label: 'Matricula', place: 'Lugar', country: 'Local', at: 'Data e hora', km: 'Quilômetros', op: 'Nº Operação', product: 'Conceito', litres: 'Litros / Unidades', amount: 'Montante Operação' };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cellText = (v) => (v == null ? '' : typeof v === 'object' ? (v.text ?? v.result ?? (v instanceof Date ? v.toISOString() : v.richText?.map((r) => r.text).join('') ?? '')) : String(v));
/** Lê o .xlsx da Cepsa (procura a linha de cabeçalho nas primeiras 10). */
export async function parseCepsa(buf) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { throw fail(422, 'Não foi possível ler o ficheiro. Use o .xlsx exportado do portal Cepsa/Moeve («transacciones-cepsa-…»).'); }
  const ws = wb.worksheets[0];
  if (!ws) throw fail(422, 'O ficheiro não tem folhas.');
  let hr = 0, col = {};
  for (let r = 1; r <= Math.min(10, ws.rowCount) && !hr; r++) {
    const vals = ws.getRow(r).values.slice(1).map((v) => norm(cellText(v)));
    const idx = Object.fromEntries(Object.entries(HEAD).map(([k, h]) => [k, vals.indexOf(norm(h))]));
    if (idx.label >= 0 && idx.at >= 0 && idx.litres >= 0) { hr = r; col = idx; }
  }
  if (!hr) throw fail(422, 'Não encontrei as colunas do extrato Cepsa (Matricula, Data e hora, Litros / Unidades). Confirme que é o ficheiro «transacciones-cepsa».');
  const rows = [], bad = [];
  for (let r = hr + 1; r <= ws.rowCount; r++) {
    const v = ws.getRow(r).values.slice(1);
    if (!v.some((x) => x != null && x !== '')) continue;
    const get = (k) => (col[k] >= 0 ? v[col[k]] : null);
    const atRaw = get('at') instanceof Date ? null : cellText(get('at'));
    const at = get('at') instanceof Date ? get('at').toISOString() : stationTime(atRaw, cellText(get('country')));
    const label = plateKey(cellText(get('label')));
    const litres = Number(String(cellText(get('litres'))).replace(',', '.'));
    if (!at || !label || !Number.isFinite(litres)) { bad.push(r); continue; }
    const cardNo = cellText(get('card')).replace(/\s/g, '');
    const km = Number(cellText(get('km')));
    const op = cellText(get('op')).trim() || createHash('sha256').update([label, at, litres, cellText(get('product')), cellText(get('amount'))].join('|')).digest('hex').slice(0, 24);
    rows.push({
      op, label: adminLabel(label, cardNo.slice(-4)), last4: cardNo.slice(-4), at, place: cellText(get('place')).trim().replace(/\s+null$/i, ''), country: cellText(get('country')).trim().replace(/^-$/, ''),
      product: cellText(get('product')).trim(), litres: Math.round(litres * 100) / 100,
      amount: Number.isFinite(Number(cellText(get('amount')))) ? Math.round(Number(cellText(get('amount'))) * 100) / 100 : null,
      km: Number.isFinite(km) && km > 0 ? km : null,
    });
  }
  return { rows, bad };
}

export async function importCepsa(db, user, body) {
  const b64 = String(body?.file ?? '');
  if (!b64) throw fail(422, 'Escolha o ficheiro do extrato (.xlsx).');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 3.5 * 1024 * 1024) throw fail(413, 'Ficheiro demasiado grande (máx. 3,5 MB).');
  const { rows, bad } = await parseCepsa(buf);
  if (!rows.length) throw fail(422, 'O ficheiro não tem transações.');
  const before = Number((await db.get('SELECT COUNT(*) n FROM fuel_tx')).n);
  const now = new Date().toISOString(), file = String(body?.name ?? '').slice(0, 200);
  const stmts = rows.map((x) => ({ sql: `INSERT OR IGNORE INTO fuel_tx(op, label, last4, at, place, country, product, litres, amount, km, file, imported_at, imported_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, args: [x.op, x.label, x.last4, x.at, x.place, x.country, x.product, x.litres, x.amount, x.km, file, now, user.name ?? user.email] }));
  for (const label of new Set(rows.map((x) => x.label))) stmts.push({ sql: 'INSERT OR IGNORE INTO fuel_cards(label, kind) VALUES (?,?)', args: [label, cardKind(label)] });
  for (let i = 0; i < stmts.length; i += 400) await (db.client?.batch ? db.client.batch(stmts.slice(i, i + 400), 'write') : Promise.all(stmts.slice(i, i + 400).map((s) => db.run(s.sql, s.args))));
  const added = Number((await db.get('SELECT COUNT(*) n FROM fuel_tx')).n) - before;
  const dates = rows.map((x) => x.at).sort();
  return { read: rows.length, added, repeated: rows.length - added, badRows: bad.length, from: dates[0], to: dates.at(-1) };
}

// ---------- associação cartão → viatura (com histórico) ----------
export const LINK_TYPES = { frota: 'Viatura da frota', funcionario: 'Carro de funcionário', alugado: 'Alugado (sem Cartrack)', nenhum: 'Sem carro' };
export async function linkCard(db, user, body) {
  const label = cardKey(body?.label);
  const type = String(body?.type ?? '');
  const since = String(body?.since ?? '');
  const plate = String(body?.plate ?? '').trim().toUpperCase();
  if (!label || !(await db.get('SELECT 1 FROM fuel_cards WHERE label=?', [label]))) throw fail(404, 'Cartão desconhecido.');
  if (!LINK_TYPES[type]) throw fail(422, 'Escolha o tipo de associação.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw fail(422, 'Indique a data desde quando.');
  if ((type === 'frota' || type === 'funcionario' || type === 'alugado') && !plate) throw fail(422, 'Indique a matrícula.');
  if (plate.length > 20) throw fail(422, 'Matrícula inválida.');
  // pessoa (só cartões administrativos): carro, pessoa ou os dois
  const workerId = body?.worker_id == null || body.worker_id === '' ? null : Number(body.worker_id);
  if (workerId != null) {
    if ((await db.get('SELECT kind FROM fuel_cards WHERE label=?', [label]))?.kind !== 'administrativo') throw fail(422, 'Só os cartões administrativos podem ser associados a uma pessoa.');
    if (!Number.isInteger(workerId) || !(await db.get('SELECT 1 FROM workers WHERE id=?', [workerId]))) throw fail(422, 'Pessoa não encontrada na lista de funcionários.');
  }
  await db.run('DELETE FROM fuel_card_links WHERE label=? AND since=?', [label, since]); // mesma data: substitui
  await db.run('INSERT INTO fuel_card_links(label, since, type, plate, worker_id, by_user, at) VALUES (?,?,?,?,?,?,?)', [label, since, type, plate, workerId, user.name ?? user.email, new Date().toISOString()]);
  return { ok: true };
}
/** Letra ou nome curto de um cartão administrativo (o extrato só traz «515798002-»). Vazio apaga. */
export async function nameCard(db, body) {
  const label = String(body?.label ?? ''), alias = cardAlias(body?.alias);
  if (!label || !(await db.get('SELECT 1 FROM fuel_cards WHERE label=?', [label]))) throw fail(404, 'Cartão desconhecido.');
  if (alias && (await db.get('SELECT label FROM fuel_cards WHERE alias=? AND label<>?', [alias, label]))) throw fail(409, `A letra «${alias}» já está noutro cartão.`);
  await db.run('UPDATE fuel_cards SET alias=? WHERE label=?', [alias || null, label]);
  return { ok: true };
}
export async function unlinkCard(db, body) {
  const id = Number(body?.id);
  if (!Number.isInteger(id)) throw fail(422, 'Associação inválida.');
  await db.run('DELETE FROM fuel_card_links WHERE id=?', [id]);
  return { ok: true };
}

// ---------- conciliação ----------
/** Combustível habitual por viatura a partir de todos os extratos importados (≥ 3 abastecimentos e ≥ 80% dos litros). */
async function fuelHabits(db, linkAt, kindOf) {
  const habit = new Map();
  const allTx = await db.all('SELECT label, at, product, litres FROM fuel_tx');
  const vehicleOf = (x) => { const k = kindOf.get(x.label) ?? cardKind(x.label); const l = linkAt(x.label, x.at); if (l) return l.plate ? plateKey(l.plate) : null; return k === 'matricula' ? plateKey(x.label) : null; };
  for (const x of allTx) { const p = vehicleOf(x), f = fuelOf(x.product); if (!p || (f !== 'gasoleo' && f !== 'gasolina')) continue; const h = habit.get(p) ?? { gasoleo: 0, gasolina: 0, n: 0 }; h[f] += x.litres; h.n++; habit.set(p, h); }
  for (const h of habit.values()) { const tot = h.gasoleo + h.gasolina; h.fuel = h.n < 3 ? null : h.gasoleo / tot >= 0.8 ? 'gasoleo' : h.gasolina / tot >= 0.8 ? 'gasolina' : null; }
  return habit;
}
async function linkResolver(db) {
  const links = await db.all('SELECT * FROM fuel_card_links ORDER BY label, since');
  const linksBy = new Map();
  for (const l of links) { if (!linksBy.has(l.label)) linksBy.set(l.label, []); linksBy.get(l.label).push(l); }
  const linkAt = (label, iso) => { const day = iso.slice(0, 10); let cur = null; for (const l of linksBy.get(label) ?? []) if (l.since <= day) cur = l; return cur; };
  const kindOf = new Map((await db.all('SELECT label, kind FROM fuel_cards')).map((c) => [c.label, c.kind]));
  return { linkAt, kindOf };
}
export const FUEL_TYPES = { gasoleo: 'Gasóleo', gasolina: 'Gasolina', eletrico: 'Elétrico' };
/** Lista para «Configurações da frota»: cada viatura com o combustível configurado e a sugestão dos extratos. */
export async function vehicleFuels(db) {
  let fleet = [];
  try { fleet = (await fleetStatus()).vehicles; } catch (e) { throw fail(502, 'Sem ligação à Cartrack para listar as viaturas.'); }
  const { linkAt, kindOf } = await linkResolver(db);
  const habit = await fuelHabits(db, linkAt, kindOf);
  const conf = new Map((await db.all('SELECT * FROM fleet_vehicle_fuel')).map((r) => [plateKey(r.plate), r]));
  return { types: FUEL_TYPES, vehicles: fleet.map((v) => { const k = plateKey(v.plate), c = conf.get(k), h = habit.get(k);
    return { plate: v.plate, model: v.model ?? '', tank: v.tank ?? null, fuel: c?.fuel ?? null, by: c?.by_user ?? null, at: c?.at ?? null, suggestion: h?.fuel ?? null, fills: h?.n ?? 0 }; })
    .sort((a, b) => a.plate.localeCompare(b.plate)) };
}
/** Grava o combustível de uma ou várias viaturas ({ plate, fuel } ou { items: [...] }); fuel vazio apaga. */
export async function setVehicleFuel(db, user, body) {
  const items = Array.isArray(body?.items) ? body.items : [body];
  if (!items.length || items.length > 300) throw fail(422, 'Nada para gravar.');
  const who = user.name ?? user.email, at = new Date().toISOString();
  for (const it of items) {
    const plate = plateKey(it?.plate ?? ''), fuel = String(it?.fuel ?? '');
    if (!plate) throw fail(422, 'Falta a matrícula.');
    if (fuel && !FUEL_TYPES[fuel]) throw fail(422, 'Combustível inválido.');
    if (!fuel) await db.run('DELETE FROM fleet_vehicle_fuel WHERE plate=?', [plate]);
    else await db.run('INSERT INTO fleet_vehicle_fuel(plate, fuel, by_user, at) VALUES (?,?,?,?) ON CONFLICT(plate) DO UPDATE SET fuel=excluded.fuel, by_user=excluded.by_user, at=excluded.at', [plate, fuel, who, at]);
  }
  return { ok: true, saved: items.length };
}

/** Mês do extrato mais recente importado ({ from, to } em UTC, mês civil) — para quando o período escolhido não tem transações. */
async function lastStatement(db) {
  const r = await db.get('SELECT MAX(at) AS b FROM fuel_tx');
  if (!r?.b) return null;
  const b = new Date(r.b), from = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), 1)), to = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1));
  return { from: from.toISOString(), to: to.toISOString(), month: from.toISOString().slice(0, 7) };
}

export async function fuelReport(db, q) {
  const to = q.to ? new Date(q.to) : new Date(), from = q.from ? new Date(q.from) : new Date(+to - 31 * DAY);
  if (Number.isNaN(+from) || Number.isNaN(+to) || from >= to) throw fail(422, 'Período inválido.');
  if (+to - +from > 366 * DAY + 36e5) throw fail(422, 'Período demasiado longo (máximo 12 meses).');
  const fromI = from.toISOString(), toI = to.toISOString();
  const fc = (await alertConfig(db)).combustivel.params;
  const MATCH_H = fc.matchH, OVER_PCT = fc.overPct, SENSOR_PCT = fc.sensorPct;
  let fleet = [], fleetError = null;
  try { fleet = (await fleetStatus()).vehicles; } catch (e) { fleetError = e.message || 'Sem ligação à Cartrack.'; /* sem Cartrack: concilia o que puder */ }
  const fleetBy = new Map(fleet.map((v) => [plateKey(v.plate), v]));
  const fillState = fleet.length ? await ensureFillsFor(db, new Date(+from - DAY), new Date(Math.min(Date.now(), +to + DAY))) : { pending: 0 };
  const tx = await db.all('SELECT * FROM fuel_tx WHERE at >= ? AND at < ? ORDER BY at', [fromI, toI]);
  const cards = await db.all('SELECT * FROM fuel_cards ORDER BY label');
  const links = await db.all('SELECT l.*, w.name AS person FROM fuel_card_links l LEFT JOIN workers w ON w.id = l.worker_id ORDER BY l.label, l.since');
  const fills = await db.all('SELECT plate, at, litres FROM fleet_fills WHERE at >= ? AND at < ? ORDER BY at', [new Date(+from - DAY).toISOString(), new Date(+to + DAY).toISOString()]);
  const fillsBy = new Map();
  for (const f of fills) { const k = plateKey(f.plate); if (!fillsBy.has(k)) fillsBy.set(k, []); fillsBy.get(k).push({ ...f, t: +new Date(f.at), used: false }); }
  const linksBy = new Map();
  for (const l of links) { if (!linksBy.has(l.label)) linksBy.set(l.label, []); linksBy.get(l.label).push(l); }
  const linkAt = (label, iso) => { const day = iso.slice(0, 10); let cur = null; for (const l of linksBy.get(label) ?? []) if (l.since <= day) cur = l; return cur; };
  const kindOf = new Map(cards.map((c) => [c.label, c.kind]));

  // combustível de cada viatura: o configurado em «Configurações da frota»; sem configuração, o habitual dos extratos (sugestão)
  const habit = await fuelHabits(db, linkAt, kindOf);
  const conf = new Map((await db.all('SELECT plate, fuel FROM fleet_vehicle_fuel')).map((r) => [plateKey(r.plate), r.fuel]));
  const habitual = (p) => conf.get(p) ?? habit.get(p)?.fuel ?? null;
  const habitSource = (p) => (conf.has(p) ? 'config' : habit.get(p)?.fuel ? 'extrato' : null);

  // várias linhas do mesmo cartão em 30 min = um abastecimento
  const groups = [];
  for (const x of tx) {
    const g = groups.findLast((y) => y.label === x.label && +new Date(x.at) - +new Date(y.lastAt) <= GROUP_MIN * 60e3);
    if (g) { g.rows.push(x); g.lastAt = x.at; } else groups.push({ label: x.label, at: x.at, lastAt: x.at, rows: [x] });
  }
  const out = [];
  for (const g of groups) {
    const kind = kindOf.get(g.label) ?? cardKind(g.label);
    const fuelRows = g.rows.filter((x) => fuelOf(x.product) !== 'adblue');
    const litres = Math.round(fuelRows.reduce((s, x) => s + x.litres, 0) * 100) / 100;
    const amount = Math.round(g.rows.reduce((s, x) => s + (x.amount ?? 0), 0) * 100) / 100;
    // só o combustível (sem AdBlue): base do preço por litro das estimativas em €; noAmount = alguma linha do extrato sem montante
    const fuelAmount = Math.round(fuelRows.reduce((s, x) => s + (x.amount ?? 0), 0) * 100) / 100;
    const noAmount = g.rows.some((x) => x.amount == null);
    const types = [...new Set(fuelRows.map((x) => fuelOf(x.product)))];
    // associação explícita prevalece (ex.: cartão com matrícula usado na viatura de um funcionário); sem associação, o cartão com matrícula é do próprio carro
    const link = linkAt(g.label, g.at);
    const plate = link ? (link.plate ? plateKey(link.plate) : null) : kind === 'matricula' ? g.label : null;
    const v = plate ? fleetBy.get(plate) : null;
    const row = { label: g.label, kind, at: g.at, place: String(g.rows[0].place ?? '').replace(/\s+null$/i, ''), country: g.rows[0].country, products: [...new Set(g.rows.map((x) => x.product))], litres, amount, fuelAmount, noAmount,
      adblue: Math.round(g.rows.filter((x) => fuelOf(x.product) === 'adblue').reduce((s, x) => s + x.litres, 0) * 100) / 100,
      km: g.rows.find((x) => x.km)?.km ?? null, last4: [...new Set(g.rows.map((x) => x.last4))].join('/'),
      linkType: link?.type ?? (kind === 'matricula' ? 'frota' : null), person: link?.person ?? null, plate: plate && v ? v.plate : plate ? (link?.plate ?? g.label) : null,
      model: v?.model ?? '', tank: v?.tank ?? null, fuelType: plate ? habitual(plate) : null, detected: null, detectedAt: null, status: 'ok', reasons: [] };
    if (!litres) { row.status = 'adblue'; out.push(row); continue; }
    if (!plate) { row.status = !link && kind === 'matricula' ? 'sem_cartrack' : link?.person ? 'so_pessoa' : (link?.type === 'nenhum' ? 'sem_carro' : 'por_associar'); out.push(row); continue; }
    if (!v) { row.status = 'sem_cartrack'; out.push(row); continue; }
    // abastecimento da centralina mais próximo (±3 h), cada um usado uma vez
    const t = +new Date(g.at), c = (fillsBy.get(plate) ?? []).filter((f) => !f.used && Math.abs(f.t - t) <= MATCH_H * 36e5).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (c) { c.used = true; row.detected = c.litres; row.detectedAt = c.at; }
    if (!c) { if (litres >= SMALL_L) { row.status = 'alerta'; row.reasons.push('sem_abastecimento'); } else row.status = 'pequeno'; }
    else if (litres > c.litres * (1 + OVER_PCT / 100) && litres - c.litres > OVER_MIN_L) { row.status = 'alerta'; row.reasons.push('litros_a_mais'); }
    if (v.tank && litres > v.tank * 1.05) { row.status = 'alerta'; if (!row.reasons.includes('acima_deposito')) row.reasons.push('acima_deposito'); }
    const hab = habitual(plate);
    if (hab && types.some((x) => (x === 'gasoleo' || x === 'gasolina') && x !== hab) && fuelRows.filter((x) => fuelOf(x.product) !== hab).reduce((s, x) => s + x.litres, 0) >= 2) {
      row.status = 'alerta'; row.reasons.push('combustivel_errado'); row.habitual = hab; row.habitualSource = habitSource(plate);
    }
    out.push(row);
  }

  // centralina que quase não deteta abastecimentos (provável sensor): um só aviso por viatura em vez de um alerta por abastecimento.
  // Critério: ≥ SENSOR_MIN abastecimentos do cartão (≥ SMALL_L) e a Cartrack detetou menos de SENSOR_PCT % desse número no período.
  // Só se decide com os abastecimentos da Cartrack todos copiados (senão faltariam por estarem ainda a copiar).
  const sensors = [];
  if (!fillState.pending) {
    const byPlate = new Map();
    for (const r of out) if (r.plate && fleetBy.get(plateKey(r.plate)) && r.litres >= SMALL_L) { const k = plateKey(r.plate); if (!byPlate.has(k)) byPlate.set(k, []); byPlate.get(k).push(r); }
    for (const [k, rs] of byPlate) {
      const ct = (fillsBy.get(k) ?? []).filter((f) => f.at >= fromI && f.at < toI).length;
      if (rs.length < SENSOR_MIN || ct >= rs.length * SENSOR_PCT / 100) continue;
      const v = fleetBy.get(k);
      sensors.push({ plate: v.plate, model: v.model ?? '', card: rs.length, cardL: Math.round(rs.reduce((x, r) => x + r.litres, 0)), cardEur: Math.round(rs.reduce((x, r) => x + r.amount, 0) * 100) / 100, detected: ct });
      for (const r of rs) {
        r.reasons = r.reasons.filter((x) => x !== 'sem_abastecimento');
        if (r.status === 'alerta' && !r.reasons.length) r.status = 'sensor';
      }
    }
  }

  const allFills = fills.map((f) => ({ ...f, t: +new Date(f.at), k: plateKey(f.plate) }));
  // pistas para «pago sem abastecimento» (botão ℹ de cada alerta), só com o que está nos dados:
  // near = abastecimento da centralina da mesma viatura até 24 h, fora da janela e não usado noutro; other = outra viatura à mesma hora com litros parecidos
  for (const r of out.filter((x) => x.reasons.includes('sem_abastecimento'))) {
    const t = +new Date(r.at), k = plateKey(r.plate);
    const n = (fillsBy.get(k) ?? []).filter((f) => !f.used && Math.abs(f.t - t) <= DAY).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (n) r.near = { at: n.at, litres: n.litres };
    const o = allFills.filter((f) => f.k !== k && Math.abs(f.t - t) <= SUGGEST_MIN * 60e3 && Math.abs(f.litres - r.litres) <= Math.max(3, r.litres * SUGGEST_PCT / 100)).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (o) r.other = { plate: fleetBy.get(o.k)?.plate ?? o.plate, at: o.at, litres: o.litres };
  }

  // sugestões para cartões por associar: abastecimento da Cartrack (qualquer viatura) à mesma hora com litros parecidos
  const votes = new Map();
  for (const r of out.filter((x) => x.status === 'por_associar')) {
    const t = +new Date(r.at);
    const c = allFills.filter((f) => Math.abs(f.t - t) <= SUGGEST_MIN * 60e3 && Math.abs(f.litres - r.litres) <= Math.max(3, r.litres * SUGGEST_PCT / 100));
    const s = votes.get(r.label) ?? { label: r.label, n: 0, by: new Map() };
    s.n++;
    for (const k of new Set(c.map((f) => f.k))) { const e = s.by.get(k) ?? { k, n: 0, first: r.at }; e.n++; if (r.at < e.first) e.first = r.at; s.by.set(k, e); }
    votes.set(r.label, s);
  }
  const suggestions = [...votes.values()].map((s) => {
    const best = [...s.by.values()].sort((a, b) => b.n - a.n)[0];
    return best && best.n >= 2 && best.n / s.n >= 0.5 ? { label: s.label, plate: fleetBy.get(best.k)?.plate ?? best.k, model: fleetBy.get(best.k)?.model ?? '', hits: best.n, of: s.n, since: best.first.slice(0, 10) } : { label: s.label, plate: null, hits: 0, of: s.n };
  });

  const cardRows = cards.map((c) => {
    const mine = out.filter((r) => r.label === c.label);
    const hist = (linksBy.get(c.label) ?? []).map((l) => ({ id: l.id, since: l.since, type: l.type, plate: l.plate, workerId: l.worker_id ?? null, person: l.person ?? null, by: l.by_user }));
    return { label: c.label, alias: c.alias ?? null, kind: c.kind, links: hist, current: hist.at(-1) ?? null, n: mine.length, litres: Math.round(mine.reduce((s, r) => s + r.litres, 0) * 10) / 10, amount: Math.round(mine.reduce((s, r) => s + r.amount, 0) * 100) / 100,
      alerts: mine.filter((r) => r.status === 'alerta').length };
  });
  const sum = (f) => Math.round(out.filter(f).reduce((s, r) => s + r.litres, 0) * 10) / 10;
  return {
    from: fromI, to: toI, params: { matchH: MATCH_H, overPct: OVER_PCT, overMinL: OVER_MIN_L, smallL: SMALL_L, sensorPct: SENSOR_PCT },
    totals: { tx: tx.length, groups: out.length, litres: sum(() => true), amount: Math.round(out.reduce((s, r) => s + r.amount, 0) * 100) / 100,
      ok: out.filter((r) => r.status === 'ok').length, alerts: out.filter((r) => r.status === 'alerta').length, toLink: new Set(out.filter((r) => r.status === 'por_associar').map((r) => r.label)).size,
      checkable: out.filter((r) => ['ok', 'alerta', 'pequeno'].includes(r.status)).length, imported: Number((await db.get('SELECT COUNT(*) n FROM fuel_tx')).n) },
    lastStatement: await lastStatement(db),
    // meses do período com transações do extrato (para avisar dos meses em falta)
    stmtMonths: (await db.all("SELECT substr(at, 1, 7) AS m, COUNT(*) AS n, MAX(at) AS last FROM fuel_tx WHERE at >= ? AND at < ? GROUP BY m ORDER BY m", [fromI, toI])).map((r) => ({ m: r.m, n: Number(r.n), last: r.last })),
    rows: out, cards: cardRows, suggestions, sensors, fills: fillState, linkTypes: LINK_TYPES,
    ...(await officeMismatches(db, cardRows, suggestions, fleet.map((v) => v.plate)).then(({ mismatches, office, byLabel }) => ({ officeMismatch: mismatches, office, officeByLabel: byLabel }))),
    fleet: fleet.map((v) => ({ plate: v.plate, model: v.model })).sort((a, b) => a.plate.localeCompare(b.plate)),
    fleetError,
  };
}
