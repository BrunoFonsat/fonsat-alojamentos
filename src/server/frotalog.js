// Histórico da frota: quem mudou o quê e quando (só o master consulta).
// Regista as alterações feitas na página do rastreio (cartões, letras, combustível das viaturas,
// regras de km, alertas tratados, catálogo de alertas, extratos importados).
// Os registos anteriores a este histórico são reconstruídos uma vez a partir do que já estava
// guardado com data e utilizador (ficam marcados como «reconstruído»: só se conhece o último estado).
import { alertConfig, ALERT_TYPES, windowText } from './alertas.js';
import { cardKey, cardAlias } from './combustivel.js';

const LINK_TXT = { frota: 'viatura da frota', funcionario: 'viatura de funcionário', alugado: 'viatura alugada', nenhum: 'sem viatura' };
const FUEL_TXT = { gasoleo: 'gasóleo', gasolina: 'gasolina', eletrico: 'elétrico' };
export const LOG_KINDS = { cartao: 'Cartões', combustivel: 'Combustível das viaturas', km: 'Quilometragem', alertas: 'Configuração de alertas', extrato: 'Extratos' };

const who = (u) => u.name ?? u.email ?? '';
const card = (label, alias) => { const m = /^(\d{6,})-(\d{4})$/.exec(label ?? ''); return m ? (alias ? `${m[1]}${alias}` : `${m[1]} (…${m[2]})`) : label; };
const dmy = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const linkTxt = (l) => { const car = l.type === 'nenhum' ? '' : `${LINK_TXT[l.type] ?? l.type}${l.plate ? ` ${l.plate}` : ''}`; return l.person ? (car ? `${car} e a ${l.person}` : l.person) : car || LINK_TXT.nenhum; };
const PARAM_TXT = { kmh: (v) => `${v} km/h`, pct: (v) => `${v}% acima do limite`, minKm: (v) => `mín. ${v} km`, h: (v) => `${v} h`, n: (v) => `${v} viagens`,
  windows: (v) => (Array.isArray(v) && v.length ? v.map((w) => `${w.name ? `${w.name}: ` : ''}${windowText(w)}`).join('; ') : 'sem alertas'),
  from: (v) => `das ${v}`, to: (v) => `às ${v}`, weekend: (v) => (Number(v) ? 'inclui fim de semana' : 'sem fim de semana'),
  overPct: (v) => `litros a mais ${v}%`, matchH: (v) => `janela ${v} h`, sensorPct: (v) => `deteção mín. ${v}%` };
const paramsTxt = (key, params) => Object.entries(params ?? {}).map(([k, v]) => (PARAM_TXT[k] ? PARAM_TXT[k](v) : `${k} ${v}`)).join(', ');

async function add(db, e) {
  await db.run('INSERT INTO fleet_log(at, user_name, kind, plate, card, summary, details, rebuilt) VALUES (?,?,?,?,?,?,?,?)',
    [e.at ?? new Date().toISOString(), e.user ?? '', e.kind, e.plate ?? '', e.card ?? '', e.summary, e.details ? JSON.stringify(e.details) : null, e.rebuilt ? 1 : 0]);
}

/** Estado antes da alteração (para escrever «antes → depois»). */
export async function fleetBefore(db, path, b) {
  await rebuild(db); // antes da primeira alteração ao vivo, para não duplicar o que se reconstrói
  if (path === '/api/frota/alertas/config') return (await alertConfig(db))[String(b?.key ?? '')] ?? null;
  if (path === '/api/frota/km/regras' && b?.id) return db.get('SELECT * FROM fleet_km_rules WHERE id=?', [Number(b.id)]);
  if (path === '/api/frota/km/regras/apagar') return db.get('SELECT * FROM fleet_km_rules WHERE id=?', [Number(b?.id)]);
  if (path === '/api/frota/combustivel/cartao/apagar') return db.get('SELECT l.*, c.alias, w.name AS person FROM fuel_card_links l LEFT JOIN fuel_cards c ON c.label=l.label LEFT JOIN workers w ON w.id=l.worker_id WHERE l.id=?', [Number(b?.id)]);
  if (path === '/api/frota/combustivel/cartao/nome') return db.get('SELECT alias FROM fuel_cards WHERE label=?', [cardKey(b?.label)]);
  if (path === '/api/frota/combustivel/cartao') {
    const label = cardKey(b?.label), c = await db.get('SELECT alias FROM fuel_cards WHERE label=?', [label]);
    const same = await db.get('SELECT type, plate, worker_id FROM fuel_card_links WHERE label=? AND since=?', [label, String(b?.since ?? '')]);
    return { alias: c?.alias ?? null, same };
  }
  if (path === '/api/frota/combustivel/tipos') return new Map((await db.all('SELECT plate, fuel FROM fleet_vehicle_fuel')).map((r) => [r.plate, r.fuel]));
  return null;
}

