// Cartrack Fleet API (viaturas no mapa) — em afinação: só o perfil master vê (14/12/2026).
// Autenticação HTTP Basic: CARTRACK_USER (ex.: FONS00053) + CARTRACK_KEY (chave API do Fleetweb, de preferência de um sub-utilizador
// só com as viaturas necessárias). A chave fica no servidor; o navegador só recebe os campos abaixo.
// RGPD: não se envia o condutor nem as etiquetas de identificação; só matrícula, nome da viatura, posição e estado.

const DEFAULT_URL = 'https://fleetapi-pt.cartrack.com/rest';
const CACHE_MS = 8 * 1000; // /vehicles/status tem limite de 60 pedidos por minuto (conta inteira); o mapa pede a cada 10 s
const DETAILS_MS = 60 * 60 * 1000; // ficha das viaturas (tipo, marca, modelo) muda pouco: 1 hora
let cache = null; // { at, key, data }
let details = null; // { at, key, map: Map(vehicle_id → { type, make, model, colour }) }
const DETAILS_DB_MS = 24 * 60 * 60 * 1000; // na BD: 1 dia (o Vercel perde a memória entre pedidos; assim não se pede /vehicles a cada abertura)
let store = null; // base de dados para guardar a ficha das viaturas (settings.ct_vehicles)
/** Liga a base de dados (chamado ao criar a aplicação). */
export const useFleetStore = (db) => { store = db; };

