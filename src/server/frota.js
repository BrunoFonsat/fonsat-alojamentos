// Rastreio de viaturas (página #/rastreioviaturas): consumo, velocidades, motoristas, viagens sem cartão, paradas e rotas.
// Só leitura na Cartrack. Tudo fica guardado na base de dados por dia (UTC), para não pedir de novo a cada clique:
//  - dia fechado (acabou há mais de 3 h) e já copiado depois de fechar → nunca mais se pede;
//  - dia em curso → volta a pedir-se no máximo a cada 15 min (ou com «Atualizar agora»).
// Viagens (GET /trips, ~1 s por dia) e pontos da rota (GET /vehicles/{matrícula}/events) copiam-se na hora;
// os abastecimentos da centralina (GET /fuel/fills, só 1 dia por pedido, ~20 s) copiam-se em segundo plano.
// Motoristas: só o nome do cartão de condutor que vem em cada viagem (nunca telefone, carta, e-mail…). Só master e gestores.
import { ctGet, fleetStatus, fixText } from './cartrack.js';
import { alertConfig, madridDowMin, offWindowsAt } from './alertas.js';

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const DAY = 864e5;
export const STOP_H = 48;        // «parada» = sem andar há mais de 48 h
export const FRESH_MIN = 15;     // dia em curso: copia de novo no máximo a cada 15 min
const CLOSE_MS = 3 * 36e5;       // um dia conta como fechado 3 h depois de acabar (viagens que passam a meia-noite)
const MAX_RANGE_D = 366;         // resumo: até 12 meses (dias inteiros lidos do resumo diário fleet_day)
const MAX_ROUTE_D = 31;          // rota: até 1 mês de pontos
const NO_CARD_MAX = 3000;        // viagens sem cartão enviadas ao navegador (as mais recentes)

const pad = (n) => String(n).padStart(2, '0');
/** Data → texto UTC no formato da Cartrack: «AAAA-MM-DD hh:mm:ss». */
const ct = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
/** Hora da Cartrack («2026-12-16 17:56:35+00») → ISO. */
export const iso = (t) => { if (!t) return null; const d = new Date(String(t).trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')); return Number.isNaN(+d) ? null : d.toISOString(); }; // «+00», «+01» ou «+00:00»
const nz = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const plateKey = (t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const r1 = (x) => Math.round(x * 10) / 10;

/** Período pedido pelo navegador (ISO). Valida e limita. */
export function range(q, maxDays) {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(+to - 7 * DAY);
  if (Number.isNaN(+from) || Number.isNaN(+to) || from >= to) throw fail(422, 'Período inválido.');
  if (+to - +from > maxDays * DAY + 36e5) throw fail(422, `Período demasiado longo (máximo ${maxDays} dias).`);
  return { from, to: new Date(Math.min(+to, Date.now())) };
}

/** Lista paginada da Cartrack (limit 1000). */
async function pages(path, max = 40) {
  const out = [];
  for (let page = 1; page <= max; page++) {
    const j = await ctGet(`${path}${path.includes('?') ? '&' : '?'}limit=1000&page=${page}`);
    const rows = Array.isArray(j?.data) ? j.data : [];
    out.push(...rows);
    const last = j?.meta?.last_page ?? j?.last_page;
    if (rows.length < 1000 || (last && page >= last)) break;
  }
  return out;
}

// ---------- controlo da cópia por dia ----------
const dayOf = (d) => d.toISOString().slice(0, 10);
const daysIn = (from, to) => { const out = []; for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t < +to; t += DAY) out.push(dayOf(new Date(t))); return out; };
const dayEnd = (day) => +new Date(`${day}T00:00:00Z`) + DAY;
/** Precisa de copiar? Dia fechado já copiado depois de fechar: nunca. Dia em curso: se a cópia tiver mais de 15 min (ou se forçar). */
const needsAt = (syncedAt, day, force) => {
  if (!syncedAt) return true;
  const at = +new Date(syncedAt);
  if (at >= dayEnd(day) + CLOSE_MS) return false;
  return force || Date.now() - at > FRESH_MIN * 60e3;
};
/** Dias do período que faltam copiar — uma só consulta (antes era uma por dia: 30–60 idas ao Turso em cada abertura). */
async function missingDays(db, kind, days, force) {
  if (!days.length) return [];
  const rows = await db.all('SELECT day, synced_at FROM fleet_sync WHERE kind=? AND day >= ? AND day <= ?', [kind, days[0] < days.at(-1) ? days[0] : days.at(-1), days[0] < days.at(-1) ? days.at(-1) : days[0]]);
  const at = new Map(rows.map((r) => [r.day, r.synced_at]));
  return days.filter((d) => needsAt(at.get(d), d, force));
}
const mark = (db, kind, day) => db.run('INSERT OR REPLACE INTO fleet_sync(kind, day, synced_at) VALUES (?,?,?)', [kind, day, new Date().toISOString()]);
/** Vários INSERT de uma vez (uma só ida à base de dados; importante no Turso). */
async function writeBatch(db, stmts) {
  if (db.client?.batch) { if (stmts.length) await db.client.batch(stmts, 'write'); return; }
  for (const x of stmts) await db.run(x.sql, x.args);
}
const inflight = new Map(); // a mesma cópia pedida duas vezes ao mesmo tempo corre uma só vez
const once = (key, fn) => { if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key))); return inflight.get(key); };