/** Regista uma alteração já feita com sucesso. Nunca guarda o conteúdo do ficheiro do extrato. */
export async function logFleet(db, u, path, b, r, before) {
  const user = who(u);
  if (path === '/api/frota/alertas/config') {
    const key = String(b?.key), t = ALERT_TYPES[key], now = (await alertConfig(db))[key];
    const ch = [];
    if (before && Boolean(before.on) !== Boolean(now.on)) ch.push(now.on ? 'ligado' : 'desligado');
    const pb = paramsTxt(key, before?.params), pa = paramsTxt(key, now.params);
    if (pb !== pa) ch.push(`${pb} → ${pa}`);
    if (!ch.length) return;
    return add(db, { user, kind: 'alertas', summary: `Alerta «${t?.label ?? key}»: ${ch.join('; ')}` });
  }
  if (path === '/api/frota/km/regras') {
    const txt = (x) => `${x.km} km em ${x.days} dias${x.active ? '' : ' (desligada)'}`;
    const now = { km: Math.round(Number(b.km)), days: Math.round(Number(b.days)), active: b?.active === false || b?.active === 0 ? 0 : 1 };
    if (before && txt(before) === txt(now)) return;
    return add(db, { user, kind: 'km', summary: before ? `Regra de km alterada: ${txt(before)} → ${txt(now)}` : `Regra de km criada: ${txt(now)}` });
  }
  if (path === '/api/frota/km/regras/apagar') {
    if (!before) return;
    return add(db, { user, kind: 'km', summary: `Regra de km apagada: ${before.km} km em ${before.days} dias` });
  }
  if (path === '/api/frota/km/tratar') {
    const n = Array.isArray(b?.rules) ? b.rules.length : 1;
    return add(db, { user, kind: 'km', plate: String(b.plate), summary: `Alerta de km tratado (${n} regra${n === 1 ? '' : 's'}): ${String(b.note).trim().slice(0, 200)}` });
  }
  if (path === '/api/frota/combustivel/importar') {
    return add(db, { user, kind: 'extrato', summary: `Extrato importado${b?.name ? ` «${String(b.name).slice(0, 120)}»` : ''}: ${r.added} transações novas, ${r.repeated} já existiam${r.from ? ` (${dmy(r.from)} a ${dmy(r.to)})` : ''}` });
  }
  if (path === '/api/frota/combustivel/cartao') {
    const label = cardKey(b.label), plate = String(b.plate ?? '').trim().toUpperCase();
    const s = before?.same, wid = b?.worker_id ? Number(b.worker_id) : null;
    if (s && s.type === b.type && s.plate === plate && (s.worker_id ?? null) === wid) return; // gravou a mesma associação: nada mudou
    const person = b?.worker_id ? (await db.get('SELECT name FROM workers WHERE id=?', [Number(b.worker_id)]))?.name : null;
    return add(db, { user, kind: 'cartao', card: label, plate, summary: `Cartão ${card(label, before?.alias)} associado a ${linkTxt({ type: b.type, plate, person })} desde ${dmy(b.since)}` });
  }
  if (path === '/api/frota/combustivel/escritorio/aplicar') {
    await add(db, { user, kind: 'cartao', summary: `Controlo de frota do escritório importado (folha «${r.sheet}»): ${r.office} cartões registados, ${r.linked} associados${r.failed.length ? `, ${r.failed.length} com erro` : ''}` });
    for (const x of r.done) await add(db, { user, kind: 'cartao', card: x.label, plate: x.plate, summary: `Cartão ${card(x.label)} associado a ${linkTxt({ type: x.type, plate: x.plate })} desde ${dmy(x.since)} (controlo do escritório)` });
    return;
  }
  if (path === '/api/frota/combustivel/cartao/apagar') {
    if (!before) return;
    return add(db, { user, kind: 'cartao', card: before.label, plate: before.plate, summary: `Associação apagada: cartão ${card(before.label, before.alias)} → ${linkTxt(before)} desde ${dmy(before.since)}` });
  }
  if (path === '/api/frota/combustivel/cartao/nome') {
    const label = String(b.label), alias = cardAlias(b?.alias);
    if ((before?.alias ?? '') === alias) return;
    const m = /^(\d{6,})-(\d{4})$/.exec(label);
    return add(db, { user, kind: 'cartao', card: label, summary: `Cartão ${m ? `${m[1]} (…${m[2]})` : label}: letra ${before?.alias ? `«${before.alias}» → ` : ''}${alias ? `«${alias}»` : 'apagada'}` });
  }
  if (path === '/api/frota/combustivel/tipos') {
    const items = Array.isArray(b?.items) ? b.items : [b];
    for (const x of items) {
      const plate = String(x?.plate ?? '').trim().toUpperCase(), fuel = String(x?.fuel ?? ''), was = before?.get(plate) ?? '';
      if (was === fuel) continue;
      await add(db, { user, kind: 'combustivel', plate, summary: `Combustível de ${plate}: ${was ? `${FUEL_TXT[was]} → ` : ''}${fuel ? FUEL_TXT[fuel] : 'apagado (volta à sugestão do extrato)'}${items.length > 1 ? ' (confirmação em lote)' : ''}` });
    }
  }
}