// A Cartrack não diz o número de lugares: a carrinha de 9 lugares reconhece-se pelo modelo, confirmado com a frota
// real a 17/12/2026 (Vito, Viano, Tourneo Custom, Proace/Proace Verso, Spacetourer, Jumpy, Vivaro, Transporter,
// Transit/Transit Custom/Transit 350E). As comerciais pequenas (Transit Connect/Courier, Tourneo Courier, Kangoo,
// Citan, Dokker) ficam carro. Outras de 9 lugares: pôr a matrícula em CARTRACK_VANS (separadas por vírgulas).
const VAN_RE = /\b(vito|viano|tourneo custom|proace|spacetourer|jumpy|vivaro|transporter|transit(?! (connect|courier))|traveller|caravelle|multivan|minibus|mini-bus|9 ?lug|9 ?seat)/i;
const plateKey = (t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const vanList = () => new Set(String(process.env.CARTRACK_VANS ?? '').split(',').map(plateKey).filter(Boolean));

const fail = (status, msg) => Object.assign(new Error(msg), { status });
export const fleetConfigured = () => !!(process.env.CARTRACK_USER && process.env.CARTRACK_KEY);

/** Só para os testes: esquece a última resposta guardada. */
export const resetFleetCache = () => { cache = null; details = null; };

/** Corrige texto UTF-8 que chegou lido como Latin-1 («EdifÃ­cio» → «Edifício»); se não for o caso, fica igual. */
export const fixText = (t) => { const v = String(t ?? ''); if (!/[ÃÂ]/.test(v)) return v; try { const r = Buffer.from(v, 'latin1').toString('utf8'); return r.includes('\uFFFD') ? v : r; } catch { return v; } };
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => (v == null ? null : v === true || v === 'true' || v === 1);

export const fleetBase = () => (process.env.CARTRACK_URL || DEFAULT_URL).replace(/\/+$/, '');
const authHeader = () => `Basic ${Buffer.from(`${process.env.CARTRACK_USER}:${process.env.CARTRACK_KEY}`).toString('base64')}`;

// Motivo legível de cada falha (é mostrado a quem usa a app, ex.: na importação do controlo de frota)
const netFail = (e, ms) => (e?.name === 'TimeoutError' || e?.name === 'AbortError'
  ? fail(502, `A Cartrack demorou mais de ${Math.round(ms / 1000)} segundos a responder (serviço lento ou em baixo do lado deles). Tente de novo dentro de momentos.`)
  : fail(502, 'Não foi possível ligar ao servidor da Cartrack (falha de rede ou serviço deles indisponível). Tente de novo dentro de momentos.'));
const httpFail = (status) => fail(502, status >= 500
  ? `A Cartrack está com uma falha no serviço deles (erro ${status}). Tente mais tarde.`
  : `A Cartrack não aceitou o pedido (erro ${status}).`);

/** GET genérico à Cartrack (só leitura). Devolve o JSON; erros com status para o HttpError. */
export async function ctGet(path, timeout = 60000) {
  if (!fleetConfigured()) throw fail(503, 'A ligação à Cartrack não está configurada no servidor da app (faltam o utilizador e a chave de acesso).');
  let r;
  try { r = await fetch(`${fleetBase()}${path}`, { headers: { authorization: authHeader(), accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw netFail(e, timeout); }
  if (r.status === 401 || r.status === 403) throw fail(502, 'A Cartrack recusou a chave de acesso da app (pode ter sido alterada ou desativada na conta Cartrack).');
  if (r.status === 429) throw fail(503, 'A Cartrack pediu para esperar: foram feitos demasiados pedidos seguidos (limite deles). Tente dentro de um minuto.');
  if (r.status === 404) return { data: [] };
  if (!r.ok) throw httpFail(r.status);
  try { return await r.json(); } catch { throw fail(502, 'Resposta da Cartrack inválida.'); }
}

/** Tipo, marca e modelo de cada viatura (GET /vehicles, paginado). Se falhar, segue sem eles (tudo aparece como carro). */
async function fleetDetails(base, key) {
  if (details && details.key === key && Date.now() - details.at < DETAILS_MS) return details.map;
  if (store) {
    try {
      const row = await store.get("SELECT value FROM settings WHERE key='ct_vehicles'");
      const saved = row ? JSON.parse(row.value) : null;
      if (saved && saved.key === key && Date.now() - saved.at < DETAILS_DB_MS) { details = { at: Date.now(), key, map: new Map(saved.rows) }; return details.map; }
    } catch { /* segue para a Cartrack */ }
  }
  const map = new Map();
  try {
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`${base}/vehicles?page=${page}&limit=500`, { headers: { authorization: authHeader(), accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) break;
      const rows = (await r.json())?.data;
      if (!Array.isArray(rows)) break;
      for (const v of rows) map.set(v.vehicle_id, { type: v.vehicle_type ?? '', make: v.manufacturer ?? '', model: v.model ?? '', colour: v.colour ?? '', tank: num(v.fuel_capacity) });
      if (rows.length < 500) break;
    }
  } catch { /* sem ficha: segue só com o estado */ }
  details = { at: Date.now(), key, map };
  if (store && map.size) {
    try { await store.run("INSERT OR REPLACE INTO settings(key, value) VALUES ('ct_vehicles', ?)", [JSON.stringify({ at: Date.now(), key, rows: [...map] })]); } catch { /* só cache */ }
  }
  return map;
}

/** Estado mais recente das viaturas: [{ id, plate, name, kind, model, type, colour, lat, lng, at, speed, ignition, idling, bearing, addr }]. */
export async function fleetStatus() {
  if (!fleetConfigured()) throw fail(503, 'A ligação à Cartrack não está configurada no servidor da app (faltam o utilizador e a chave de acesso).');
  const base = (process.env.CARTRACK_URL || DEFAULT_URL).replace(/\/+$/, '');
  const key = `${base}|${process.env.CARTRACK_USER}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return { ...cache.data, cached: true };
  let r;
  try {
    r = await fetch(`${base}/vehicles/status`, {
      headers: { authorization: authHeader(), accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) { throw netFail(e, 15000); }
  if (r.status === 401 || r.status === 403) throw fail(502, 'A Cartrack recusou a chave de acesso da app (pode ter sido alterada ou desativada na conta Cartrack).');
  if (r.status === 429) {
    if (cache && cache.key === key) return { ...cache.data, cached: true, stale: true };
    throw fail(503, 'A Cartrack pediu para esperar: foram feitos demasiados pedidos seguidos (limite deles). Tente dentro de um minuto.');
  }
  if (!r.ok) throw httpFail(r.status);
  let j;
  try { j = await r.json(); } catch { throw fail(502, 'Resposta da Cartrack inválida.'); }
  const rows = Array.isArray(j?.data) ? j.data : [];
  const info = await fleetDetails(base, key), vans = vanList();
  const vehicles = rows.map((v) => {
    const loc = v.location ?? {}, d = info.get(v.vehicle_id) ?? {};
    const model = [d.make, d.model].filter(Boolean).join(' ');
    const isVan = vans.has(plateKey(v.registration)) || VAN_RE.test(`${d.type ?? ''} ${model} ${v.vehicle_name ?? ''}`);
    return {
      id: v.vehicle_id ?? v.registration ?? null,
      plate: v.registration ?? '',
      name: v.vehicle_name ?? '',
      kind: isVan ? 'van' : 'car', model, type: d.type ?? '', colour: d.colour ?? '', tank: d.tank ?? null,
      lat: num(loc.latitude), lng: num(loc.longitude),
      at: loc.updated ?? v.event_ts ?? null,
      speed: num(v.speed), ignition: bool(v.ignition), idling: bool(v.idling), bearing: num(v.bearing),
      addr: fixText(loc.position_description),
    };
  });
  const data = { vehicles, fetchedAt: new Date().toISOString() };
  cache = { at: Date.now(), key, data };
  return data;
}
