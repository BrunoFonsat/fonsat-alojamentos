// Rastreio de viaturas (página #/rastreioviaturas): consumo, velocidades, viaturas paradas e rotas, a partir da Cartrack.
// Só leitura na Cartrack. Viagens e pontos da rota pedem-se na hora (rápido); os abastecimentos detetados pela
// centralina só se podem pedir 1 dia de cada vez (~20 s por dia), por isso ficam copiados em fleet_fills.
// RGPD: nunca se guarda nem se envia o condutor; tudo é por viatura (matrícula).
import { ctGet, fleetStatus, fixText } from './cartrack.js';

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const DAY = 864e5;
export const STOP_H = 48; // «parada» = sem andar há mais de 48 h
const MAX_RANGE_D = 92;   // ranking: até ~3 meses
const MAX_ROUTE_D = 31;   // rota: até 1 mês de pontos

const pad = (n) => String(n).padStart(2, '0');
/** Data → texto UTC no formato da Cartrack: «AAAA-MM-DD hh:mm:ss». */
const ct = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
/** Hora da Cartrack («2026-12-16 17:56:35+00») → ISO. */
export const iso = (t) => { if (!t) return null; const d = new Date(String(t).replace(' ', 'T').replace(/\+00(:?00)?$/, 'Z')); return Number.isNaN(+d) ? null : d.toISOString(); };
const nz = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const plateKey = (t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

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

// ---------- viagens (memória 5 min por período) ----------
const tripCache = new Map();
async function trips(from, to, plate = null) {
  const key = `${plate ?? '*'}|${+from}|${+to}`;
  const hit = tripCache.get(key);
  if (hit && Date.now() - hit.at < (+to - +from > 20 * DAY ? 15 : 5) * 60e3) return hit.rows;
  const path = `/trips${plate ? `/${encodeURIComponent(plate)}` : ''}?start_timestamp=${encodeURIComponent(ct(from))}&end_timestamp=${encodeURIComponent(ct(to))}`;
  const rows = (await pages(path)).map((t) => ({
    id: t.trip_id, vid: t.vehicle_id, plate: t.registration ?? '',
    start: iso(t.start_timestamp), end: iso(t.end_timestamp),
    secs: nz(t.trip_duration_seconds) ?? 0, idle: nz(t.idle_time_seconds) ?? 0,
    km: (nz(t.trip_distance) ?? 0) / 1000, max: nz(t.max_speed),
    speeding: nz(t.road_speeding_duration_seconds) ?? 0, // segundos acima do limite da estrada
    harsh:(nz(t.harsh_braking_events) ?? 0) + (nz(t.harsh_acceleration_events) ?? 0) + (nz(t.harsh_cornering_events) ?? 0),
    from: fixText(t.start_location), to: fixText(t.end_location),
    a: t.start_coordinates ? [nz(t.start_coordinates.latitude), nz(t.start_coordinates.longitude)] : null,
    b: t.end_coordinates ? [nz(t.end_coordinates.latitude), nz(t.end_coordinates.longitude)] : null,
  })).filter((t) => t.start);
  if (tripCache.size > 50) tripCache.clear();
  tripCache.set(key, { at: Date.now(), rows });
  return rows;
}

// ---------- abastecimentos (cópia na base de dados, 1 dia UTC por pedido) ----------
const dayOf = (d) => d.toISOString().slice(0, 10);
const daysIn = (from, to) => { const out = []; for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t < +to; t += DAY) out.push(dayOf(new Date(t))); return out; };
const sync = { running: false, queue: [], error: null, done: 0 };