/** Uma vez: preenche o início do histórico com o que já estava guardado (data e utilizador conhecidos). */
async function rebuild(db) {
  if (await db.get("SELECT 1 FROM settings WHERE key='fleet_log_rebuilt'")) return;
  // reserva primeiro (duas instâncias ao mesmo tempo não reconstroem duas vezes)
  const claim = await db.run("INSERT OR IGNORE INTO settings(key, value) VALUES ('fleet_log_rebuilt', ?)", [new Date().toISOString()]);
  if (!claim.changes) return;
  const alias = new Map((await db.all('SELECT label, alias FROM fuel_cards')).map((c) => [c.label, c.alias]));
  for (const l of await db.all('SELECT l.*, w.name AS person FROM fuel_card_links l LEFT JOIN workers w ON w.id=l.worker_id ORDER BY l.at'))
    await add(db, { at: l.at, user: l.by_user, kind: 'cartao', card: l.label, plate: l.plate, rebuilt: 1, summary: `Cartão ${card(l.label, alias.get(l.label))} associado a ${linkTxt(l)} desde ${dmy(l.since)}` });
  for (const g of await db.all("SELECT imported_at, imported_by, file, COUNT(*) n, MIN(at) f, MAX(at) t FROM fuel_tx GROUP BY imported_at, imported_by, file ORDER BY imported_at"))
    await add(db, { at: g.imported_at, user: g.imported_by, kind: 'extrato', rebuilt: 1, summary: `Extrato importado${g.file ? ` «${g.file}»` : ''}: ${g.n} transações (${dmy(g.f)} a ${dmy(g.t)})` });
  for (const x of await db.all('SELECT * FROM fleet_vehicle_fuel ORDER BY at'))
    await add(db, { at: x.at, user: x.by_user, kind: 'combustivel', plate: x.plate, rebuilt: 1, summary: `Combustível de ${x.plate}: ${FUEL_TXT[x.fuel]}` });
  for (const x of await db.all('SELECT * FROM fleet_km_rules ORDER BY at'))
    await add(db, { at: x.at, user: x.by_user, kind: 'km', rebuilt: 1, summary: `Regra de km: ${x.km} km em ${x.days} dias${x.active ? '' : ' (desligada)'}` });
  for (const x of await db.all('SELECT plate, note, by_user, at, COUNT(*) n FROM fleet_km_handled GROUP BY plate, at, by_user, note ORDER BY at'))
    await add(db, { at: x.at, user: x.by_user, kind: 'km', plate: x.plate, rebuilt: 1, summary: `Alerta de km tratado (${x.n} regra${x.n === 1 ? '' : 's'}): ${x.note}` });
  const cfg = await alertConfig(db);
  for (const x of await db.all('SELECT key, by_user, at FROM fleet_alert_cfg ORDER BY at')) {
    const c = cfg[x.key]; if (!c) continue;
    await add(db, { at: x.at, user: x.by_user, kind: 'alertas', rebuilt: 1, summary: `Alerta «${c.label}»: ${c.on ? 'ligado' : 'desligado'}${Object.keys(c.params ?? {}).length ? ` (${paramsTxt(x.key, c.params)})` : ''}` });
  }
}

/** Lista para o master: filtros por viatura/cartão (texto), utilizador, tipo e período (yyyy-mm-dd). */
export async function fleetLogList(db, q) {
  await rebuild(db);
  const where = [], args = [];
  const s = String(q.q ?? '').trim().toUpperCase();
  if (s) { where.push("(UPPER(plate) LIKE ? OR UPPER(card) LIKE ? OR UPPER(summary) LIKE ?)"); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  if (q.user) { where.push('user_name=?'); args.push(String(q.user)); }
  if (q.kind && LOG_KINDS[q.kind]) { where.push('kind=?'); args.push(q.kind); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')) { where.push('at>=?'); args.push(q.from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')) { where.push('at<?'); args.push(`${q.to}T99`); }
  const rows = await db.all(`SELECT id, at, user_name, kind, plate, card, summary, rebuilt FROM fleet_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT 500`, args);
  const users = (await db.all("SELECT DISTINCT user_name FROM fleet_log WHERE user_name<>'' ORDER BY user_name")).map((x) => x.user_name);
  return { rows, users, kinds: LOG_KINDS };
}
