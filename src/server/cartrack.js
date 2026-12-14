// Cartrack Fleet API (viaturas no mapa) — em afinação: só o perfil master vê (14/12/2026).
// Autenticação HTTP Basic: CARTRACK_USER (ex.: FONS00053) + CARTRACK_KEY (chave API do Fleetweb, de preferência de um sub-utilizador
// só com as viaturas necessárias). A chave fica no servidor; o navegador só recebe os campos abaixo.
// RGPD: não se envia o condutor nem as etiquetas de identificação; só matrícula, nome da viatura, posição e estado.

const DEFAULT_URL = 'https://fleetapi-pt.cartrack.com/rest';
const CACHE_MS = 30 * 1000; // /vehicles/status tem limite de 60 pedidos por minuto (conta inteira)
let cache = null; // { at, key, data }

const fail = (status, msg) => Object.assign(new Error(msg), { status });
export const fleetConfigured = () => !!(process.env.CARTRACK_USER && process.env.CARTRACK_KEY);

/** Só para os testes: esquece a última resposta guardada. */
export const resetFleetCache = () => { cache = null; };

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => (v == null ? null : v === true || v === 'true' || v === 1);

/** Estado mais recente das viaturas: [{ id, plate, name, lat, lng, at, speed, ignition, idling, bearing, addr }]. */
export async function fleetStatus() {
  if (!fleetConfigured()) throw fail(503, 'A integração Cartrack ainda não está configurada (CARTRACK_USER e CARTRACK_KEY).');
  const base = (process.env.CARTRACK_URL || DEFAULT_URL).replace(/\/+$/, '');
  const key = `${base}|${process.env.CARTRACK_USER}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return { ...cache.data, cached: true };
  let r;
  try {
    r = await fetch(`${base}/vehicles/status`, {
      headers: { authorization: `Basic ${Buffer.from(`${process.env.CARTRACK_USER}:${process.env.CARTRACK_KEY}`).toString('base64')}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw fail(502, 'Não foi possível contactar a Cartrack. Tente de novo dentro de momentos.'); }
  if (r.status === 401 || r.status === 403) throw fail(502, 'A Cartrack recusou o utilizador ou a chave API (verifique CARTRACK_USER e CARTRACK_KEY).');
  if (r.status === 429) {
    if (cache && cache.key === key) return { ...cache.data, cached: true, stale: true };
    throw fail(503, 'A Cartrack pediu para esperar (limite de pedidos). Tente dentro de um minuto.');
  }
  if (!r.ok) throw fail(502, `A Cartrack respondeu com erro (${r.status}).`);
  let j;
  try { j = await r.json(); } catch { throw fail(502, 'Resposta da Cartrack inválida.'); }
  const rows = Array.isArray(j?.data) ? j.data : [];
  const vehicles = rows.map((v) => {
    const loc = v.location ?? {};
    return {
      id: v.vehicle_id ?? v.registration ?? null,
      plate: v.registration ?? '',
      name: v.vehicle_name ?? '',
      lat: num(loc.latitude), lng: num(loc.longitude),
      at: loc.updated ?? v.event_ts ?? null,
      speed: num(v.speed), ignition: bool(v.ignition), idling: bool(v.idling), bearing: num(v.bearing),
      addr: loc.position_description ?? '',
    };
  });
  const data = { vehicles, fetchedAt: new Date().toISOString() };
  cache = { at: Date.now(), key, data };
  return data;
}
