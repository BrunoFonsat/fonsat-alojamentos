// Catálogo de alertas da frota (Configurações › Alertas): cada tipo liga/desliga e tem os seus limites.
// Os ligados aparecem em «Alertas» e contam no número da lateral. Guardado em fleet_alert_cfg (uma linha por tipo).
const fail = (status, msg) => Object.assign(new Error(msg), { status });

/** Tipos de alerta: valores por defeito e limites aceites para cada parâmetro ([mín, máx] ou 'hora' / 'bool'). */
export const ALERT_TYPES = {
  velocidade: { label: 'Pico de velocidade', on: 1, params: { kmh: 140 }, rules: { kmh: [60, 250] },
    help: 'Viaturas com um pico acima deste valor no período.' },
  acima_limite: { label: 'Tempo acima do limite da estrada', on: 0, params: { pct: 15, minKm: 50 }, rules: { pct: [1, 100], minKm: [0, 10000] },
    help: 'Viaturas que passam mais desta % do tempo de condução acima do limite da estrada (só com pelo menos estes km no período).' },
  parada: { label: 'Viatura parada', on: 1, params: { h: 48 }, rules: { h: [6, 720] },
    help: 'Viaturas que não andam há mais destas horas.' },
  sem_sinal: { label: 'Sem sinal da centralina', on: 1, params: { h: 48 }, rules: { h: [1, 720] },
    help: 'A centralina não comunica há mais destas horas (bateria, avaria ou garagem sem rede).' },
  sem_cartao: { label: 'Viagens sem motorista identificado', on: 0, params: { n: 10 }, rules: { n: [1, 1000] },
    help: 'Viaturas com mais do que este número de viagens em que o motorista não passou o identificador da Cartrack, no período.' },
  fora_horas: { label: 'Condução fora de horas', on: 0, params: { from: '22:00', to: '06:00', weekend: 1 }, rules: { from: 'hora', to: 'hora', weekend: 'bool' },
    help: 'Viagens que começam neste intervalo (hora de Espanha) e, se marcado, ao fim de semana.' },
  quilometragem: { label: 'Quilometragem', on: 1, params: {}, rules: {},
    help: 'Regras «mais de X km em N dias» (definidas mais abaixo).' },
  combustivel: { label: 'Combustível (extrato × centralina)', on: 1, params: { overPct: 15, matchH: 3, sensorPct: 30 }, rules: { overPct: [1, 100], matchH: [1, 24], sensorPct: [1, 100] },
    help: 'Litros a mais (> % do detetado), janela para encontrar o abastecimento na centralina (horas) e centralina suspeita (deteta menos de % dos abastecimentos pagos).' },
};

/** Configuração em vigor: valores por defeito + o que foi gravado. */
export async function alertConfig(db) {
  const saved = new Map((await db.all('SELECT * FROM fleet_alert_cfg')).map((r) => [r.key, r]));
  const out = {};
  for (const [key, t] of Object.entries(ALERT_TYPES)) {
    const s = saved.get(key);
    let params = { ...t.params };
    try { if (s?.params) params = { ...params, ...JSON.parse(s.params) }; } catch { /* valores por defeito */ }
    out[key] = { key, label: t.label, help: t.help, on: s ? !!s.on_ : !!t.on, params, defaults: t.params, by: s?.by_user ?? null, at: s?.at ?? null };
  }
  return out;
}

export async function saveAlertConfig(db, user, body) {
  const key = String(body?.key ?? ''), t = ALERT_TYPES[key];
  if (!t) throw fail(404, 'Tipo de alerta desconhecido.');
  const params = {};
  for (const [p, rule] of Object.entries(t.rules)) {
    const v = body?.params?.[p] ?? t.params[p];
    if (rule === 'hora') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw fail(422, 'Hora inválida (use HH:MM).'); params[p] = String(v); }
    else if (rule === 'bool') params[p] = v ? 1 : 0;
    else { const n = Number(v); if (!Number.isFinite(n) || n < rule[0] || n > rule[1]) throw fail(422, `«${t.label}»: valor fora do intervalo (${rule[0]}–${rule[1]}).`); params[p] = n; }
  }
  await db.run('INSERT INTO fleet_alert_cfg(key, on_, params, by_user, at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET on_=excluded.on_, params=excluded.params, by_user=excluded.by_user, at=excluded.at',
    [key, body?.on === false || body?.on === 0 ? 0 : 1, JSON.stringify(params), user.name ?? user.email, new Date().toISOString()]);
  return { ok: true };
}

const MADRID = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
/** A viagem começa fora de horas? (hora de Espanha; intervalo pode passar a meia-noite) */
export function offHours(isoStart, p) {
  const parts = Object.fromEntries(MADRID.formatToParts(new Date(isoStart)).map((x) => [x.type, x.value]));
  if (p.weekend && (parts.weekday === 'Sat' || parts.weekday === 'Sun')) return true;
  const m = Number(parts.hour) * 60 + Number(parts.minute);
  const [fh, fm] = p.from.split(':').map(Number), [th, tm] = p.to.split(':').map(Number);
  const a = fh * 60 + fm, b = th * 60 + tm;
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