// ---------- viagens ----------
const driverOf = (t) => {
  const id = t.driver_id ? String(t.driver_id) : null, tag = t.identification_tag_id ? String(t.identification_tag_id) : null;
  const name = fixText(`${t.driver_name ?? ''} ${t.driver_surname ?? ''}`.replace(/\s+/g, ' ').trim());
  if (!id && !tag) return { id: null, name: null };
  return { id: id ?? `tag:${tag}`, name: name || (t.driver_tag_description ? `Cartão ${fixText(t.driver_tag_description)}` : 'Motorista sem nome na Cartrack') };
};
async function syncTripsDay(db, day) {
  const a = new Date(`${day}T00:00:00Z`), b = new Date(+a + DAY);
  const rows = await pages(`/trips?start_timestamp=${encodeURIComponent(ct(a))}&end_timestamp=${encodeURIComponent(ct(b))}`);
  const stmts = [{ sql: 'DELETE FROM fleet_trips WHERE day=?', args: [day] }];
  for (const t of rows) {
    const start = iso(t.start_timestamp);
    if (!start || t.trip_id == null) continue;
    const d = driverOf(t);
    stmts.push({ sql: `INSERT OR REPLACE INTO fleet_trips(id, day, plate, start, end_at, secs, idle, km, max, speeding, harsh, from_addr, to_addr, a_lat, a_lng, b_lat, b_lng, driver_id, driver)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, args: [
      t.trip_id, day, t.registration ?? '', start, iso(t.end_timestamp),
      nz(t.trip_duration_seconds) ?? 0, nz(t.idle_time_seconds) ?? 0, (nz(t.trip_distance) ?? 0) / 1000, nz(t.max_speed),
      nz(t.road_speeding_duration_seconds) ?? 0, // segundos acima do limite da estrada (as «road_speeding_events» contam leituras)
      (nz(t.harsh_braking_events) ?? 0) + (nz(t.harsh_acceleration_events) ?? 0) + (nz(t.harsh_cornering_events) ?? 0),
      fixText(t.start_location), fixText(t.end_location),
      nz(t.start_coordinates?.latitude), nz(t.start_coordinates?.longitude), nz(t.end_coordinates?.latitude), nz(t.end_coordinates?.longitude),
      d.id, d.name] });
  }
  await writeBatch(db, stmts);
  await mark(db, 'trips', day);
}
export const TRIPS_BUDGET_MS = 20000; // no Vercel um pedido não pode demorar muito: copia no máximo ~20 s e a página continua sozinha
/** Garante as viagens copiadas para os dias do período (~1 s por dia em falta; mais recentes primeiro). Devolve quantos dias ficaram por copiar. */
async function ensureTrips(db, from, to, force, budget = TRIPS_BUDGET_MS) {
  const until = Date.now() + budget;
  const want = await missingDays(db, 'trips', daysIn(from, to).reverse(), force);
  let left = want.length;
  for (const day of want) {
    if (Date.now() > until) break;
    await once(`trips|${day}`, () => syncTripsDay(db, day)); left--;
  }
  return left;
}
const tripRow = (t) => ({
  id: t.id, day: t.day, plate: t.plate, start: t.start, end: t.end_at, secs: t.secs, idle: t.idle, km: t.km, max: t.max, speeding: t.speeding, harsh: t.harsh,
  from: t.from_addr, to: t.to_addr, a: t.a_lat == null ? null : [t.a_lat, t.a_lng], b: t.b_lat == null ? null : [t.b_lat, t.b_lng],
  driverId: t.driver_id, driver: t.driver,
});

// ---------- abastecimentos (segundo plano) ----------
const sync = { running: false, queue: [], error: null };
async function syncFillsDay(db, day) {
  const a = new Date(`${day}T00:00:00Z`), b = new Date(+a + DAY);
  const rows = await pages(`/fuel/fills?start_timestamp=${encodeURIComponent(ct(a))}&end_timestamp=${encodeURIComponent(ct(b))}`, 5);
  const stmts = [{ sql: 'DELETE FROM fleet_fills WHERE at >= ? AND at < ?', args: [a.toISOString(), b.toISOString()] }];
  for (const f of rows) {
    const at = iso(f.fill_timestamp), l = nz(f.fill_amount_litres);
    if (!at || l == null || !f.registration) continue;
    stmts.push({ sql: 'INSERT OR REPLACE INTO fleet_fills(plate, at, litres, odometer, accurate, vehicle_id) VALUES (?,?,?,?,?,?)',
      args: [f.registration, at, Math.round(l * 100) / 100, nz(f.fill_odometer), f.accurate === false ? 0 : 1, nz(f.vehicle_id)] });
  }
  await writeBatch(db, stmts);
  await mark(db, 'fills', day);
}
async function runFills(db) {
  if (sync.running) return;
  sync.running = true; sync.error = null;
  try { while (sync.queue.length) { await syncFillsDay(db, sync.queue[0]); sync.queue.shift(); } }
  catch (e) { sync.error = e.message; sync.queue = []; } finally { sync.running = false; }
}
async function ensureFills(db, from, to, force) {
  const want = await missingDays(db, 'fills', daysIn(from, to), force);
  for (const d of want.reverse()) if (!sync.queue.includes(d)) sync.queue.push(d); // mais recentes primeiro
  if (sync.queue.length) runFills(db); // em segundo plano
  return { pending: sync.queue.length, error: sync.error };
}
/** Para o separador Combustível: garante (em segundo plano) os abastecimentos da centralina de um período. */
export const ensureFillsFor = (db, from, to) => ensureFills(db, from, to, false);
/** Só para os testes: espera que a cópia dos abastecimentos acabe. */
export const fillsIdle = async () => { while (sync.running || inflight.size) await new Promise((r) => setTimeout(r, 20)); };

// ---------- comparação com o mês anterior (Painel) ----------
/** IVA de cada linha do extrato: o extrato traz «% IMPOSTO» por linha; nos extratos importados é 23 % em Portugal e 21 % no resto (Espanha). */
export const fuelVat = (country) => (/portugal/i.test(String(country ?? '')) ? 23 : 21);
/** Números do período só a partir da BD (nunca pede nada à Cartrack): viagens, km, sem motorista, motoristas, viaturas que andaram e combustível sem IVA.
 *  `complete` = todos os dias do período já copiados (sem isso a comparação não é fiável e não se mostra). */
async function periodStats(db, from, to) {
  const f = from.toISOString(), t = to.toISOString();
  const tr = await db.get(`SELECT COUNT(*) n, COALESCE(SUM(km),0) km, SUM(CASE WHEN driver_id IS NULL OR driver_id='' THEN 1 ELSE 0 END) nocard,
    COUNT(DISTINCT CASE WHEN driver_id IS NULL OR driver_id='' THEN NULL ELSE driver_id END) drivers, COUNT(DISTINCT plate) moved FROM fleet_trips WHERE start >= ? AND start < ?`, [f, t]);
  const days = daysIn(from, to);
  const synced = days.length ? Number((await db.get("SELECT COUNT(*) n FROM fleet_sync WHERE kind='trips' AND day >= ? AND day <= ?", [days[0], days.at(-1)])).n) : 0;
  const tx = await db.all('SELECT amount, litres, country FROM fuel_tx WHERE at >= ? AND at < ?', [f, t]);
  const net = tx.reduce((sum, x) => sum + (x.amount ?? 0) / (1 + fuelVat(x.country) / 100), 0);
  return {
    trips: Number(tr.n), km: Math.round(Number(tr.km)), noCard: Number(tr.nocard ?? 0), drivers: Number(tr.drivers), moved: Number(tr.moved),
    tripsComplete: days.length > 0 && synced >= days.length,
    fuel: tx.length ? { tx: tx.length, net: Math.round(net * 100) / 100, gross: Math.round(tx.reduce((sum, x) => sum + (x.amount ?? 0), 0) * 100) / 100, litres: Math.round(tx.reduce((sum, x) => sum + (x.litres ?? 0), 0)) } : null,
  };
}
/** Período atual e o mesmo período no mês anterior (o navegador manda os dois intervalos). */
export async function fleetCompare(db, q) {
  const cur = range(q, MAX_RANGE_D), prev = range({ from: q.pfrom, to: q.pto }, MAX_RANGE_D);
  return { cur: await periodStats(db, cur.from, cur.to), prev: await periodStats(db, prev.from, prev.to), prevFrom: prev.from.toISOString(), prevTo: prev.to.toISOString() };
}

// ---------- resumo diário (períodos longos) ----------
// Cada dia UTC com viagens copiadas tem uma linha por viatura em fleet_day (feita uma vez, refeita se as viagens do dia mudarem).
// Um período de 12 meses lê ~1 linha por viatura/dia em vez de cada viagem; as pontas do período (horas fora de dias inteiros) leem as viagens.
/** Resume viagens por viatura: totais, início de cada viagem (para «fora de horas»), motoristas e viagens que mudam de país. */
function aggTrips(trips) {
  const out = new Map();
  for (const t of trips) {
    const k = plateKey(t.plate);
    let a = out.get(k);
    if (!a) out.set(k, (a = { plate: t.plate, km: 0, secs: 0, idle: 0, trips: 0, max: null, speeding: 0, harsh: 0, nc: 0, nck: 0, st: [], drv: {}, x: [] }));
    a.km += t.km; a.secs += t.secs; a.idle += t.idle; a.trips++; a.speeding += t.speeding; a.harsh += t.harsh;
    if (t.max != null && (a.max == null || t.max > a.max)) a.max = t.max;
    const [dw, mi] = madridDowMin(t.start);
    a.st.push([t.id, dw, mi, t.km, t.start]);
    const o = countryOf(t.from), d = countryOf(t.to);
    if (o && d && o !== d) a.x.push(t.id);
    if (!t.driverId) { a.nc++; a.nck += t.km; continue; }
    const v = (a.drv[t.driverId] ??= [t.driver, 0, 0, 0, 0, null, 0, 0, null]);
    v[1] += t.km; v[2] += t.secs; v[3] += t.idle; v[4]++; v[6] += t.speeding; v[7] += t.harsh;
    if (t.max != null && (v[5] == null || t.max > v[5])) v[5] = t.max;
    if (!v[8] || t.start > v[8]) { v[8] = t.start; if (t.driver) v[0] = t.driver; }
  }
  return out;
}
const AGG_BATCH = 15; // dias por consulta ao refazer resumos
/** Garante o resumo diário dos dias com viagens copiadas: novo, ou mais antigo do que a última cópia desse dia ou do seguinte
 *  (a Cartrack devolve às vezes, na cópia de um dia, viagens que começaram no anterior). Agrupa pela hora de início da viagem. */
async function ensureDays(db, days) {
  if (!days.length) return;
  const next = (d) => dayOf(new Date(+new Date(`${d}T00:00:00Z`) + DAY));
  const rows = await db.all("SELECT kind, day, synced_at FROM fleet_sync WHERE kind IN ('trips','agg') AND day >= ? AND day <= ?", [days[0], next(days.at(-1))]);
  const tr = new Map(), ag = new Map();
  for (const r of rows) (r.kind === 'trips' ? tr : ag).set(r.day, r.synced_at);
  const stale = (d) => !ag.has(d) || ag.get(d) < tr.get(d) || (tr.has(next(d)) && ag.get(d) < tr.get(next(d)));
  const todo = days.filter((d) => tr.has(d) && stale(d));
  for (let i = 0; i < todo.length; i += AGG_BATCH) {
    const part = todo.slice(i, i + AGG_BATCH);
    const byDay = new Map(part.map((d) => [d, []]));
    const trips = (await db.all('SELECT * FROM fleet_trips WHERE start >= ? AND start < ?', [`${part[0]}T00:00:00.000Z`, `${next(part.at(-1))}T00:00:00.000Z`])).map(tripRow);
    for (const t of trips) byDay.get(String(t.start).slice(0, 10))?.push(t);
    const now = new Date().toISOString(), stmts = [];
    for (const [d, list] of byDay) {
      stmts.push({ sql: 'DELETE FROM fleet_day WHERE day=?', args: [d] });
      for (const [k, a] of aggTrips(list)) stmts.push({ sql: 'INSERT INTO fleet_day(day, plate, data) VALUES (?,?,?)', args: [d, k, JSON.stringify(a)] });
      stmts.push({ sql: 'INSERT OR REPLACE INTO fleet_sync(kind, day, synced_at) VALUES (?,?,?)', args: ['agg', d, now] });
    }
    await writeBatch(db, stmts);
  }
}
const rawTrips = async (db, a, b) => (await db.all('SELECT * FROM fleet_trips WHERE start >= ? AND start < ? ORDER BY start', [a.toISOString(), b.toISOString()])).map(tripRow);
/** Resumos por viatura do período: dias UTC inteiros pelo resumo diário, as pontas pelas viagens. */
async function periodAggs(db, from, to) {
  const d0 = Math.ceil(+from / DAY) * DAY, d1 = Math.floor(+to / DAY) * DAY;
  if (d1 <= d0) return [...aggTrips(await rawTrips(db, from, to)).values()];
  const days = daysIn(new Date(d0), new Date(d1));
  await ensureDays(db, days);
  const out = (await db.all('SELECT data FROM fleet_day WHERE day >= ? AND day <= ?', [days[0], days.at(-1)])).map((r) => JSON.parse(r.data));
  for (const [a, b] of [[from, new Date(d0)], [new Date(d1), to]]) if (+b > +a) out.push(...aggTrips(await rawTrips(db, a, b)).values());
  return out;
}
/** Viagens por id (em blocos), mais recentes primeiro. */
async function tripsById(db, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 400) { const part = ids.slice(i, i + 400); out.push(...(await db.all(`SELECT * FROM fleet_trips WHERE id IN (${part.map(() => '?').join(',')})`, part)).map(tripRow)); }
  return out.sort((a, b) => (a.start < b.start ? 1 : -1));
}

// ---------- fronteiras ----------
// País de cada ponta da viagem pela morada da Cartrack (último elemento: «…, Spain»); sem morada válida → desconhecido.
const COUNTRY_RE = [[/^portugal$/i, 'PT'], [/^(spain|españa|espanha)$/i, 'ES'], [/^(france|francia|frança)$/i, 'FR'], [/^andorra$/i, 'AD']];
export function countryOf(addr) {
  const a = String(addr ?? '').trim();
  if (!a || /location error|invalid location/i.test(a)) return null;
  const last = a.split(',').pop().trim();
  for (const [re, c] of COUNTRY_RE) if (re.test(last)) return c;
  return /^[A-Za-zÀ-ÿ .'-]{3,40}$/.test(last) && !/^\d/.test(last) ? last : null; // outro país: fica com o nome
}
/** Viagens que mudam de país (origem ≠ destino) no período: só da BD (o resumo já copiou as viagens). */
export async function fleetBorders(db, q) {
  const { from, to } = range(q, MAX_RANGE_D);
  const aggs = await periodAggs(db, from, to);
  const crossings = (await tripsById(db, aggs.flatMap((a) => a.x))).map((t) => ({ id: t.id, plate: t.plate, start: t.start, end: t.end, km: t.km, max: t.max, driver: t.driver || null, from: t.from, to: t.to, a: t.a, b: t.b, o: countryOf(t.from), d: countryOf(t.to) }));
  return { from: from.toISOString(), to: to.toISOString(), trips: aggs.reduce((n, a) => n + a.trips, 0), crossings };
}

/** Rota verdadeira (pontos GPS) de viagens que mudam de país, por id (até 40). Pontos copiados da Cartrack por viatura e dia
 *  só na primeira vez (fleet_points); no máximo ~20 s por pedido: os que faltam vêm em «pending» e a página pede de novo. */
export async function borderRoutes(db, q) {
  const ids = String(q.ids ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 40);
  if (!ids.length) return { routes: {}, pending: [] };
  const trips = (await db.all(`SELECT * FROM fleet_trips WHERE id IN (${ids.map(() => '?').join(',')})`, ids)).map(tripRow);
  const until = Date.now() + TRIPS_BUDGET_MS, routes = {}, pending = [];
  for (const t of trips) {
    const k = plateKey(t.plate), end = t.end ?? t.start, days = daysIn(new Date(t.start), new Date(+new Date(end) + 1));
    const missing = await missingDays(db, `pts:${k}`, days, false);
    if (missing.length && Date.now() > until) { pending.push(t.id); continue; }
    for (const day of missing) await once(`pts|${k}|${day}`, () => syncPointsDay(db, t.plate, day));
    const pts = [];
    for (const r of await db.all(`SELECT data FROM fleet_points WHERE plate=? AND day IN (${days.map(() => '?').join(',')}) ORDER BY day`, [k, ...days])) {
      for (const p of JSON.parse(r.data)) if (p[3] >= t.start && p[3] <= end) pts.push([p[0], p[1]]);
    }
    const step = Math.ceil(pts.length / 400); // linha leve: até ~400 pontos por viagem
    routes[t.id] = step > 1 ? pts.filter((p, i) => i % step === 0 || i === pts.length - 1) : pts;
  }
  return { routes, pending };
}

// ---------- resumo ----------
export async function fleetSummary(db, q) {
  const { from, to } = range(q, MAX_RANGE_D);
  const force = q.refresh === '1';
  const last30 = new Date(Date.now() - 30 * DAY);
  const status = await fleetStatus();
  // viagens do período e dos últimos 30 dias (para saber há quanto tempo cada viatura está parada)
  const tripsLeft = await ensureTrips(db, from < last30 ? from : last30, new Date(Math.max(+to, Date.now())), force, q.budget ? Number(q.budget) : undefined);
  const fillState = await ensureFills(db, from, to, force);
  const aggs = await periodAggs(db, from, to);
  const lastMove = new Map((await db.all('SELECT plate, MAX(COALESCE(end_at, start)) AS t FROM fleet_trips WHERE start >= ? GROUP BY plate', [last30.toISOString()])).map((r) => [plateKey(r.plate), r.t]));
  const fills = await db.all('SELECT plate, at, litres, accurate, odometer FROM fleet_fills WHERE at >= ? AND at < ? ORDER BY at', [from.toISOString(), to.toISOString()]);
  const todayRow = await db.get("SELECT MIN(synced_at) AS at FROM fleet_sync WHERE kind='trips' AND day >= ?", [dayOf(new Date(Date.now() - DAY))]);
  const cfg = await alertConfig(db);
  const wins = cfg.fora_horas.params.windows ?? [];

  // por viatura
  const blank = (p) => ({ plate: p, model: '', kind: 'car', colour: '', addr: '', lat: null, lng: null, seen: null, km: 0, secs: 0, idle: 0, trips: 0, max: null, speeding: 0, harsh: 0, litres: 0, fills: 0, rough: 0, noCard: 0, noCardKm: 0, night: 0, nightKm: 0, drivers: new Set() });
  const by = new Map();
  for (const v of status.vehicles) by.set(plateKey(v.plate), { ...blank(v.plate), model: v.model, kind: v.kind, colour: v.colour, addr: fixText(v.addr), lat: v.lat, lng: v.lng, seen: v.at ? iso(v.at) ?? v.at : null });
  const row = (p) => { const k = plateKey(p); if (!by.has(k)) by.set(k, blank(p)); return by.get(k); };
  // por motorista
  const drv = new Map();
  const offIds = []; let tripsTotal = 0, ncTotal = 0, ncKm = 0;
  for (const a of aggs) {
    const r = row(a.plate);
    r.km += a.km; r.secs += a.secs; r.idle += a.idle; r.trips += a.trips; r.speeding += a.speeding; r.harsh += a.harsh;
    if (a.max != null && (r.max == null || a.max > r.max)) r.max = a.max;
    r.noCard += a.nc; r.noCardKm += a.nck; tripsTotal += a.trips; ncTotal += a.nc; ncKm += a.nck;
    for (const [id, dw, mi, km, start] of a.st) {
      const hit = offWindowsAt(dw, mi, wins);
      if (!hit.length) continue;
      r.night++; r.nightKm += km; r.offW ??= wins.map(() => [0, 0]);
      for (const i of hit) { r.offW[i][0]++; r.offW[i][1] += km; }
      offIds.push([start, id, hit]);
    }
    for (const [id, v] of Object.entries(a.drv)) {
      r.drivers.add(id);
      if (!drv.has(id)) drv.set(id, { id, name: v[0], km: 0, secs: 0, idle: 0, trips: 0, max: null, speeding: 0, harsh: 0, plates: new Map(), last: null });
      const d = drv.get(id);
      d.km += v[1]; d.secs += v[2]; d.idle += v[3]; d.trips += v[4]; d.speeding += v[6]; d.harsh += v[7];
      if (v[5] != null && (d.max == null || v[5] > d.max)) d.max = v[5];
      d.plates.set(a.plate, (d.plates.get(a.plate) ?? 0) + v[1]);
      if (v[8] && (!d.last || v[8] > d.last)) { d.last = v[8]; if (v[0]) d.name = v[0]; }
    }
  }
  // listas de viagens (as mais recentes): sem motorista direto da BD; fora de horas pelos ids guardados no resumo
  const noCardList = (await db.all('SELECT * FROM fleet_trips WHERE start >= ? AND start < ? AND driver_id IS NULL ORDER BY start DESC LIMIT ?', [from.toISOString(), to.toISOString(), NO_CARD_MAX])).map(tripRow);
  offIds.sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const hitsOf = new Map(offIds.slice(0, NO_CARD_MAX).map(([, id, hit]) => [id, hit]));
  const offList = (await tripsById(db, [...hitsOf.keys()])).map((t) => ({ ...t, w: hitsOf.get(t.id) }));
  for (const f of fills) { const r = row(f.plate); r.litres += f.litres; r.fills++; if (!f.accurate) r.rough++; (r.list ??= []).push(f); }
  // consumo «de depósito a depósito»: litros dos abastecimentos a seguir ao primeiro ÷ km do conta-quilómetros entre o primeiro e o último
  const tank = (r) => {
    const L = (r.list ?? []).filter((f) => f.odometer != null);
    if (L.length < 2) return null;
    const km = (L.at(-1).odometer - L[0].odometer) / 1000;
    if (!(km >= 100)) return null;
    const litres = L.slice(1).reduce((s, f) => s + f.litres, 0);
    return { km, litres, l100: Math.round((litres / km) * 1000) / 10 };
  };
  const drive = (x) => Math.max(0, x.secs - x.idle);
  const speedStats = (x) => ({
    km: r1(x.km), trips: x.trips, driveH: r1(drive(x) / 3600), avg: drive(x) > 180 ? Math.round(x.km / (drive(x) / 3600)) : null, max: x.max, harsh: x.harsh,
    harsh100: x.km >= 1 ? r1((x.harsh / x.km) * 100) : null,
    overMin: Math.round(x.speeding / 60), overPct: drive(x) > 0 ? r1((x.speeding / Math.max(1, drive(x))) * 100) : null,
  });

  const now = Date.now();
  const vehicles = [...by.values()].map((r) => {
    const lm = lastMove.get(plateKey(r.plate)) ?? null;
    const stoppedH = lm ? (now - +new Date(lm)) / 36e5 : null; // null = não andou nos últimos 30 dias
    const silentH = r.seen ? (now - +new Date(r.seen)) / 36e5 : null;
    const t = tank(r);
    return {
      plate: r.plate, model: r.model, kind: r.kind, colour: r.colour, addr: r.addr, lat: r.lat, lng: r.lng, ...speedStats(r),
      idleH: r1(r.idle / 3600), litres: r1(r.litres), fills: r.fills, roughFills: r.rough,
      l100: t?.l100 ?? null, tankKm: t ? Math.round(t.km) : null, tankL: t ? r1(t.litres) : null,
      noCard: r.noCard, noCardKm: r1(r.noCardKm), night: r.night, nightKm: r1(r.nightKm), offW: (r.offW ?? wins.map(() => [0, 0])).map(([n, km]) => [n, r1(km)]), drivers: r.drivers.size,
      lastMove: lm, stoppedH: stoppedH == null ? null : Math.round(stoppedH), lastSignal: r.seen, silentH: silentH == null ? null : Math.round(silentH),
    };
  });
  const drivers = [...drv.values()].map((d) => ({
    id: d.id, name: d.name, ...speedStats(d), last: d.last,
    plates: [...d.plates.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p),
  }));
  return {
    from: from.toISOString(), to: to.toISOString(), stopH: cfg.parada.params.h, silentLimitH: cfg.sem_sinal.params.h, alertCfg: cfg, freshMin: FRESH_MIN,
    updatedAt: todayRow?.at ?? null,
    vehicles, drivers,
    noCard: { total: ncTotal, km: r1(ncKm), trips: noCardList.map(({ driverId, driver, a, b, day, ...t }) => t) },
    // viagens fora de horas (mais recentes primeiro): ao abrir a viatura no alerta mostram-se só as da janela
    offTrips: { total: offIds.length, trips: offList.map(({ driverId, a, b, day, ...t }) => t) },
    tripsTotal, tripsPending: tripsLeft,
    fills: { ...fillState, rows: fills.length },
  };
}

// ---------- rota de uma viatura (pontos guardados por matrícula e dia) ----------
async function syncPointsDay(db, plate, day) {
  const a = new Date(`${day}T00:00:00Z`), b = new Date(+a + DAY);
  const rows = await pages(`/vehicles/${encodeURIComponent(plate)}/events?start_timestamp=${encodeURIComponent(ct(a))}&end_timestamp=${encodeURIComponent(ct(b))}`, 10);
  const pts = [];
  for (const e of rows) {
    const la = nz(e.latitude), lo = nz(e.longitude);
    if (la == null || lo == null || (la === 0 && lo === 0)) continue;
    pts.push([Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5, nz(e.speed) ?? 0, iso(e.event_ts), e.road_speeding === true ? 1 : 0, nz(e.road_speed)]);
  }
  pts.sort((x, y) => (x[3] < y[3] ? -1 : 1));
  await db.run('INSERT OR REPLACE INTO fleet_points(plate, day, data) VALUES (?,?,?)', [plateKey(plate), day, JSON.stringify(pts)]);
  await mark(db, `pts:${plateKey(plate)}`, day);
}
export async function fleetRoute(db, q) {
  const plate = String(q.plate ?? '').trim();
  if (!plate) throw fail(422, 'Indique a matrícula.');
  const { from, to } = range(q, MAX_ROUTE_D);
  const force = q.refresh === '1';
  await ensureTrips(db, from, to, force);
  const k = plateKey(plate), days = daysIn(from, to);
  for (const day of await missingDays(db, `pts:${k}`, days, force)) await once(`pts|${k}|${day}`, () => syncPointsDay(db, plate, day));
  const fromI = from.toISOString(), toI = to.toISOString();
  const pts = [];
  for (const r of await db.all(`SELECT data FROM fleet_points WHERE plate=? AND day IN (${days.map(() => '?').join(',')}) ORDER BY day`, [k, ...days])) {
    for (const p of JSON.parse(r.data)) if (p[3] >= fromI && p[3] < toI) pts.push(p);
  }
  // muitos pontos: reduz (mantém sempre os de excesso de velocidade)
  const MAX = 12000;
  const step = Math.ceil(pts.length / MAX);
  const points = step > 1 ? pts.filter((p, i) => i % step === 0 || p[4]) : pts;
  const list = (await db.all('SELECT * FROM fleet_trips WHERE start >= ? AND start < ? ORDER BY start', [fromI, toI])).filter((t) => plateKey(t.plate) === k).map(tripRow);
  return { plate, from: fromI, to: toI, trips: list.map(({ a, b, ...t }) => t), points };
}

// ---------- quilometragem: regras «X km em N dias» (janela móvel) e alertas tratados ----------
// Alerta aberto = viatura com mais de X km nos últimos N dias. Ao marcar «tratado», a contagem dessa regra para essa viatura
// recomeça na data do tratamento (só volta a alertar se voltar a passar o limite depois disso).
export const KM_MAX_DAYS = 92;
const kmFail = (s, m) => Object.assign(new Error(m), { status: s });
export async function kmRules(db) { return db.all('SELECT * FROM fleet_km_rules ORDER BY days, km'); }
export async function saveKmRule(db, user, b) {
  const km = Math.round(Number(b?.km)), days = Math.round(Number(b?.days)), active = b?.active === false || b?.active === 0 ? 0 : 1;
  if (!(km >= 100 && km <= 100000)) throw kmFail(422, 'Indique os km (entre 100 e 100 000).');
  if (!(days >= 1 && days <= KM_MAX_DAYS)) throw kmFail(422, `Indique os dias (entre 1 e ${KM_MAX_DAYS}).`);
  const who = user.name ?? user.email, now = new Date().toISOString();
  if (b?.id) {
    const r = await db.run('UPDATE fleet_km_rules SET km=?, days=?, active=?, by_user=?, at=? WHERE id=?', [km, days, active, who, now, Number(b.id)]);
    if (!r.changes) throw kmFail(404, 'Regra não encontrada.');
  } else await db.run('INSERT INTO fleet_km_rules(km, days, active, by_user, at) VALUES (?,?,?,?,?)', [km, days, active, who, now]);
  return { ok: true };
}
export async function deleteKmRule(db, b) {
  await db.run('DELETE FROM fleet_km_rules WHERE id=?', [Number(b?.id)]);
  return { ok: true };
}
export async function handleKmAlert(db, user, b) {
  const plate = String(b?.plate ?? '').trim(), note = String(b?.note ?? '').trim().slice(0, 500);
  const list = (Array.isArray(b?.rules) ? b.rules : [{ rule: b?.rule, km: b?.km }]).map((x) => ({ rule: Number(x?.rule), km: Number(x?.km) || null }));
  if (!plate || !list.length || list.length > 20) throw kmFail(404, 'Alerta não encontrado.');
  for (const x of list) if (!(await db.get('SELECT 1 FROM fleet_km_rules WHERE id=?', [x.rule]))) throw kmFail(404, 'Alerta não encontrado.');
  if (!note) throw kmFail(422, 'Escreva o que foi feito (ex.: «trocada para a obra de Gijón»).');
  const who = user.name ?? user.email, at = new Date().toISOString();
  for (const x of list) await db.run('INSERT INTO fleet_km_handled(plate, rule_id, km, note, by_user, at) VALUES (?,?,?,?,?,?)', [plate, x.rule, x.km, note, who, at]);
  return { ok: true };
}
export async function kmReport(db, q) {
  const rules = await kmRules(db);
  const active = rules.filter((r) => r.active);
  const maxDays = Math.max(30, ...active.map((r) => r.days));
  const now = Date.now();
  const left = await ensureTrips(db, new Date(now - maxDays * DAY), new Date(now), q.refresh === '1');
  let fleet = [];
  try { fleet = (await fleetStatus()).vehicles; } catch { /* segue só com as viagens */ }
  const info = new Map(fleet.map((v) => [plateKey(v.plate), v]));
  const trips = await db.all('SELECT plate, start, km FROM fleet_trips WHERE start >= ?', [new Date(now - maxDays * DAY).toISOString()]);
  const handled = await db.all('SELECT * FROM fleet_km_handled ORDER BY at DESC');
  const lastHandled = new Map();
  for (const x of handled) { const k = `${plateKey(x.plate)}|${x.rule_id}`; if (!lastHandled.has(k)) lastHandled.set(k, x); }
  const plates = new Map();
  for (const t of trips) { const k = plateKey(t.plate); if (!plates.has(k)) plates.set(k, { plate: t.plate, list: [] }); plates.get(k).list.push(t); }
  for (const v of fleet) if (!plates.has(plateKey(v.plate))) plates.set(plateKey(v.plate), { plate: v.plate, list: [] });
  const kmSince = (list, iso) => Math.round(list.reduce((s, t) => (t.start >= iso ? s + t.km : s), 0));
  const alerts = [], vehicles = [];
  for (const [k, p] of plates) {
    const v = info.get(k);
    const hits = [];
    const row = { plate: v?.plate ?? p.plate, model: v?.model ?? '', kind: v?.kind ?? 'car', km30: kmSince(p.list, new Date(now - 30 * DAY).toISOString()), windows: {} };
    for (const r of active) {
      const from = new Date(now - r.days * DAY).toISOString();
      const h = lastHandled.get(`${k}|${r.id}`);
      const start = h && h.at > from ? h.at : from;
      const km = kmSince(p.list, start);
      row.windows[r.id] = km;
      if (km > r.km) hits.push({ plate: row.plate, model: row.model, rule: r.id, limit: r.km, days: r.days, km, since: start, resetByHandling: start !== from, perDay: Math.round(km / Math.max(1, (now - +new Date(start)) / DAY)) });
    }
    // uma linha por viatura: a regra mais grave à frente, as outras ultrapassadas em «rules»
    if (hits.length) { hits.sort((a, b) => b.km / b.limit - a.km / a.limit); alerts.push({ ...hits[0], rules: hits.map((x) => ({ rule: x.rule, limit: x.limit, days: x.days, km: x.km })) }); }
    vehicles.push(row);
  }
  alerts.sort((a, b) => b.km / b.limit - a.km / a.limit);
  vehicles.sort((a, b) => b.km30 - a.km30);
  return { rules, alerts, vehicles, handled: handled.slice(0, 200).map((x) => ({ plate: x.plate, rule: x.rule_id, km: x.km, note: x.note, by: x.by_user, at: x.at })), tripsPending: left };
}