async function syncDay(db, day) {
  const a = new Date(`${day}T00:00:00Z`), b = new Date(+a + DAY);
  const rows = await pages(`/fuel/fills?start_timestamp=${encodeURIComponent(ct(a))}&end_timestamp=${encodeURIComponent(ct(b))}`, 5);
  await db.run('DELETE FROM fleet_fills WHERE at >= ? AND at < ?', [a.toISOString(), b.toISOString()]);
  for (const f of rows) {
    const at = iso(f.fill_timestamp), l = nz(f.fill_amount_litres);
    if (!at || l == null || !f.registration) continue;
    await db.run('INSERT OR REPLACE INTO fleet_fills(plate, at, litres, odometer, accurate, vehicle_id) VALUES (?,?,?,?,?,?)',
      [f.registration, at, Math.round(l * 100) / 100, nz(f.fill_odometer), f.accurate === false ? 0 : 1, nz(f.vehicle_id)]);
  }
  // dias já fechados (antes de ontem, UTC) não mudam: ficam marcados e não se pedem de novo
  if (+b < Date.now() - DAY) await db.run('INSERT OR REPLACE INTO fleet_days(day, synced_at) VALUES (?,?)', [day, new Date().toISOString()]);
}
async function runSync(db) {
  if (sync.running) return;
  sync.running = true; sync.error = null;
  try {
    while (sync.queue.length) { const d = sync.queue[0]; await syncDay(db, d); sync.queue.shift(); sync.done++; }
  } catch (e) { sync.error = e.message; sync.queue = []; } finally { sync.running = false; }
}
/** Põe na fila os dias do período ainda sem cópia (e os 2 últimos dias, que ainda podem mudar). */
async function ensureFills(db, from, to) {
  const days = daysIn(from, to);
  const have = new Set((await db.all('SELECT day FROM fleet_days WHERE day >= ? AND day <= ?', [days[0], days.at(-1)])).map((r) => r.day));
  const recent = Date.now() - 2 * DAY;
  const lastPulled = sync.recentAt ?? 0;
  const want = days.filter((d) => !have.has(d) && (new Date(`${d}T00:00:00Z`) < recent || Date.now() - lastPulled > 30 * 60e3));
  if (want.some((d) => new Date(`${d}T00:00:00Z`) >= recent)) sync.recentAt = Date.now();
  for (const d of want.reverse()) if (!sync.queue.includes(d)) sync.queue.push(d); // mais recentes primeiro
  if (sync.queue.length) runSync(db); // em segundo plano
  return { pending: sync.queue.length, running: sync.running, error: sync.error };
}

