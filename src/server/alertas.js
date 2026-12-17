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
  fora_horas: { label: 'Condução fora de horas', on: 0, params: { windows: [{ name: 'Noite', days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }, { name: 'Fim de semana', days: [6, 7], from: '00:00', to: '00:00' }] }, rules: { windows: 'janelas' },
    help: 'Cada alerta tem os seus dias e horário (hora de Espanha; conta a hora a que a viagem começa). Se passar da meia-noite, pertence ao dia em que começa; «até 00:00» = até à meia-noite; início = fim = dia inteiro. Podem sobrepor-se: a viagem conta em cada um.' },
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
    if (key === 'fora_horas') { // só janelas; o formato antigo gravado (das/às + fins de semana) converte-se
      let sv = {}; try { sv = s?.params ? JSON.parse(s.params) : {}; } catch { /* por defeito */ }
      params = { windows: Array.isArray(sv.windows) ? sv.windows : 'from' in sv ? legacyWindows(sv) : t.params.windows };
    }
    out[key] = { key, label: t.label, help: t.help, on: s ? !!s.on_ : !!t.on, params, defaults: t.params, by: s?.by_user ?? null, at: s?.at ?? null };
  }
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
// formato antigo (um intervalo + «fins de semana») → janelas
function legacyWindows(p) {
  const out = [{ name: 'Noite', days: [1, 2, 3, 4, 5, 6, 7], from: HHMM.test(p.from) ? p.from : '22:00', to: HHMM.test(p.to) ? p.to : '06:00' }];
  if (Number(p.weekend ?? 1)) out.push({ name: 'Fim de semana', days: [6, 7], from: '00:00', to: '00:00' });
  return out;
}
function cleanWindows(v) {
  if (!Array.isArray(v) || v.length > 20) throw fail(422, '«Fora de horas»: no máximo 20 alertas.');
  return v.map((w, i) => {
    const days = [...new Set((Array.isArray(w?.days) ? w.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort((a, b) => a - b);
    if (!days.length) throw fail(422, `«Fora de horas» ${i + 1}: escolha pelo menos um dia.`);
    if (!HHMM.test(String(w?.from)) || !HHMM.test(String(w?.to))) throw fail(422, 'Hora inválida (use HH:MM).');
    return { name: String(w?.name ?? '').trim().slice(0, 40), days, from: String(w.from), to: String(w.to) };
  });
}

export async function saveAlertConfig(db, user, body) {
  const key = String(body?.key ?? ''), t = ALERT_TYPES[key];
  if (!t) throw fail(404, 'Tipo de alerta desconhecido.');
  const params = {};
  for (const [p, rule] of Object.entries(t.rules)) {
    const v = body?.params?.[p] ?? t.params[p];
    if (rule === 'janelas') params[p] = cleanWindows(v);
    else if (rule === 'hora') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw fail(422, 'Hora inválida (use HH:MM).'); params[p] = String(v); }
    else if (rule === 'bool') params[p] = v ? 1 : 0;
    else { const n = Number(v); if (!Number.isFinite(n) || n < rule[0] || n > rule[1]) throw fail(422, `«${t.label}»: valor fora do intervalo (${rule[0]}–${rule[1]}).`); params[p] = n; }
  }
  await db.run('INSERT INTO fleet_alert_cfg(key, on_, params, by_user, at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET on_=excluded.on_, params=excluded.params, by_user=excluded.by_user, at=excluded.at',
    [key, body?.on === false || body?.on === 0 ? 0 : 1, JSON.stringify(params), user.name ?? user.email, new Date().toISOString()]);
  return { ok: true };
}

const MADRID = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const mins = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
/** Em que alertas «fora de horas» cai a viagem (índices das janelas). Hora de Espanha; a janela que passa da meia-noite pertence ao dia em que começa. */
/** Dia da semana (1 = segunda … 7 = domingo) e minuto do dia, na hora de Espanha. */
export function madridDowMin(isoStart) {
  const parts = Object.fromEntries(MADRID.formatToParts(new Date(isoStart)).map((x) => [x.type, x.value]));
  return [WD[parts.weekday], Number(parts.hour) * 60 + Number(parts.minute)];
}
export function offWindows(isoStart, windows) { const [d, m] = madridDowMin(isoStart); return offWindowsAt(d, m, windows); }
/** O mesmo que offWindows, a partir do dia da semana e do minuto já calculados (resumos diários). */
export function offWindowsAt(day, m, windows) {
  const prev = day === 1 ? 7 : day - 1;
  const out = [];
  (windows ?? []).forEach((w, i) => {
    const a = mins(w.from), b = mins(w.to), has = (d) => w.days.includes(d);
    const hit = a < b ? has(day) && m >= a && m < b : (has(day) && m >= a) || (has(prev) && m < b);
    if (hit) out.push(i);
  });
  return out;
}
const DAY_TXT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
/** «Sex–Dom 00:00–03:00», «Todos os dias 22:00–06:00», «Sáb, Dom dia inteiro». */
export function windowText(w) {
  const d = [...w.days].sort((a, b) => a - b), runs = [];
  for (const x of d) { const r = runs.at(-1); if (r && x === r[1] + 1) r[1] = x; else runs.push([x, x]); }
  const days = d.length === 7 ? 'Todos os dias' : runs.map(([a, b]) => (a === b ? DAY_TXT[a] : b === a + 1 ? `${DAY_TXT[a]}, ${DAY_TXT[b]}` : `${DAY_TXT[a]}–${DAY_TXT[b]}`)).join(', ');
  return `${days} ${w.from === w.to ? 'dia inteiro' : `${w.from}–${w.to === '00:00' ? '24:00' : w.to}`}`;
}