// ---------- resumo por viatura ----------
export async function fleetSummary(db, q) {
  const { from, to } = range(q, MAX_RANGE_D);
  const [status, list] = await Promise.all([fleetStatus(), trips(from, to)]);
  // última vez que cada viatura andou: viagens dos últimos 30 dias (independente do período escolhido)
  const recent = +to - +from >= 30 * DAY - 36e5 && +to > Date.now() - 60e3 ? list : await trips(new Date(Date.now() - 30 * DAY), new Date());
  const lastMove = new Map();
  for (const t of recent) { const k = plateKey(t.plate); if (!lastMove.has(k) || t.end > lastMove.get(k)) lastMove.set(k, t.end); }
  const syncState = await ensureFills(db, from, to);
  const fills = await db.all('SELECT plate, at, litres, accurate, odometer FROM fleet_fills WHERE at >= ? AND at < ? ORDER BY at', [from.toISOString(), to.toISOString()]);

  const by = new Map();
  for (const v of status.vehicles) by.set(plateKey(v.plate), { plate: v.plate, model: v.model, kind: v.kind, colour: v.colour, addr: fixText(v.addr), lat: v.lat, lng: v.lng, seen: v.at ? iso(v.at) ?? v.at : null, km: 0, secs: 0, idle: 0, trips: 0, max: null, speeding: 0, harsh: 0, litres: 0, fills: 0, rough: 0 });
  const row = (p) => { const k = plateKey(p); if (!by.has(k)) by.set(k, { plate: p, model: '', kind: 'car', colour: '', addr: '', lat: null, lng: null, seen: null, km: 0, secs: 0, idle: 0, trips: 0, max: null, speeding: 0, harsh: 0, litres: 0, fills: 0, rough: 0 }); return by.get(k); };
  for (const t of list) {
    const r = row(t.plate);
    r.km += t.km; r.secs += t.secs; r.idle += t.idle; r.trips++; r.speeding += t.speeding; r.harsh += t.harsh;
    if (t.max != null && (r.max == null || t.max > r.max)) r.max = t.max;
  }
  for (const f of fills) { const r = row(f.plate); r.litres += f.litres; r.fills++; if (!f.accurate) r.rough++; (r.list ??= []).push(f); }
  // consumo «de depósito a depósito»: litros dos abastecimentos a seguir ao primeiro ÷ km do conta-quilómetros entre o primeiro e o último
  // (não depende de quando calhou o abastecimento dentro do período). Precisa de 2 abastecimentos e de pelo menos 100 km entre eles.
  const tank = (r) => {
    const L = (r.list ?? []).filter((f) => f.odometer != null);
    if (L.length < 2) return null;
    const km = (L.at(-1).odometer - L[0].odometer) / 1000;
    if (!(km >= 100)) return null;
    const litres = L.slice(1).reduce((s, f) => s + f.litres, 0);
    return { km, litres, l100: Math.round((litres / km) * 1000) / 10 };
  };

  const now = Date.now();
  const vehicles = [...by.values()].map((r) => {
    const drive = Math.max(0, r.secs - r.idle) / 3600;
    const lm = lastMove.get(plateKey(r.plate)) ?? null;
    const stoppedH = lm ? (now - +new Date(lm)) / 36e5 : null; // null = não andou nos últimos 30 dias
    const silentH = r.seen ? (now - +new Date(r.seen)) / 36e5 : null;
    return {
      plate: r.plate, model: r.model, kind: r.kind, colour: r.colour, addr: r.addr, lat: r.lat, lng: r.lng,
      km: Math.round(r.km * 10) / 10, trips: r.trips, driveH: Math.round(drive * 10) / 10, idleH: Math.round((r.idle / 3600) * 10) / 10,
      litres: Math.round(r.litres * 10) / 10, fills: r.fills, roughFills: r.rough,
      ...(() => { const t = tank(r); return { l100: t?.l100 ?? null, tankKm: t ? Math.round(t.km) : null, tankL: t ? Math.round(t.litres * 10) / 10 : null }; })(),
      avg: drive > 0.05 ? Math.round(r.km / drive) : null, max: r.max, harsh: r.harsh,
      overMin: Math.round(r.speeding / 60), overPct: r.secs - r.idle > 0 ? Math.round((r.speeding / Math.max(1, r.secs - r.idle)) * 1000) / 10 : null,
      lastMove: lm, stoppedH: stoppedH == null ? null : Math.round(stoppedH), lastSignal: r.seen, silentH: silentH == null ? null : Math.round(silentH),
    };
  });
  return { from: from.toISOString(), to: to.toISOString(), stopH: STOP_H, vehicles, fills: { ...syncState, rows: fills.length } };
}

// ---------- rota de uma viatura ----------
export async function fleetRoute(q) {
  const plate = String(q.plate ?? '').trim();
  if (!plate) throw fail(422, 'Indique a matrícula.');
  const { from, to } = range(q, MAX_ROUTE_D);
  const list = await trips(from, to, plate);
  const pts = [];
  // pontos por dia (cada pedido até 1000 pontos por página)
  for (let a = +from; a < +to; a += DAY) {
    const b = Math.min(+to, a + DAY);
    const rows = await pages(`/vehicles/${encodeURIComponent(plate)}/events?start_timestamp=${encodeURIComponent(ct(new Date(a)))}&end_timestamp=${encodeURIComponent(ct(new Date(b)))}`, 10);
    for (const e of rows) {
      const la = nz(e.latitude), lo = nz(e.longitude);
      if (la == null || lo == null || (la === 0 && lo === 0)) continue;
      pts.push([Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5, nz(e.speed) ?? 0, iso(e.event_ts), e.road_speeding === true ? 1 : 0, nz(e.road_speed)]);
    }
  }
  pts.sort((x, y) => (x[3] < y[3] ? -1 : 1));
  // muitos pontos: reduz (mantém sempre os de excesso de velocidade)
  const MAX = 12000;
  const step = Math.ceil(pts.length / MAX);
  const points = step > 1 ? pts.filter((p, i) => i % step === 0 || p[4]) : pts;
  return {
    plate, from: from.toISOString(), to: to.toISOString(),
    trips: list.sort((x, y) => (x.start < y.start ? -1 : 1)).map(({ vid, ...t }) => t),
    points,
  };
}
