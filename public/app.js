// Fonsat · Alojamentos — painel por delegação, casas (cards/lista), mapa, ocupantes (entradas/saídas com motivo), custos e histórico.
import { transferOptions } from './transfer.js';
import { initMaint, viewMaint, viewInspection } from './manutencao.js';
import { h, eur, num, pct, monthLabel, dateLabel, alert, field, table, td, api, session } from '/ui.js';

let D = null;          // dados do servidor (/api/data), já limitados à delegação do utilizador
let user = null;       // utilizador com sessão
let flash = null;
let mounts = [];       // funções a correr depois de desenhar (mapas precisam do elemento já na página)
let maps = [];         // mapas Leaflet abertos (removidos a cada desenho)
const geoFailed = new Map(); // casas cuja morada não foi encontrada nesta sessão (não insistir)

const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => today().slice(0, 7);
const addMonths = (m, k) => { const [y, x] = m.split('-').map(Number); const d = new Date(y, x - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const daysUntil = (d) => Math.round((new Date(`${d}T00:00:00`) - new Date(`${today()}T00:00:00`)) / 86400000);
const CONTRACT_WARN_DAYS = 60;
const DEL_CENTER = { asturias: [43.36, -5.85], catalunha: [41.39, 2.17], porto: [41.15, -8.61] };
const DEL_SHORT = { asturias: 'AST', catalunha: 'CAT', porto: 'POR' };

// preferências (filtros, vista cards/lista, separador), lembradas no navegador
const MEM = 'aloj.prefs';
const mem = (() => { try { return JSON.parse(localStorage.getItem(MEM) || '{}'); } catch { return {}; } })();
const remember = () => { try { localStorage.setItem(MEM, JSON.stringify(mem)); } catch { /* sem armazenamento */ } };
mem.view ??= 'cards'; mem.filter ??= 'ativas'; mem.region ??= ''; mem.q ??= ''; mem.tab ??= 'ocupantes'; mem.wfree ??= false;
// os filtros do mapa não se guardam entre visitas: ao abrir a aplicação o mapa mostra sempre todas as alojamentos ativos
Object.assign(mem, { mapDel: '', mapRegion: '', mapState: 'ativas', mapOcc: '' });

const ENTRY_REASONS = ['Início de obra', 'Novo colaborador', 'Transferência', 'Reforço de equipa', 'Regresso de férias', 'Regresso de baixa'];
const EXIT_REASONS = ['Fim de obra', 'Transferência', 'Fim de contrato', 'Férias', 'Baixa médica', 'Despedimento', 'Saída voluntária'];

// ---------- ícones (SVG simples) ----------
const ICONS = {
  tool: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
  camera: 'M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  check: 'M4 12l5 5L20 6',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  swap: 'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',
  home:'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  building: 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z',
  auto: 'M3 4h18v12H3zM8 20h8M12 16v4',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  pin: 'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  bed: 'M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8M2 16h20M6 10V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  euro: 'M18 7a7 7 0 1 0 0 10M4 10h10M4 14h10',
  plus: 'M12 5v14M5 12h14',
  ext: 'M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  back: 'M19 12H5M12 19l-7-7 7-7',
  x: 'M18 6 6 18M6 6l12 12',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  enter: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  truck: 'M1 6h13v10H1zM14 10h4l3 3v3h-7zM5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  fuel: 'M3 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M2 21h13M3 10h11M14 8h3l3 3v7a1.5 1.5 0 0 1-3 0v-4h-3',
  gauge: 'M12 14l4-4M3.3 17a9 9 0 1 1 17.4 0',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a3 3 0 0 1 3-3h7M18 9v6a3 3 0 0 1-3 3H8',
  pause: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 9v6M14 9v6',
  card: 'M3 5h18v14H3zM3 10h18M7 15h4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  upload: 'M12 15V3M7 8l5-5 5 5M5 21h14',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  calendar: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}

// ---------- dados derivados ----------
/** Master: pode tudo o que o gestor pode e escolhe a visão («Ver como»: gestor, diretor ou administrativo). */
const isMaster = () => user?.role === 'master';
const VIEWS = [['gestor', 'Gestor'], ['diretor', 'Diretor'], ['administrativo', 'Admin']];
/** Perfil com que a página se desenha: o do utilizador, ou a visão escolhida pelo master. */
const role = () => (isMaster() ? (VIEWS.some(([k]) => k === mem.viewAs) ? mem.viewAs : 'gestor') : user?.role);
const isGestor = () => role() === 'gestor';
/** Diretor: Visão do Diretor, todas as delegações, só consulta (só grava as suas definições). */
const isDir = () => role() === 'diretor';
/** Administrativo e diretor: só leitura (o servidor também bloqueia). */
const RO = () => isDir(); // só o diretor é só leitura; o administrativo altera (11/12/2026)
const isAdm = () => role() === 'administrativo';
/** Vê todas as delegações: gestor, diretor, ou administrativo sem delegação. */
const seesAll = () => isGestor() || ((isDir() || isAdm()) && !user.delegation);
/** Altera em todas as delegações: gestor e administrativo sem delegação. */
const isWide = () => isGestor() || (isAdm() && !user.delegation);
/** Histórico (edições, confirmações e separador da ficha): só gestor e master (11/12/2026). */
const noAudit = () => !isGestor();
/** Controlo de alteração: escondido nos perfis só de leitura. */
const W = (node) => (RO() ? null : node);
const ROLE_LABEL = { gestor: 'Gestor', coordenador: 'Coordenador', administrativo: 'Administrativo', diretor: 'Diretor', master: 'Master' };
const roleText = (u) => `${ROLE_LABEL[u.role] ?? u.role}${['gestor', 'diretor', 'master'].includes(u.role) ? '' : u.delegation ? ` · ${delLabel(u.delegation)}` : ' · todas as delegações'}`;
const house = (id) => D.houses.find((x) => x.id === id);
const worker = (id) => D.workers.find((x) => x.id === id);
const workerName = (id) => worker(id)?.name ?? '—';
const delLabel = (k) => (k == null ? 'Pendente' : D.delegations.find(([v]) => v === k)?.[1] ?? k);
const telLink = (p) => (p ? h('a', { href: `tel:${p.replace(/[^\d+]/g, '')}`, onclick: (e) => e.stopPropagation() }, p) : null);
const hasHistory = (id) => D.stays.some((s) => s.house_id === id) || D.adjustments.some((a) => a.house_id === id)
  || [D.assets, D.investments, D.graces].some((l) => (l ?? []).some((r) => r.house_id === id));
/** Alojado no dia d: já entrou e ainda não saiu (no dia da saída já não conta — como o check-out). */
const isCurrent = (s, d = today()) => s.start_date <= d && (!s.end_date || s.end_date > d);
/** Quartos de um alojamento (ordem definida). */
const roomsOf = (houseId) => (D.rooms ?? []).filter((r) => r.house_id === houseId).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'pt', { numeric: true }));
const roomName = (id) => (D.rooms ?? []).find((r) => r.id === id)?.name ?? null;
const roomUsed = (roomId) => D.stays.filter((s) => s.room_id === roomId && isCurrent(s)).length;
const occupantsNow = (houseId) => D.stays.filter((s) => s.house_id === houseId && isCurrent(s));
/** Situação de alojamento: alojado (com estadia hoje) · próprio · pendente de rever (sem delegação nem alojamento) · sem alojamento. */
const housingOf = (w) => (currentStay(w.id) ? 'alojado' : w.own_housing ? 'proprio' : w.delegation == null ? 'rever' : 'sem');
/** Funcionário ativo (os inativos deixaram a empresa: guardam o histórico mas saem das listas). */
const isActiveW = (w) => w.active !== 0;
const activeWorkers = () => D.workers.filter(isActiveW);
const toReview = () => activeWorkers().filter((w) => housingOf(w) === 'rever');
function reviewAlert() {
  const n = toReview().length;
  return n ? h('div', { class: 'alert warn' }, `${n} funcionário${n === 1 ? '' : 's'} por rever: sem delegação e sem alojamento (nem próprio). `,
    h('a', { class: 'btn sm', href: '#/funcionarios', onclick: () => { mem.wfree = 'rever'; mem.wdel = ''; mem.wprof = ''; remember(); } }, 'Rever')) : null;
}
const currentStay = (workerId) => D.stays.find((s) => s.worker_id === workerId && isCurrent(s));
const mapUrl = (x) => x.location_url || (x.lat != null ? `https://www.google.com/maps/search/?api=1&query=${x.lat},${x.lng}` : x.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.address)}` : null);
const initials = (n) => String(n ?? '').split(/\s+/).map((p) => p.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';

/**
 * Custo de um mês: renda (a que estava em vigor nesse mês, menos as carências sem obra) + despesas
 * (o acerto do mês, se existir; senão as despesas fixas).
 */
function monthCost(x, m) {
  const adj = D.adjustments.find((a) => a.house_id === x.id && a.month === m);
  const exp = adj ? adj.value : x.fixed_expenses, rent = rentAt(x, m);
  if (rent == null && exp == null) return null;
  const grace = gracesOf(x.id).filter((g) => !graceLinked(g)).reduce((a, g) => a + graceIn(x, g, m), 0);
  const r = Math.max(0, (rent ?? 0) - grace);
  return { rent: r, rentContract: rent, grace, expenses: exp ?? 0, total: r + (exp ?? 0), adjusted: !!adj, adj };
}
/** Renda em vigor no mês m: tirada do histórico de edições; o mês corrente usa sempre a renda atual. */
function rentAt(x, m) {
  if (m >= thisMonth()) return x.rent;
  const ev = (D.rentHist ?? []).filter((r) => r.house_id === x.id);
  if (!ev.length) return x.rent;
  const end = `${m}-${String(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate()).padStart(2, '0')}`;
  const last = ev.filter((r) => r.at.slice(0, 10) <= end).pop();
  if (last) return last.after;
  return ev[0].create ? ev[0].after : ev[0].before; // antes do primeiro registo: a renda com que foi criado (ou a anterior à 1.ª alteração)
}
// ---------- carências de renda ----------
// Ligada a uma obra (ou «obra ainda não registada»): NÃO baixa o custo mensal; abate ao investimento (investimento líquido).
// Sem obra (desconto negociado): baixa o custo mensal desses meses; não mexe no investimento. Assim nunca conta duas vezes.
const gracesOf = (id) => (D.graces ?? []).filter((g) => g.house_id === id && !g.void);
const graceLinked = (g) => !!g.investment_id || !!g.inv_pending;
/** Renda dispensada por uma carência num mês, proporcional aos dias do mês abrangidos. */
function graceIn(x, g, m) {
  const dim = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate(), mEnd = `${m}-${String(dim).padStart(2, '0')}`;
  const a = g.start_date > `${m}-01` ? g.start_date : `${m}-01`, b = g.end_date < mEnd ? g.end_date : mEnd;
  if (a > b) return 0;
  const days = Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1;
  const rent = rentAt(x, m) ?? 0;
  return (g.type === 'total' ? rent : Math.min(g.amount ?? 0, rent)) * (days / dim);
}
const graceMonths = (g) => { const out = []; for (let m = g.start_date.slice(0, 7); m <= g.end_date.slice(0, 7); m = addMonths(m, 1)) out.push(m); return out; };
/** Total dispensado (todo o período, ou só até `until`). */
function graceTotal(x, g, until = null) {
  const g2 = until && until < g.end_date ? { ...g, end_date: until } : g;
  return g2.end_date < g2.start_date ? 0 : graceMonths(g2).reduce((a, m) => a + graceIn(x, g2, m), 0);
}
const investmentsOf = (id) => (D.investments ?? []).filter((v) => v.house_id === id);
/** Investimento bruto, compensado pelas carências ligadas e líquido (por obra; a compensação não passa o valor da obra). */
function invSummary(x) {
  let gross = 0, comp = 0, excess = 0;
  const gs = gracesOf(x.id);
  for (const v of investmentsOf(x.id).filter((q) => !q.void)) {
    const c = gs.filter((g) => g.investment_id === v.id).reduce((a, g) => a + graceTotal(x, g), 0);
    gross += v.value; comp += Math.min(c, v.value); excess += Math.max(0, c - v.value);
  }
  const free = gs.filter((g) => !graceLinked(g)).reduce((a, g) => a + graceTotal(x, g), 0);
  const pending = gs.filter((g) => g.inv_pending).reduce((a, g) => a + graceTotal(x, g), 0);
  return { gross, comp, net: gross - comp, excess, free, pending };
}
// ---------- património ----------
const assetsOf = (x) => (D.assets ?? []).filter((a) => a.house_id === x.id && a.status === 'ativo');
const assetValue = (x) => assetsOf(x).filter((a) => a.owner === 'fonsat' && a.unit_value != null).reduce((s, a) => s + a.qty * a.unit_value, 0);
const assetUnknown = (x) => assetsOf(x).filter((a) => a.owner === 'fonsat' && a.unit_value == null).length;
/** Situação de hoje: lotação, ocupação, custo do mês e custo por pessoa (custo ÷ quem lá está hoje). */
/** Ocupação desconhecida: a casa nunca teve registos de ocupantes e ninguém confirmou que está vazia. */
const occUnknown = (x) => !x.occ_checked && !D.stays.some((s) => s.house_id === x.id);
function stats(x) {
  const used = occupantsNow(x.id).length, cap = x.capacity ?? null, cost = monthCost(x, thisMonth());
  const known = cap !== null && !occUnknown(x); // só com lotação E ocupação conhecidas se fala em camas livres
  return { cap, used, known, free: known ? cap - used : null, cost: cost?.total ?? null, perPerson: cost && used ? cost.total / used : null };
}
function totals(list) {
  const st = list.map(stats);
  const sum = (f) => st.reduce((a, s) => a + (f(s) ?? 0), 0);
  const used = sum((s) => s.used), cost = sum((s) => s.cost);
  // a ocupação compara-se só com as casas que têm lotação: quem está em casas sem lotação conta à parte
  const usedKnown = sum((s) => (s.known ? s.used : 0)), usedUnknown = used - usedKnown;
  return { n: list.length, cap: sum((s) => (s.known ? s.cap : 0)), used, usedKnown, usedUnknown, nUnknown: st.filter((s) => !s.known).length,
    noCap: sum((s) => (s.cap === null ? s.used : 0)), nNoCap: st.filter((s) => s.cap === null).length,
    free: sum((s) => (s.free === null ? null : Math.max(s.free, 0))), over: sum((s) => (s.free !== null && s.free < 0 ? -s.free : 0)), cost, perPerson: used ? cost / used : null };
}
/** Estado pela ocupação: ok (camas livres) · full (cheia) · over (acima da lotação) · empty (vazia) · off (inativa). */
function statusOf(x) {
  if (!x.active) return 'off';
  const s = stats(x);
  if (!s.known) return 'unknown'; // lotação ou ocupação desconhecida: nem vazia nem com camas livres
  if (!s.used) return 'empty';
  if (s.free > 0) return 'ok';
  return s.free === 0 ? 'full' : 'over';
}
const STATUS = { ok: 'Com camas livres', full: 'Cheio', over: 'Acima da lotação', empty: 'Vazio', unknown: 'Por confirmar', off: 'Inativo' };
function contractInfo(x) {
  if (!x.contract_end) return { text: x.contract_start ? `desde ${dateLabel(x.contract_start)}, sem fim` : '—', level: '' };
  const n = daysUntil(x.contract_end);
  if (n < 0) return { text: `terminou a ${dateLabel(x.contract_end)}`, level: 'bad' };
  return { text: `até ${dateLabel(x.contract_end)} (${n} dias)`, level: n <= CONTRACT_WARN_DAYS ? 'warn' : '' };
}
const depositInfo = (x) => (x.deposit_amount == null ? 'sem caução' : `${eur(x.deposit_amount)} · ${x.deposit_available ? 'disponível' : 'não disponível'}`);
/** Alertas de uma casa ativa. */
function houseAlerts(x) {
  if (!x.active) return [];
  const s = stats(x), c = contractInfo(x), out = [];
  if (s.free !== null && s.free < 0) out.push({ level: 'bad', text: `Acima da lotação: ${s.used} pessoas para ${s.cap} camas`, go: 'ocupantes' });
  if (c.level === 'bad') out.push({ level: 'bad', text: `Contrato ${c.text}`, go: 'editar' });
  else if (c.level === 'warn') out.push({ level: 'warn', text: `Contrato ${c.text}`, go: 'editar' });
  if (statusOf(x) === 'empty') out.push({ level: 'warn', text: 'Alojamento vazio', go: 'ocupantes' });
  if (x.capacity == null) out.push({ level: 'warn', text: 'Lotação por preencher', go: 'editar' });
  const occ = occupantsNow(x.id);
  if (occ.length) {
    const r = x.responsible_id ? worker(x.responsible_id) : null;
    if (!r) out.push({ level: 'warn', text: 'Sem responsável', go: 'ocupantes' });
    else if (!r.phone) out.push({ level: 'warn', text: 'Responsável sem telefone', go: 'ocupantes' });
    const noPhone = occ.filter((st) => !worker(st.worker_id)?.phone).length;
    if (noPhone) out.push({ level: 'warn', text: `${noPhone} ocupante${noPhone === 1 ? '' : 's'} sem telefone`, go: 'ocupantes' });
  }
  const missing = [x.rent == null ? 'renda' : null, !x.address ? 'morada' : null, /FALTA INFORMA/i.test(x.notes ?? '') ? 'ver notas' : null].filter(Boolean);
  if (missing.length) out.push({ level: 'warn', text: `Falta informação: ${missing.join(', ')}`, go: 'editar' });
  if (occUnknown(x)) out.push({ level: 'warn', text: 'Ocupação por registar (sem registos de ocupantes)', go: 'ocupantes' });
  if (x.lat == null) out.push({ level: 'warn', text: 'Sem localização no mapa', go: 'mapa' });
  else if (x.geo_review) out.push({ level: 'warn', text: 'Localização por confirmar', go: 'mapa' });
  return out;
}

async function reload() { D = await api('GET', '/api/data'); }

/** Executa uma alteração, recarrega e redesenha. Erro: mostra em `box` (ex.: dentro do diálogo) e devolve false. */
async function act(fn, okText, box = null) {
  try {
    const res = await fn(); await reload();
    const text = typeof okText === 'function' ? okText(res) : okText;
    flash = text ? { kind: 'ok', text, at: Date.now() } : null;
  } catch (e) {
    if (e.status === 401) { user = null; flash = { kind: 'bad', text: e.message, at: Date.now() }; render(); return false; }
    const msg = alert('bad', e.message);
    if (box) box.replaceChildren(msg);
    else { const main = document.getElementById('main'); main.querySelector(':scope > .alert.bad')?.remove(); main.prepend(msg); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    return false;
  }
  render();
  return true;
}

/** «Desfazer» logo a seguir a aplicar uma lista semanal (fica no topo enquanto o servidor o permitir). */
let undoBar = null;
function undoNode() {
  if (!undoBar || Date.now() > undoBar.until || RO()) { undoBar = null; return null; }
  const u = undoBar;
  return h('div', { class: 'alert ok undo' }, h('span', `${u.text} `, h('span', { class: 'muted small' }, `Pode desfazer até às ${new Date(u.until).toTimeString().slice(0, 5)}.`)),
    h('button', { class: 'btn sm', onclick: () => confirm(`Desfazer a lista de «${u.house}»? As entradas, saídas e transferências desta lista são anuladas e a lista volta a «por decidir».`)
      && act(() => api('POST', `/api/checkins/${u.id}/undo`, {}), () => { undoBar = null; return 'Desfeito: a lista voltou a «por decidir».'; }) }, icon('back'), 'Desfazer'),
    h('button', { class: 'btn sm ghost', 'aria-label': 'Fechar', onclick: () => { undoBar = null; render(); } }, '×'));
}

/** Escolher um funcionário numa lista (nome, profissão e onde está agora). Substitui o <datalist>, que no Chrome só mostrava «está em…». */
function workerPicker({ list, where, value = '', placeholder = 'Procurar funcionário…', label, onpick }) {
  const input = h('input', { type: 'text', value, placeholder, 'aria-label': label, autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false' });
  const menu = h('ul', { class: 'wpick', role: 'listbox', hidden: '' });
  let items = [], sel = -1;
  const show = () => {
    const q = fold(input.value).trim(), toks = q.split(/\s+/).filter(Boolean);
    items = list.filter((w) => toks.every((t) => fold(`${w.name} ${w.profession ?? ''}`).includes(t)))
      .sort((a, b) => (!!where(a) - !!where(b)) || a.name.localeCompare(b.name, 'pt')).slice(0, 40);
    sel = -1;
    menu.replaceChildren(...(items.length ? items.map((w, i) => { const at = where(w);
      return h('li', { role: 'option', onmousedown: (e) => { e.preventDefault(); pick(i); } },
        h('b', w.name), w.profession ? h('span', { class: 'muted small' }, ` · ${w.profession}`) : null,
        at ? h('span', { class: 'tag2 at' }, `está em ${at.h?.name ?? '?'}`) : h('span', { class: 'tag2 free' }, 'sem alojamento')); })
      : [h('li', { class: 'muted small none' }, 'Nenhum funcionário com esse nome.')]));
    menu.hidden = false; input.setAttribute('aria-expanded', 'true');
  };
  const hide = () => { menu.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const pick = (i) => { const w = items[i]; if (!w) return; input.value = w.name; hide(); onpick(w); };
  const mark = () => [...menu.children].forEach((li, i) => li.classList.toggle('on', i === sel));
  input.addEventListener('focus', show);
  input.addEventListener('input', () => { onpick(null); show(); });
  input.addEventListener('blur', () => setTimeout(hide, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (menu.hidden) show(); sel = Math.min(items.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter' && !menu.hidden && sel >= 0) { e.preventDefault(); pick(sel); }
    else if (e.key === 'Escape') hide();
  });
  return { el: h('span', { class: 'wpickbox' }, input, menu), input };
}

/** Última confirmação do responsável (lista semanal respondida): verde esta semana, cinzento nos últimos 30 dias, nada se for mais antiga. */
function confirmedNote(x) {
  const last = (D.checkins ?? []).filter((c) => c.house_id === x.id && c.answered_at).map((c) => c.answered_at).sort().pop();
  if (!last || !x.active) return null;
  const day = last.slice(0, 10), week = day >= weekStart(), recent = Date.now() - Date.parse(last) <= 30 * 864e5;
  if (!week && !recent) return null;
  return h('div', { class: `cnote ${week ? 'wk' : 'mo'}`, title: week ? 'Confirmado esta semana' : 'Confirmado nos últimos 30 dias (não esta semana)' }, `confirmado por responsável · ${dateLabel(day)}`);
}

// ---------- componentes ----------
/** Números a contar até ao valor (cartões de resumo), só na entrada de uma página. Respeita «reduzir movimento». O texto final é sempre o original. */
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function countUp(root) {
  if (!root?.querySelectorAll || reduceMotion()) return;
  const els = [...root.querySelectorAll('.kpi .v, .fvstrip b, .kpis .v')].filter((el) => !el.dataset.counted && el.children.length === 0);
  const items = [];
  for (const el of els) {
    const txt = el.textContent, m = /^([^\d-]*)(-?\d[\d\s\u00a0\u202f.]*(?:,\d+)?)(.*)$/s.exec(txt);
    if (!m) continue;
    const raw = m[2].trim(), dec = raw.includes(',') ? raw.split(',')[1].length : 0;
    const val = Number(raw.replace(/[\s\u00a0\u202f.]/g, '').replace(',', '.'));
    if (!Number.isFinite(val) || Math.abs(val) < 2) continue;
    el.dataset.counted = '1';
    items.push({ el, txt, pre: m[1], post: m[3], val, dec });
  }
  if (!items.length) return;
  const t0 = performance.now(), dur = 650, ease = (k) => 1 - (1 - k) ** 3;
  const fmt = (x, dec) => x.toLocaleString('pt-PT', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    for (const it of items) { if (!it.el.isConnected) continue; it.el.textContent = k < 1 ? `${it.pre}${fmt(it.val * ease(k), it.dec)}${it.post}` : it.txt; }
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
const kpi = (label, value, sub, cls = '', extra = null) => h('div', { class: `kpi ${cls}` }, h('div', { class: 'l' }, label), h('div', { class: 'v' }, value), extra, sub ? h('div', { class: 's' }, sub) : null);
const houseLink = (x) => h('a', { href: `#/casa/${x.id}` }, x.name);
const datalist = (id, opts) => h('datalist', { id }, opts.map((o) => h('option', { value: o })));
const chip = (cls, ...kids) => h('span', { class: `chip ${cls}` }, ...kids);
const statusChip = (x) => { const st = statusOf(x); return chip(`s-${st}`, h('span', { class: `dot s-${st}` }), STATUS[st]); };
function occBar(used, cap) {
  if (!cap) return h('div', { class: 'bar' });
  return h('div', { class: `bar${used > cap ? ' over' : used === cap ? ' full' : ''}`, role: 'img', 'aria-label': `${used} de ${cap} camas ocupadas` }, h('span', { style: `width:${Math.min(100, (used / cap) * 100)}%` }));
}
function alertChip(list) {
  if (!list.length) return null;
  const bad = list.some((a) => a.level === 'bad');
  return chip(bad ? 'bad' : 'warn', icon('alert'), String(list.length));
}
function seg(options, value, onpick, cls = '') {
  return h('div', { class: `seg ${cls}`, role: 'group' }, options.map(([v, label, ic]) => h('button', { type: 'button', 'aria-pressed': String(v === value), title: label, onclick: () => onpick(v) }, ic ? icon(ic) : null, h('span', { class: 'lbl' }, label))));
}
/** Janela modal; fecha-se com Esc, com o X ou depois de guardar. */
function dialog(title, body) {
  const d = h('dialog', { class: 'dlg' },
    h('div', { class: 'dh' }, h('h2', title), h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Fechar', onclick: () => d.close() }, icon('x'))),
    h('div', { class: 'db' }, body));
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}
const msgBox = () => h('div', { class: 'full', 'aria-live': 'polite' });

// ---------- mapa (OpenStreetMap + Leaflet) ----------
function makeMap(el, center, zoom) {
  const m = L.map(el, { scrollWheelZoom: true }).setView(center, zoom);
  // touchpad do portátil: dois dedos a arrastar movem o mapa; a pinça (abrir/fechar) e a roda do rato continuam a dar zoom
  el.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return; // pinça: o navegador manda-a com Ctrl e o Leaflet faz o zoom
    const wheelMouse = e.deltaMode !== 0 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
    if (wheelMouse) return; // roda do rato: zoom como antes
    e.preventDefault(); e.stopImmediatePropagation();
    m.panBy([e.deltaX, e.deltaY], { animate: false });
  }, { capture: true, passive: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  maps.push(m);
  return m;
}
/** Pino de ponto fixo (gota com ponta para baixo): círculo de cor dentro de um anel branco; `inner` troca o miolo (ex.: bomba nos postos). */
const DROP_PATH = 'M15 1.5C7.5 1.5 1.5 7.4 1.5 14.8c0 9.6 11.2 21.4 12.5 22.8a1.4 1.4 0 0 0 2 0c1.3-1.4 12.5-13.2 12.5-22.8C28.5 7.4 22.5 1.5 15 1.5z';
const dropSvg = (inner = '<circle cx="15" cy="14.6" r="8" fill="#fff"/><circle cx="15" cy="14.6" r="5" class="dc"/>') => `<svg class="drop" viewBox="0 0 30 40" aria-hidden="true"><path class="db" d="${DROP_PATH}"/>${inner}</svg>`;
/** Alojamento: só a cor da ocupação (sem sigla da delegação). */
const pinIcon = (x) => { const d = h('div', { class: `pin s-${statusOf(x)}`, title: x.name }); d.innerHTML = dropSvg();
  return L.divIcon({ html: d, className: 'pin-wrap', iconSize: [30, 40], iconAnchor: [15, 39], popupAnchor: [0, -36] }); };
function popupFor(x) {
  const s = stats(x), st = statusOf(x);
  const line = (l, v) => h('div', { class: 'pl' }, h('span', l), h('b', v));
  return h('div', { class: 'pop' }, h('div', { class: 'pt' }, x.name), h('div', { class: 'muted' }, [delLabel(x.delegation), x.region].filter(Boolean).join(' · ')),
    h('div', { class: 'ps' }, h('span', { class: `dot s-${st}` }), STATUS[st]),
    line('Ocupação', `${s.used}${s.cap != null ? ` / ${s.cap}` : ''} camas`), line('Camas livres', s.free ?? '—'),
    line('Custo mensal', eur(s.cost, 0)), line('Custo por pessoa', eur(s.perPerson, 0)),
    h('a', { class: 'btn pri sm', href: `#/casa/${x.id}` }, 'Abrir ficha'));
}
const pinFor = (x) => L.marker([x.lat, x.lng], { icon: pinIcon(x), title: x.name, riseOnHover: true, st: statusOf(x), houseIds: [x.id], dels: [x.delegation] }).bindPopup(popupFor(x));
const bldKey = (x) => `${x.delegation}|${x.building.trim().toUpperCase()}`;
/** Andares do mesmo edifício (mesma delegação) */
const floorsOf = (x) => (x.building ? D.houses.filter((y) => y.building && bldKey(y) === bldKey(x)).sort((a, b) => a.name.localeCompare(b.name, 'pt', { numeric: true })) : [x]);
/** Um pino por edifício: mostra a sigla e quantos andares; o popup lista cada andar. */
function buildingPin(xs) {
  const worst = ST_RANK.find((k) => xs.some((x) => statusOf(x) === k)) ?? 'off';
  const T = totals(xs), x0 = xs[0];
  const pd = h('div', { class: `pin bld s-${worst}`, title: `${x0.building} · ${xs.length} andares` }); pd.innerHTML = dropSvg(); pd.append(h('span', { class: 'fl' }, String(xs.length)));
  const ic = L.divIcon({ html: pd, className: 'pin-wrap', iconSize: [30, 40], iconAnchor: [15, 39], popupAnchor: [0, -36] });
  const line = (l, v) => h('div', { class: 'pl' }, h('span', l), h('b', v));
  const pop = h('div', { class: 'pop' }, h('div', { class: 'pt' }, icon('building'), ' ', x0.building), h('div', { class: 'muted' }, [delLabel(x0.delegation), x0.region, `${xs.length} andares`].filter(Boolean).join(' · ')),
    line('Ocupação', `${T.used}${T.cap ? ` / ${T.cap}` : ''} camas`), line('Custo mensal', eur(T.cost, 0)), line('Custo por pessoa', eur(T.perPerson, 0)),
    h('ul', { class: 'floors' }, xs.map((x) => { const s = stats(x), st = statusOf(x);
      return h('li', h('span', { class: `dot s-${st}`, title: STATUS[st] }), h('a', { href: `#/casa/${x.id}` }, x.name), h('span', { class: 'muted' }, `${s.used}${s.cap != null ? `/${s.cap}` : ''}`)); })));
  return L.marker([x0.lat, x0.lng], { icon: ic, title: x0.building, riseOnHover: true, st: worst, houseIds: xs.map((x) => x.id), dels: [x0.delegation] }).bindPopup(pop, { maxWidth: 320 });
}
/** Pinos para uma lista de casas com coordenadas: andares do mesmo edifício juntam-se num só. */
function pinsFor(list) {
  const out = [], seen = new Map();
  for (const x of list) {
    if (x.lat == null) continue;
    if (!x.building) { out.push(pinFor(x)); continue; }
    const k = bldKey(x); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(x);
  }
  for (const xs of seen.values()) out.push(xs.length > 1 ? buildingPin(xs) : pinFor(xs[0]));
  return out;
}
const ST_COLOR = { ok: '#1f9d55', full: '#e0a100', over: '#d64545', unknown: '#7c6fd6', empty: '#8a96a3', off: '#8a96a3' };
/** Grupo de pinos: casas próximas juntam-se num círculo com o número; ao aproximar separam-se (as do mesmo prédio abrem em leque). */
const ST_RANK = ['over', 'full', 'ok', 'unknown', 'empty', 'off'];
function pinGroup() {
  if (!L.markerClusterGroup) return L.featureGroup(); // plugin não carregou: pinos soltos
  return L.markerClusterGroup({
    maxClusterRadius: 45, showCoverageOnHover: false, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true, spiderfyDistanceMultiplier: 1.4,
    iconCreateFunction: (c) => {
      const kids = c.getAllChildMarkers();
      const n = kids.reduce((a, mk) => a + (mk.options.houseIds?.length ?? 1), 0);
      const dels = [...new Set(kids.flatMap((mk) => mk.options.dels ?? []))].map((d) => DEL_SHORT[d] ?? '?').join('·');
      // anel dividido pelas cores das casas do grupo (verde livres, amarelo cheias, vermelho acima, cinzento vazias/inativas)
      let acc = 0;
      const stops = ST_RANK.map((k) => [k, kids.filter((mk) => mk.options.st === k).length]).filter(([, q]) => q)
        .map(([k, q]) => { const a = (acc / n) * 360, b = ((acc += q) / n) * 360; return `${ST_COLOR[k]} ${a}deg ${b}deg`; });
      const worst = ST_RANK.find((k) => kids.some((mk) => mk.options.st === k)) ?? 'off';
      return L.divIcon({ html: h('div', { class: `cluster s-${worst}`, style: `background:conic-gradient(${stops.join(',')})`, title: `${n} alojamentos (${dels}) — clique para ver a lista` },
          h('span', { class: 'cn' }, h('b', String(n)))),
        className: 'pin-wrap', iconSize: [50, 50], iconAnchor: [25, 25] });
    },
  });
}
/** Procura no mapa (pela morada) as casas ainda sem pino, uma de cada vez. */
async function geocodeMissing(list, onFound, onProgress, alive) {
  if (RO()) { onProgress(0, 0); return; } // pesquisar e gravar o pino é uma alteração: os perfis só de leitura não o fazem
  const todo = list.filter((x) => x.lat == null && x.address && !x.geo_source && !geoFailed.has(x.id));
  let i = 0;
  for (const x of todo) {
    if (!alive()) return;
    onProgress(++i, todo.length);
    try { const g = await api('POST', `/api/houses/${x.id}/geocode`); Object.assign(x, g); onFound(x); }
    catch (e) { geoFailed.set(x.id, e.message); if (e.status === 502) break; }
  }
  if (alive()) onProgress(0, 0);
}

// ---------- formulários ----------
/** Editor de quartos do novo alojamento: cada quarto com as suas camas (uns com mais, outros com menos). */
function roomsEditor(onChange) {
  const list = h('div', { class: 'redit' });
  const total = h('p', { class: 'help' });
  const rows = () => [...list.querySelectorAll('.rrow')].map((r) => ({ name: r.querySelector('[data-k=name]').value.trim(), beds: Number(r.querySelector('[data-k=beds]').value) }));
  const sync = () => {
    const rs = rows().filter((r) => r.name);
    total.textContent = rs.length ? `${rs.length} quarto${rs.length === 1 ? '' : 's'} · ${rs.reduce((a, r) => a + (r.beds || 0), 0)} camas no total (lotação do alojamento)` : 'Sem quartos: escreva a lotação acima, ou acrescente quartos.';
    onChange(rs);
  };
  const add = (name = '', beds = 2) => {
    const row = h('div', { class: 'rrow' },
      h('input', { 'data-k': 'name', value: name, maxlength: 60, placeholder: 'Quarto (ex.: Habitación 1)', 'aria-label': 'Nome do quarto', oninput: sync }),
      h('div', { class: 'stepper' },
        h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Menos uma cama', onclick: () => { const i = row.querySelector('[data-k=beds]'); i.value = Math.max(0, Number(i.value) - 1); sync(); } }, '−'),
        h('input', { 'data-k': 'beds', type: 'number', min: 0, max: 50, value: beds, class: 'num-in', 'aria-label': 'Camas', oninput: sync }),
        h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Mais uma cama', onclick: () => { const i = row.querySelector('[data-k=beds]'); i.value = Math.min(50, Number(i.value) + 1); sync(); } }, '+')),
      h('span', { class: 'muted small' }, 'camas'),
      h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Tirar quarto', title: 'Tirar quarto', onclick: () => { row.remove(); sync(); } }, icon('x')));
    list.append(row); sync();
    if (!name) row.querySelector('[data-k=name]').focus();
  };
  const next = () => `Quarto ${list.querySelectorAll('.rrow').length + 1}`;
  const nMany = h('input', { type: 'number', min: 1, max: 100, value: 4, class: 'num-in', 'aria-label': 'Quantos quartos' });
  const bMany = h('input', { type: 'number', min: 0, max: 50, value: 2, class: 'num-in', 'aria-label': 'Camas por quarto' });
  const el = h('div', { class: 'full rooms-new' },
    h('h3', 'Quartos (opcional)'),
    h('p', { class: 'help' }, 'Acrescente os quartos e as camas de cada um — cada quarto pode ter um número diferente. Depois de criado, os quartos gerem-se no separador «Dados».'),
    list,
    h('div', { class: 'inl wrap' },
      h('button', { type: 'button', class: 'btn sm', onclick: () => add(next(), 2) }, icon('plus'), 'Quarto'),
      h('span', { class: 'muted small' }, 'ou'),
      h('span', { class: 'inl' }, nMany, h('span', { class: 'muted small' }, 'quartos de'), bMany, h('span', { class: 'muted small' }, 'camas'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { const n = Math.min(100, Number(nMany.value) || 0); for (let i = 0; i < n; i++) add(next(), Number(bMany.value) || 0); } }, 'Acrescentar'))),
    total);
  sync();
  return { el, rows: () => rows().filter((r) => r.name) };
}
/** Contrato do novo alojamento: anexa o PDF/fotografia e, com a leitura automática ligada, sugere proprietário, renda, caução, morada e datas.
 * Cada sugestão fica destacada até ser confirmada (✓) ou corrigida; só depois se pode criar o alojamento. O ficheiro é guardado com o alojamento. */
const CONTRACT_MAX = 3 * 1024 * 1024;
const CONTRACT_LABEL = { owner_name: 'Proprietário', rent: 'Aluguer mensal', deposit_amount: 'Caução', address: 'Morada', contract_start: 'Início do contrato', contract_end: 'Fim do contrato' };
const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
/** Ficheiro → { name, mime, data (base64) }. Fotografias são reduzidas (máx. 2000 px, JPEG) para caberem no limite. */
async function prepContract(file) {
  if (file.type === 'application/pdf') {
    if (file.size > CONTRACT_MAX) throw new Error('O PDF tem mais de 3 MB. Comprima-o ou envie fotografias das páginas principais.');
    return { name: file.name, mime: file.type, data: b64(await file.arrayBuffer()) };
  }
  if (!file.type.startsWith('image/')) throw new Error('Escolha um PDF ou uma fotografia do contrato.');
  let img; try { img = await createImageBitmap(file); } catch { throw new Error('Não foi possível abrir esta fotografia. Use JPG ou PNG (no iPhone: Definições → Câmara → Formatos → Mais compatível).'); }
  const k = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  if (blob.size > CONTRACT_MAX) throw new Error('A fotografia é demasiado grande, mesmo reduzida.');
  return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', mime: 'image/jpeg', data: b64(await blob.arrayBuffer()) };
}
function contractImport(getForm) {
  const ai = !!D.features?.contractAI;
  let prepared = null;
  const pending = new Set();
  const status = h('div', { class: 'ctr-status', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, onchange: () => { if (input.files[0]) load(input.files[0]); input.value = ''; } });
  const btn = h('button', { type: 'button', class: 'btn', onclick: () => input.click() }, icon('enter'), ai ? 'Importar contrato (PDF ou foto)' : 'Anexar contrato (PDF ou foto)');
  const clear = () => {
    pending.clear();
    getForm().querySelectorAll('.f.sug, .f.sug-ok').forEach((l) => l.classList.remove('sug', 'sug-ok'));
    getForm().querySelectorAll('.sugnote').forEach((n) => n.remove());
  };
  const confirm = (inp, edited) => {
    if (!pending.delete(inp)) return;
    const l = inp.closest('.f'); l.classList.remove('sug'); l.classList.add('sug-ok');
    l.querySelector('.sugnote')?.replaceChildren(edited ? '✎ Corrigido por si' : '✓ Confirmado');
  };
  const suggest = (k, { value, quote }) => {
    const inp = getForm().querySelector(`[name=${k}]`); if (!inp) return;
    inp.value = typeof value === 'number' ? String(value).replace('.', ',') : value;
    const l = inp.closest('.f'); l.classList.add('sug');
    const ok = h('button', { type: 'button', class: 'btn sm', onclick: () => confirm(inp, false) }, '✓ Confirmar');
    l.append(h('span', { class: 'sugnote' }, h('span', h('b', 'Do contrato'), quote ? ` — «${quote}»` : ''), ok));
    pending.add(inp);
    inp.addEventListener('input', () => confirm(inp, true), { once: true });
  };
  async function load(file) {
    clear(); prepared = null; btn.disabled = true;
    status.replaceChildren(h('span', { class: 'muted' }, ai ? 'A ler o contrato… (pode demorar até um minuto)' : 'A preparar o ficheiro…'));
    try {
      prepared = await prepContract(file);
      if (!ai) { status.replaceChildren(alert('ok', `«${prepared.name}» anexado: fica guardado com o alojamento.`)); return; }
      const r = await api('POST', '/api/contrato/ler', prepared);
      const keys = Object.keys(CONTRACT_LABEL).filter((k) => r.fields?.[k]);
      keys.forEach((k) => suggest(k, r.fields[k]));
      const miss = Object.keys(CONTRACT_LABEL).filter((k) => !r.fields?.[k]).map((k) => CONTRACT_LABEL[k]);
      status.replaceChildren(
        alert(keys.length ? 'ok' : 'warn', keys.length
          ? `«${prepared.name}»: ${keys.length} campo${keys.length === 1 ? '' : 's'} sugerido${keys.length === 1 ? '' : 's'} (a amarelo). Confirme (✓) ou corrija cada um antes de criar.${miss.length ? ` Não encontrado: ${miss.join(', ')}.` : ''}`
          : `Não foi possível tirar dados de «${prepared.name}». Preencha à mão; o ficheiro fica guardado com o alojamento.`),
        r.notes ? h('p', { class: 'help' }, `Nota da leitura: ${r.notes}`) : '');
      getForm().querySelector('.f.sug input')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (e) {
      if (e.status === 401) { user = null; render(); return; }
      status.replaceChildren(alert('bad', prepared ? `${e.message} O ficheiro fica na mesma guardado com o alojamento.` : e.message));
    } finally { btn.disabled = false; }
  }
  const el = h('div', { class: 'full ctr-imp' },
    h('h3', 'Contrato'),
    h('p', { class: 'help' }, ai ? 'Opcional. A aplicação lê o contrato e sugere proprietário, renda, caução, morada e datas. As sugestões ficam a amarelo: confirme ou corrija cada uma. O nome do alojamento é sempre escolhido por si.' : 'Opcional. O contrato fica guardado com o alojamento.'),
    h('div', { class: 'inl wrap' }, btn, input), status);
  return { el, pending: () => [...pending], file: () => prepared };
}
function houseForm(x, delegation, d) {
  const v = (k, def = '') => x?.[k] ?? def;
  const box = msgBox();
  const capIn = h('input', { name: 'capacity', inputmode: 'numeric', value: v('capacity'), readonly: !!(x && roomsOf(x.id).length) });
  const roomsIn = h('input', { name: 'rooms', inputmode: 'numeric', value: v('rooms'), readonly: !!(x && roomsOf(x.id).length) });
  // novo alojamento: com quartos, a lotação e o n.º de quartos são calculados
  const editor = x ? null : roomsEditor((rs) => {
    capIn.readOnly = roomsIn.readOnly = rs.length > 0;
    if (rs.length) { capIn.value = rs.reduce((a, r) => a + (r.beds || 0), 0); roomsIn.value = rs.length; }
  });
  const needCode = false; // o código do gestor deixou de existir
  const ctr = x ? null : contractImport(() => f);
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f));
    for (const k of ['deposit_available', 'deducts', 'active']) b[k] = f.querySelector(`[name=${k}]`).checked ? 1 : 0;
    const left = ctr?.pending() ?? [];
    if (left.length) { box.replaceChildren(alert('bad', `Confirme (✓) ou corrija os campos do contrato destacados a amarelo (${left.length} por confirmar).`)); left[0].focus(); return; }
    let r;
    try { r = await api('PUT', '/api/houses', { ...(x ? { id: x.id } : {}), ...b, ...(editor ? { room_list: editor.rows() } : {}) }); }
    catch (err) { if (err.status === 401) { user = null; render(); return; } box.replaceChildren(alert('bad', err.message)); return; }
    // tenta logo pôr o pino pela morada (se a casa ainda não tiver)
    await reload();
    const hx = house(x?.id ?? r.id); let geo = '';
    if (ctr?.file()) {
      try { await api('POST', `/api/houses/${r.id}/contrato`, ctr.file()); await reload(); geo += ' Contrato guardado.'; }
      catch (err) { geo += ` O contrato não foi guardado (${err.message}); anexe-o na ficha, em «Dados».`; }
    }
    if (hx && hx.lat == null && hx.address) {
      try { Object.assign(hx, await api('POST', `/api/houses/${hx.id}/geocode`)); geoFailed.delete(hx.id); geo = ' Localizada no mapa pela morada.'; }
      catch (err) { geoFailed.set(hx.id, err.message); geo = ` ${err.message}`; }
    }
    flash = { kind: 'ok', text: `${x ? 'Alojamento guardado.' : 'Alojamento criado.'}${geo}`, at: Date.now() };
    d?.close();
    if (!x) location.hash = `#/casa/${r.id}`; else render();
  } },
  ctr ? ctr.el : null,
  h('h3', 'Identificação'),
  field('Nome do piso *', h('input', { name: 'name', value: v('name'), required: true, maxlength: 120 }), 'Único. A importação de Excel reconhece o alojamento por este nome.'),
  field('Código', h('input', { name: 'code', value: v('code'), maxlength: 20, placeholder: 'ex.: AS-001' }), 'Opcional. Único.'),
  isWide() ? field('Delegação *', h('select', { name: 'delegation', required: true }, D.delegations.map(([k, l]) => h('option', { value: k, selected: v('delegation', delegation) === k }, l))))
    : h('input', { type: 'hidden', name: 'delegation', value: v('delegation', user.delegation) }),
  field('Região (cidade)', h('input', { name: 'region', value: v('region'), list: 'regions', maxlength: 120, placeholder: 'ex.: Oviedo' })),
  field('Edifício', h('input', { name: 'building', value: v('building'), list: 'buildings', maxlength: 120, placeholder: 'ex.: C/ Vallés 6' }), 'Opcional. Andares do mesmo prédio: escreva o mesmo edifício — ficam num só pino no mapa.'),
  datalist('buildings', [...new Set(D.houses.map((y) => y.building).filter(Boolean))].sort()),
  h('label', { class: 'f full' }, 'Morada', h('input', { name: 'address', value: v('address'), maxlength: 200, placeholder: 'Rua, número, andar, código postal, localidade' }), h('span', { class: 'help' }, 'O pino no mapa é colocado a partir da morada.')),
  h('label', { class: 'f full' }, 'Localização (link Google Maps)', h('input', { name: 'location_url', type: 'url', value: v('location_url'), maxlength: 500, placeholder: 'https://maps.app.goo.gl/…' }), h('span', { class: 'help' }, 'Opcional. No Google Maps: Partilhar → Copiar link.')),
  h('h3', 'Lotação e custos'),
  field('Lotação máxima (camas)', capIn, x && roomsOf(x.id).length ? 'Calculada pelos quartos (separador Dados).' : x ? null : 'Com quartos (abaixo), é a soma das camas.'),
  field('N.º de quartos', roomsIn),
  editor ? editor.el : null,
  field('Aluguer mensal (€)', h('input', { name: 'rent', inputmode: 'decimal', value: v('rent') })),
  field('Dia de vencimento da renda', h('input', { name: 'rent_due_day', inputmode: 'numeric', value: v('rent_due_day'), placeholder: '1 a 31' })),
  field('Despesas fixas mensais (€)', h('input', { name: 'fixed_expenses', inputmode: 'decimal', value: v('fixed_expenses') }), 'Valor habitual de luz, água, gás…'),
  h('h3', 'Contrato'),
  field('Proprietário', h('input', { name: 'owner_name', value: v('owner_name'), maxlength: 120 })),
  field('Início do contrato', h('input', { name: 'contract_start', type: 'date', value: v('contract_start') })),
  field('Fim do contrato', h('input', { name: 'contract_end', type: 'date', value: v('contract_end') })),
  field('Caução (€)', h('input', { name: 'deposit_amount', inputmode: 'decimal', value: v('deposit_amount') }), 'Em branco = sem caução.'),
  h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'deposit_available', checked: !!v('deposit_available', 0) }), 'Caução disponível (a recuperar)'),
  h('label', { class: 'chk full' }, h('input', { type: 'checkbox', name: 'deducts', checked: !!v('deducts', 0) }), 'Desconta dos funcionários (a empresa paga e desconta aos funcionários)'),
  h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'active', checked: !!v('active', 1) }), 'Alojamento ativo'),
  h('label', { class: 'f full' }, 'Notas', h('input', { name: 'notes', value: v('notes'), maxlength: 500 })),
  needCode ? h('label', { class: 'f full code' }, h('span', icon('lock'), ' Código de autorização do gestor *'), h('input', { name: 'auth_code', type: 'password', autocomplete: 'off', required: true }),
    h('span', { class: 'help' }, 'Para alterar um alojamento já criado (valores, inativar ou apagar) é preciso o código do gestor.')) : null,
  x && hasHistory(x.id) ? h('p', { class: 'help full' }, 'Este alojamento tem histórico (ocupantes ou despesas) e não pode ser apagada. Para deixar de a usar, desmarque «Alojamento ativo».') : null,
  box,
  h('div', { class: 'acts' },
    x && !hasHistory(x.id) ? h('button', { class: 'btn dng', type: 'button', onclick: async () => {
      const code = f.querySelector('[name=auth_code]')?.value ?? '';
      if (needCode && !code) { box.replaceChildren(alert('bad', 'Escreva o código de autorização do gestor para apagar o alojamento.')); return; }
      if (!confirm(`Apagar «${x.name}» definitivamente? Só é possível porque ainda não tem ocupantes nem despesas lançadas.`)) return;
      if (await act(async () => { await api('POST', `/api/houses/${x.id}/delete`, { auth_code: code }); location.hash = `#/d/${x.delegation}`; }, 'Alojamento apagado.', box)) d?.close();
    } }, 'Apagar alojamento') : h('span'),
    h('button', { class: 'btn pri', type: 'submit' }, x ? 'Guardar' : 'Criar alojamento')));
  return f;
}
const openHouseForm = (x, delegation) => { const d = dialog(x ? `Editar «${x.name}»` : 'Novo alojamento', h('div')); d.querySelector('.db').replaceChildren(houseForm(x, delegation, d)); };

const fold = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Dar entrada: escolhe-se um funcionário que JÁ EXISTE e está sem casa (pesquisa por nome, profissão ou telefone). Criar faz-se em «Novo funcionário». */
function openEnter(x) {
  const s = stats(x);
  const free = activeWorkers().filter((w) => !currentStay(w.id))
    .sort((a, b) => (a.delegation !== x.delegation) - (b.delegation !== x.delegation) || a.name.localeCompare(b.name));
  const box = msgBox();
  const d = dialog(`Dar entrada em «${x.name}»`, h('div'));
  let picked = null;
  const results = h('div', { class: 'full tpick wpick', role: 'listbox', 'aria-label': 'Funcionários sem alojamento' });
  const chosen = h('div', { class: 'full' });
  const q = h('input', { type: 'search', placeholder: 'Escreva parte do nome, profissão ou telefone…', 'aria-label': 'Procurar funcionário', autocomplete: 'off', oninput: () => draw() });
  const draw = () => {
    const t = fold(q.value).trim();
    const list = t ? free.filter((w) => fold(`${w.name} ${w.profession} ${w.phone}`).includes(t)) : free;
    results.replaceChildren(
      ...list.slice(0, 40).map((w) => h('label', { class: `topt${picked === w.id ? ' sel' : ''}` },
        h('input', { type: 'radio', name: 'worker_id', value: w.id, checked: picked === w.id, onchange: () => { picked = w.id; draw(); } }),
        h('span', { class: 'avatar sm' }, initials(w.name)),
        h('span', { class: 'tn' }, h('b', w.name), h('span', { class: 'muted small' }, [w.profession, w.phone].filter(Boolean).join(' · ') || '—')),
        h('span', { class: `tag${w.delegation == null ? ' warn-t' : ''}` }, delLabel(w.delegation), w.own_housing ? ' · alojamento próprio' : ''))),
      list.length > 40 ? h('p', { class: 'muted small' }, `+${list.length - 40} — escreva mais letras para afinar.`) : null,
      list.length ? null : h('div', alert('warn', t ? `Nenhum funcionário sem alojamento com «${q.value}».` : 'Não há funcionários sem alojamento.'),
        h('p', { class: 'help' }, 'Se a pessoa ainda não existe, crie-a primeiro: ', h('button', { type: 'button', class: 'btn sm', onclick: () => { d.close(); openWorker(null); } }, icon('plus'), 'Novo funcionário'))));
    const w = worker(picked);
    chosen.replaceChildren(w ? h('p', { class: 'help' }, 'Escolhido: ', h('b', w.name), w.delegation == null ? ' (pendente — passa para esta delegação)' : '') : '');
  };
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (!picked) { box.replaceChildren(alert('bad', 'Escolha um funcionário da lista. Se não existir, crie-o em «Novo funcionário».')); return; }
    if (s.free !== null && s.free <= 0 && !confirm(`«${x.name}» já tem ${s.used} pessoas para ${s.cap} camas. Dar entrada mesmo assim?`)) return;
    const rm = (D.rooms ?? []).find((r) => r.id === Number(b.room_id));
    if (rm && roomUsed(rm.id) >= rm.beds && !confirm(`«${rm.name}» já está completo (${rm.beds} camas). Dar entrada mesmo assim?`)) return;
    const ok = await act(() => api('POST', '/api/stays/enter', { house_id: x.id, worker_id: picked, date: b.date, reason: b.reason, room_id: b.room_id ? Number(b.room_id) : null }), () => `Entrada registada: ${workerName(picked)}${rm ? ` (${rm.name})` : ''}.`, box);
    if (ok) d.close();
  } },
  h('label', { class: 'f full' }, `Procurar funcionário (${free.length} sem alojamento)`, q),
  results, chosen,
  roomsOf(x.id).length ? field('Quarto', h('select', { name: 'room_id' }, h('option', { value: '' }, '— escolher depois —'),
    roomsOf(x.id).map((r) => { const free = r.beds - roomUsed(r.id); return h('option', { value: r.id, selected: false }, `${r.name} · ${free > 0 ? `${free} livre${free === 1 ? '' : 's'}` : 'completo'}`); })), 'Os quartos com camas livres aparecem com «livre».') : null,
  field('Data de entrada', h('input', { name: 'date', type: 'date', value: today(), required: true })),
  field('Motivo', h('input', { name: 'reason', list: 'entry-reasons', required: true, maxlength: 120, placeholder: 'ex.: Início de obra' })),
  s.free !== null && s.free <= 0 ? h('div', { class: 'full' }, alert('warn', `Alojamento cheio (${s.used}/${s.cap}). Pode dar entrada, mas fica acima da lotação.`)) : null,
  box, h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => { d.close(); openWorker(null); } }, icon('plus'), 'Novo funcionário'), h('button', { class: 'btn pri', type: 'submit' }, 'Dar entrada')));
  draw();
  d.querySelector('.db').replaceChildren(f);
  setTimeout(() => q.focus(), 50);
}
/** Mudar de quarto dentro do mesmo alojamento (movimento: não pede código). */
function openMoveRoom(st, x) {
  const box = msgBox();
  const d = dialog(`Quarto de ${workerName(st.worker_id)}`, h('div'));
  const sel = h('select', { name: 'room_id' }, h('option', { value: '' }, '— sem quarto —'),
    roomsOf(x.id).map((r) => { const free = r.beds - roomUsed(r.id) + (st.room_id === r.id ? 1 : 0);
      return h('option', { value: r.id, selected: st.room_id === r.id }, `${r.name} · ${free > 0 ? `${free} livre${free === 1 ? '' : 's'}` : 'completo'}`); }));
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const r = (D.rooms ?? []).find((y) => y.id === Number(sel.value));
    if (r && r.id !== st.room_id && roomUsed(r.id) >= r.beds && !confirm(`«${r.name}» já está completo (${r.beds} camas). Mudar mesmo assim?`)) return;
    if (await act(() => api('POST', `/api/stays/${st.id}/room`, { room_id: sel.value ? Number(sel.value) : null }), `${workerName(st.worker_id)}: ${r ? r.name : 'sem quarto'}.`, box)) d.close();
  } }, field('Quarto', sel), box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, 'Guardar')));
  d.querySelector('.db').replaceChildren(f);
}
/** Saída ou transferência de um ocupante. `mode`: 'saida' | 'transferir'. */
function openLeave(st, mode = 'saida') {
  const x = house(st.house_id), name = workerName(st.worker_id);
  const d = dialog(name, h('div'));
  const body = d.querySelector('.db');
  const draw = (md) => body.replaceChildren(h('div', { class: 'leave' },
    seg([['saida', 'Dar saída', 'logout'], ['transferir', 'Transferir', 'enter']], md, draw, 'full'),
    md === 'saida' ? leaveForm(st, x, d) : transferForm(st, x, d)));
  draw(mode);
}
function leaveForm(st, x, d) {
  const box = msgBox();
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (await act(() => api('POST', '/api/stays/leave', { stay_id: st.id, date: b.date, reason: b.reason }), `Saída registada: ${workerName(st.worker_id)}.`, box)) d.close();
  } },
  h('p', { class: 'help full' }, `Sai de «${x.name}» (desde ${dateLabel(st.start_date)}).`),
  field('Data de saída *', h('input', { name: 'date', type: 'date', value: today(), min: st.start_date, required: true }), 'Neste dia já não conta no alojamento e fica disponível para outro.'),
  field('Motivo *', h('input', { name: 'reason', list: 'exit-reasons', required: true, maxlength: 120, placeholder: 'ex.: Fim de obra' })),
  box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, 'Confirmar saída')));
  return f;
}
function transferForm(st, x, d) {
  const minDate = st.start_date; // pode ser no próprio dia da entrada
  const box = msgBox();
  const state = { date: today() < minDate ? minDate : today(), region: null, to: null, confirmed: false };
  const regionSel = h('select', { 'aria-label': 'Região ou zona', required: true });
  const listBox = h('div', { class: 'full tpick' });
  const warn = h('div', { class: 'full' });
  const regionName = (g) => `${g.region || 'Sem região'}${seesAll() ? ` · ${DEL_SHORT[g.delegation]}` : ''}`;
  const optRow = (r) => {
    const st2 = r.free === null ? 'off' : r.free > 0 ? 'ok' : r.free === 0 ? 'full' : 'over';
    const tag = r.free === null ? `${r.used} pessoa${r.used === 1 ? '' : 's'} · ${r.cap === null ? 'lotação por preencher' : 'ocupação por registar'}`
      : r.free > 0 ? `${r.used}/${r.cap} · ${r.free} livre${r.free === 1 ? '' : 's'}` : `${r.used}/${r.cap} · ${r.free === 0 ? 'cheia' : `${-r.free} acima`}`;
    return h('label', { class: `topt${state.to === r.house.id ? ' sel' : ''}` },
      h('input', { type: 'radio', name: 'to_house_id', value: r.house.id, checked: state.to === r.house.id, onchange: () => { state.to = r.house.id; state.confirmed = false; drawList(); } }),
      h('span', { class: `dot s-${st2}` }),
      h('span', { class: 'tn' }, h('b', r.house.name), r.house.code ? h('span', { class: 'muted small' }, r.house.code) : null),
      h('span', { class: `tag${r.free !== null && r.free <= 0 ? ' bad-t' : ''}` }, tag));
  };
  const drawList = () => {
    const groups = transferOptions(D.houses, D.stays, x, state.date);
    if (!groups.length) { regionSel.replaceChildren(); listBox.replaceChildren(alert('warn', 'Não há outros alojamentos ativos para onde transferir.')); return; }
    if (!groups.some((g) => g.key === state.region)) state.region = groups[0].key; // começa na região da casa atual
    regionSel.replaceChildren(...groups.map((g) => h('option', { value: g.key, selected: g.key === state.region }, `${regionName(g)} — ${g.withFree ? `${g.withFree} com camas livres` : 'sem camas livres'}`)));
    const g = groups.find((y) => y.key === state.region);
    const all = [...g.free, ...g.full, ...g.unknown];
    if (!all.some((r) => r.house.id === state.to)) state.to = null;
    const picked = all.find((r) => r.house.id === state.to);
    listBox.replaceChildren(
      h('div', { class: 'tsec' }, h('div', { class: 'tsh' }, `Com camas livres a ${dateLabel(state.date)}`, chip('', String(g.free.length))),
        g.free.length ? g.free.map(optRow) : h('p', { class: 'muted small' }, 'Nenhum alojamento com camas livres nesta região.')),
      g.full.length ? h('details', { class: 'fold tsec', open: !!picked?.over && g.full.includes(picked) },
        h('summary', h('span', 'Cheios ou acima da lotação ', chip('warn', String(g.full.length)))), g.full.map(optRow)) : null,
      g.unknown.length ? h('details', { class: 'fold tsec', open: !!picked && g.unknown.includes(picked) },
        h('summary', h('span', 'Lotação ou ocupação desconhecida ', chip('', String(g.unknown.length)))), h('p', { class: 'help' }, 'Sem lotação preenchida ou sem registos de ocupantes: não contam como disponíveis.'), g.unknown.map(optRow)) : null);
    // destino cheio: alerta com a ocupação resultante e confirmação explícita
    warn.replaceChildren(picked?.over ? h('div', { class: 'alert warn', role: 'status' },
      h('div', h('b', `«${picked.house.name}» ficará com ${picked.after} pessoas para ${picked.cap} camas`), ` (${picked.after - picked.cap} acima da lotação) a ${dateLabel(state.date)}.`),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: state.confirmed, onchange: (e) => { state.confirmed = e.target.checked; } }), 'Confirmo a transferência acima da lotação')) : '');
  };
  regionSel.addEventListener('change', () => { state.region = regionSel.value; state.to = null; state.confirmed = false; drawList(); });
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const reason = f.querySelector('[name=reason]').value.trim();
    const to = house(state.to);
    if (!to) { box.replaceChildren(alert('bad', 'Escolha o alojamento de destino.')); return; }
    const pick = transferOptions(D.houses, D.stays, x, state.date).flatMap((g) => [...g.free, ...g.full, ...g.unknown]).find((r) => r.house.id === to.id);
    if (pick?.over && !state.confirmed) { box.replaceChildren(alert('bad', 'Confirme a transferência acima da lotação (caixa acima).')); return; }
    try {
      await api('POST', '/api/stays/leave', { stay_id: st.id, date: state.date, reason, to_house_id: to.id, confirm_over: state.confirmed });
    } catch (err) {
      if (err.status === 401) { user = null; render(); return; }
      if (err.data?.needConfirm) { await reload(); state.confirmed = false; drawList(); } // a ocupação mudou entretanto: volta a pedir confirmação
      box.replaceChildren(alert('bad', err.message)); return;
    }
    await reload();
    flash = { kind: 'ok', text: `${workerName(st.worker_id)} transferido de «${x.name}» para «${to.name}» a ${dateLabel(state.date)}.`, at: Date.now() };
    d.close(); render();
  } },
  h('p', { class: 'help full' }, `Sai de «${x.name}» e entra no novo alojamento no mesmo dia (a data indicada).`),
  field('Data de entrada no novo alojamento *', h('input', { type: 'date', value: state.date, min: minDate, required: true, onchange: (e) => { if (e.target.value) { state.date = e.target.value; state.confirmed = false; drawList(); } } }),
    'A disponibilidade é calculada para esta data.'),
  field('Região / zona *', regionSel),
  listBox, warn,
  field('Motivo *', h('input', { name: 'reason', list: 'exit-reasons', required: true, maxlength: 120, value: 'Transferência' })),
  box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, 'Transferir')));
  drawList();
  return f;
}
function openStayEdit(st) {
  const box = msgBox();
  const needCode = false;
  const d = dialog(`Corrigir registo de ${workerName(st.worker_id)}`, h('div'));
  const f = h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(f)); if (await act(() => api('PUT', '/api/stays', { id: st.id, house_id: st.house_id, worker_id: st.worker_id, ...b }), 'Registo corrigido.', box)) d.close(); } },
    field('Entrada', h('input', { name: 'start_date', type: 'date', value: st.start_date, required: true })),
    field('Motivo da entrada', h('input', { name: 'entry_reason', value: st.entry_reason, list: 'entry-reasons', required: true, maxlength: 120 })),
    field('Saída', h('input', { name: 'end_date', type: 'date', value: st.end_date ?? '' })),
    field('Motivo da saída', h('input', { name: 'exit_reason', value: st.exit_reason, list: 'exit-reasons', maxlength: 120 })),
    h('p', { class: 'help full' }, 'Use só para corrigir enganos. Uma saída normal regista-se em «Saída / transferir».'),
    needCode ? h('label', { class: 'f full code' }, h('span', icon('lock'), ' Código de autorização do gestor *'), h('input', { name: 'auth_code', type: 'password', autocomplete: 'off', required: true }),
      h('span', { class: 'help' }, 'Corrigir ou apagar um registo de entrada/saída pede o código do gestor.')) : null,
    box, h('div', { class: 'acts' },
      h('button', { class: 'btn dng', type: 'button', onclick: async () => {
        const code = f.querySelector('[name=auth_code]')?.value ?? '';
        if (needCode && !code) { box.replaceChildren(alert('bad', 'Escreva o código de autorização do gestor para apagar o registo.')); return; }
        if (confirm('Apagar este registo? Use só se foi criado por engano.') && await act(() => api('POST', `/api/stays/${st.id}/delete`, { auth_code: code }), 'Registo apagado.', box)) d.close();
      } }, 'Apagar registo'),
      h('button', { class: 'btn pri', type: 'submit' }, 'Guardar')));
  d.querySelector('.db').replaceChildren(f);
}
/** Inativar um funcionário (deixou a empresa). Se ainda estiver alojado, dá a saída no mesmo passo. */
function openDeactivate(w) {
  const st = currentStay(w.id), x = st && house(st.house_id), box = msgBox();
  const d = dialog(`Inativar «${w.name}»`, h('div'));
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f));
    if (await act(() => api('POST', `/api/workers/${w.id}/active`, { active: 0, ...b }), `«${w.name}» inativado${x ? ` (saída de «${x.name}»)` : ''}.`, box)) d.close();
  } },
    h('p', { class: 'help full' }, x ? [`Está em «${x.name}» desde ${dateLabel(st.start_date)}. `, h('b', 'Vai sair do alojamento e ficar inativo.')] : 'Não está alojado.', ' Fica inativo: sai das listas para dar entrada e das contagens, mas mantém todo o histórico. Pode ser reativado.'),
    x && x.responsible_id === w.id ? h('p', { class: 'help full warn-t' }, `É o responsável de «${x.name}»: deixa de o ser.`) : null,
    x ? field('Data de saída', h('input', { name: 'date', type: 'date', value: today(), min: st.start_date, required: true })) : null,
    x ? field('Motivo', h('input', { name: 'reason', list: 'exit-reasons', maxlength: 120, required: true, placeholder: 'ex.: Fim de contrato' })) : null,
    box, h('div', { class: 'acts' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => d.close() }, 'Cancelar'),
      h('button', { class: 'btn pri', type: 'submit' }, x ? 'Dar saída e inativar' : 'Inativar')));
  d.querySelector('.db').replaceChildren(f);
}
function openWorker(w) {
  const box = msgBox();
  const d = dialog(w ? w.name : 'Novo funcionário', h('div'));
  const f = h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); if (await act(() => api('PUT', '/api/workers', { ...(w ? { id: w.id } : {}), ...Object.fromEntries(new FormData(f)), own_housing: f.querySelector('[name=own_housing]').checked ? 1 : 0 }), w ? 'Funcionário guardado.' : 'Funcionário criado.', box)) d.close(); } },
    field('Nome *', h('input', { name: 'name', value: w?.name ?? '', required: true, maxlength: 120 })),
    field('Empresa / obra', h('input', { name: 'company', value: w?.company ?? '', maxlength: 120 })),
    field('Idioma das mensagens', h('select', { name: 'language' }, [['', '— por definir (espanhol) —'], ['es', 'Espanhol'], ['pt', 'Português']].map(([k, l]) => h('option', { value: k, selected: (w?.language ?? '') === k }, l)))),
    field('Telefone', h('input', { name: 'phone', type: 'tel', value: w?.phone ?? '', maxlength: 40, placeholder: '+351 …' })),
    h('label', { class: 'chk full' }, h('input', { type: 'checkbox', name: 'own_housing', checked: !!w?.own_housing }), 'Alojamento próprio (não precisa de alojamento da empresa)'),
    field('Profissão', h('input', { name: 'profession', value: w?.profession ?? '', maxlength: 60, list: 'professions', placeholder: 'ex.: Encofrador' })),
    datalist('professions', [...new Set(D.workers.map((y) => y.profession).filter(Boolean))].sort()),
    isWide() ? field('Delegação', h('select', { name: 'delegation' }, h('option', { value: '', selected: w ? w.delegation == null : false }, '— Pendente (sem delegação) —'), D.delegations.map(([k, l]) => h('option', { value: k, selected: (w?.delegation ?? '') === k }, l))), 'Pendente: ainda sem alojamento. Ao dar entrada num alojamento, fica com a delegação do alojamento.') : null,
    h('p', { class: 'help full' }, 'Guarde só o necessário (RGPD): nome e, se útil, telefone e obra.'),
    box, h('div', { class: 'acts' },
      h('span', { class: 'inl' },
        w && !D.stays.some((s) => s.worker_id === w.id) ? h('button', { class: 'btn dng', type: 'button', onclick: async () => { if (confirm(`Apagar «${w.name}»? (ainda não tem registos de alojamento)`) && await act(() => api('DELETE', `/api/workers/${w.id}`), 'Funcionário apagado.', box)) d.close(); } }, 'Apagar') : null,
        w && isActiveW(w) ? h('button', { class: 'btn', type: 'button', onclick: () => { d.close(); openDeactivate(w); } }, 'Inativar') : null,
        w && !isActiveW(w) ? h('button', { class: 'btn', type: 'button', onclick: async () => { if (await act(() => api('POST', `/api/workers/${w.id}/active`, { active: 1 }), `«${w.name}» reativado.`, box)) d.close(); } }, 'Reativar') : null),
      h('button', { class: 'btn pri', type: 'submit' }, w ? 'Guardar' : 'Adicionar')));
  d.querySelector('.db').replaceChildren(f);
}

// ---------- login ----------
function viewLogin() {
  const f = h('form', { class: 'panel login', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/auth/login', Object.fromEntries(new FormData(f)));
      session.csrf = r.csrf;
      // só marca a sessão depois de ter os dados (evita desenhar o ecrã a meio, sem dados)
      const me = (await api('GET', '/api/auth/me')).user;
      if (!me.mustChange) await reload();
      user = me; location.hash = '#/'; render();
    } catch (err) { f.querySelector('.msg').replaceChildren(alert('bad', err.message)); }
  } },
  h('div', { class: 'brand' }, h('img', { src: '/logo.jpg', alt: '', width: 36, height: 36 }), h('span', 'Fonsat', h('small', 'Alojamentos'))),
  field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'username', required: true })),
  field('Palavra-passe', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  h('div', { class: 'msg' }),
  h('button', { class: 'btn pri', type: 'submit' }, 'Entrar'));
  return f;
}

// ---------- painel (gestor) ----------
function kpiRow(T, sub, all = null, ppCls = 'main') {
  const inactive = all ? all.filter((x) => !x.active).length : 0;
  return h('div', { class: 'kpis' },
    kpi(h('span', icon('building'), ' Alojamentos'), num(T.n), [inactive ? `${inactive} inativo${inactive === 1 ? '' : 's'}` : 'ativos', T.nUnknown ? `${T.nUnknown} por confirmar` : null].filter(Boolean).join(' · ')),
    kpi(h('span', icon('bed'), 'Ocupação'), h('span', num(T.usedKnown), h('small', ` / ${num(T.cap)} camas`)),
      [T.cap ? `${pct((T.usedKnown / T.cap) * 100)} da lotação` : null, T.nUnknown ? `+${num(T.usedUnknown)} em ${T.nUnknown} por confirmar · ${num(T.used)} alojados` : null].filter(Boolean).join(' · ') || null,
      '', occBar(T.usedKnown, T.cap)),
    kpi('Camas livres', num(T.free), T.over ? `+${T.over} acima da lotação` : 'nos alojamentos com lotação conhecida', T.over ? 'bad' : ''),
    kpi('Custo mensal', eur(T.cost, 0), sub),
    kpi('Custo por pessoa', eur(T.perPerson, 0), 'custo ÷ alojados hoje', ppCls));
}
/** Pedidos de lista desta semana (alojamentos com ocupantes). */
function weeklyPanel(active) {
  const list = active.filter((x) => occupantsNow(x.id).length).map((x) => ({ x, cs: checkinState(x), r: x.responsible_id ? worker(x.responsible_id) : null }));
  if (!list.length) return null;
  const n = (k) => list.filter((i) => i.cs.key === k).length;
  const todo = list.filter((i) => i.cs.key !== 'ok').sort((a, b) => ['responder', 'pedir', 'enviado'].indexOf(a.cs.key) - ['responder', 'pedir', 'enviado'].indexOf(b.cs.key));
  // sempre fechado: o resumo (chips) chega; o pormenor abre ao clicar
  return h('details', { class: 'panel fold weekly' },
    h('summary', h('span', 'Listas semanais (responsáveis) ',
      chip('s-ok', `${n('ok')} aplicadas`), ' ', n('responder') ? h('a', { href: '#/correcoes', onclick: (e) => e.stopPropagation() }, chip('warn', `${n('responder')} por aplicar →`)) : null, ' ', chip('', `${n('enviado')} à espera`), ' ', chip('', `${n('pedir')} por pedir`),
      list.some((i) => !i.r) ? [' ', chip('bad', `${list.filter((i) => !i.r).length} sem responsável`)] : null),
      W(h('button', { class: 'btn pri sm', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openCheckinQueue(null); } }, icon('list'), `Pedir a todos (${list.filter((i) => i.r && i.cs.key === 'pedir').length})`))),
    h('ul', { class: 'alerts' }, todo.map(({ x, cs, r }) => h('li',
      h('span', { class: `dot ${cs.key === 'responder' ? 's-full' : cs.key === 'enviado' ? 's-ok' : 's-unknown'}` }), houseLink(x),
      h('span', { class: 'muted' }, `${delLabel(x.delegation)} · ${r ? `${r.name.split(' ')[0]} · ${cs.text}` : 'sem responsável'}`),
      W(r && cs.key === 'pedir' ? h('button', { class: 'btn sm', onclick: () => openCheckin(x) }, 'Pedir') : null)))));
}
function viewDashboard() {
  const active = D.houses.filter((x) => x.active);
  const T = totals(active);
  const alerts = sortAlerts(active);
  const cards =D.delegations.map(([k, l]) => {
    const list = active.filter((x) => x.delegation === k), t = totals(list);
    return h('a', { class: 'card del', href: `#/d/${k}` },
      h('div', { class: 't' }, h('div', h('div', { class: 'name' }, l), h('div', { class: 'reg' }, `${t.n} alojamento${t.n === 1 ? '' : 's'}`)), alertChip(list.flatMap(houseAlerts))),
      h('div', { class: 'big' }, `${num(t.usedKnown)}/${num(t.cap)}`, h('small', 'camas ocupadas')), occBar(t.usedKnown, t.cap),
      noCapRow(t),
      t.nUnknown > t.nNoCap ? h('div', { class: 'row' }, h('span', `${t.nUnknown - t.nNoCap} com ocupação por confirmar`), h('b', `${num(t.usedUnknown - t.noCap)} pessoa${t.usedUnknown - t.noCap === 1 ? '' : 's'}`)) : null,
      h('div', { class: 'row' }, h('span', 'Livres'), h('b', t.over ? `${num(t.free)} (+${t.over} a mais)` : num(t.free))),
      h('div', { class: 'row' }, h('span', 'Custo mensal'), h('b', eur(t.cost, 0))),
      h('div', { class: 'row key' }, h('span', 'Por pessoa'), h('b', eur(t.perPerson, 0))));
  });
  return h('div',
    h('div', { class: 'head' }, h('div', h('h1', 'Painel'), h('div', { class: 'sub' }, `Todas as delegações · hoje, ${dateLabel(today())}`)),
      h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/mapa', onclick: () => { mem.mapDel = ''; remember(); } }, icon('map'), 'Mapa'),
        // Viaturas: abre o mesmo mapa só com as viaturas da Cartrack (alojamentos desligados)
        isMaster() ? h('a', { class: 'btn', href: '#/mapa', onclick: () => { Object.assign(mem, { mapDel: '', mapOnly: 'v' }); remember(); } }, icon('truck'), 'Viaturas') : null)),
    kpiRow(T, monthLabel(thisMonth()), D.houses),
    reviewAlert(),
    weeklyPanel(active),
    h('div', { class: 'grid' }, cards),
    alertsPanel(alerts, D.delegations));
}
/** Pessoas em alojamentos sem lotação registada (como na Visão do Diretor). */
const noCapRow = (t) => (t.nNoCap ? h('div', { class: 'row key warn-t', title: `${t.nNoCap} alojamento${t.nNoCap === 1 ? '' : 's'} sem lotação registada; quem lá está não entra nas camas ocupadas` },
  h('span', 'Lotação por confirmar'), h('b', { style: 'white-space:nowrap' }, `+${num(t.noCap)} pessoa${t.noCap === 1 ? '' : 's'}`)) : null);
/** Ir de um alerta direto ao sítio onde se corrige: formulário de edição, ocupantes ou mapa da ficha. */
let goAlert = null;
const GO_HINT = { editar: 'editar', ocupantes: 'ver ocupantes', mapa: 'ver localização' };
const alertLi = (a) => h('li', h('span', { class: `dot ${a.level === 'bad' ? 's-over' : 's-full'}` }),
  h('a', { href: `#/casa/${a.x.id}`, onclick: () => { goAlert = { id: a.x.id, go: a.go }; if (a.go === 'editar') mem.tab = 'dados'; else if (a.go === 'ocupantes') mem.tab = 'ocupantes'; remember(); } }, a.text),
  h('span', { class: 'muted small' }, `${GO_HINT[a.go] ?? 'abrir'} ›`));
const ALERT_OPEN = new Set();
/** Bloco que abre e fecha ao clicar e se lembra do estado quando a página se redesenha. */
function foldBox(key, cls, summary, ...body) {
  const d = h('details', { class: cls, open: ALERT_OPEN.has(key) || null }, h('summary', summary), ...body);
  d.addEventListener('toggle', () => { if (d.open) ALERT_OPEN.add(key); else ALERT_OPEN.delete(key); });
  return d;
}
/** Painel de alertas em árvore: delegação › alojamento › alertas. Cada grupo abre ao clicar; cada alerta leva ao sítio onde se corrige. */
function alertsPanel(alerts, dels) {
  const byHouse = (list) => { const m = new Map(); for (const a of list) { if (!m.has(a.x.id)) m.set(a.x.id, []); m.get(a.x.id).push(a); }
    const bad = (g) => g.filter((a) => a.level === 'bad').length;
    return [...m.values()].sort((p, q) => bad(q) - bad(p) || p[0].x.name.localeCompare(q[0].x.name, 'pt', { numeric: true })); };
  const houseNode = (g) => foldBox(`h:${g[0].x.id}`, 'alertgrp house', [h('span', { class: 'car' }, '▸'), h('span', { class: `dot ${g.some((a) => a.level === 'bad') ? 's-over' : 's-full'}` }), h('span', { class: 'nm' }, g[0].x.name), alertChip(g)], h('ul', { class: 'alerts' }, g.map(alertLi)));
  const groups = dels.map(([k, l]) => [k, l, byHouse(alerts.filter((a) => a.x.delegation === k))]).filter(([, , g]) => g.length);
  return foldBox('top', 'panel fold alerttree', h('span', 'Alertas ', alertChip(alerts) ?? chip('s-ok', 'nenhum')),
    !alerts.length ? h('p', { class: 'muted' }, 'Sem alertas.')
      : groups.length === 1 ? groups[0][2].map(houseNode)
        : groups.map(([k, l, g]) => foldBox(`d:${k}`, 'alertgrp del', [h('span', { class: 'car' }, '▸'), h('b', l), h('span', { class: 'muted small' }, `${g.length} alojamento${g.length === 1 ? '' : 's'}`), alertChip(g.flat())], h('div', { class: 'kids' }, g.map(houseNode)))));
}
const sortAlerts = (xs) => xs.flatMap((x) => houseAlerts(x).map((a) => ({ ...a, x }))).sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));

// ---------- delegação: casas em cards ou lista ----------
const FILTERS = [['ativas', 'Ativos'], ['livres', 'Com camas livres'], ['cheias', 'Cheios'], ['excedidas', 'Acima da lotação'], ['vazias', 'Vazios'], ['porconfirmar', 'Por confirmar'], ['inativas', 'Inativos'], ['todas', 'Todos']];
function passFilter(x) {
  const st = statusOf(x);
  return { ativas: x.active, livres: st === 'ok', cheias: st === 'full', excedidas: st === 'over', vazias: st === 'empty', porconfirmar: st === 'unknown', inativas: !x.active, todas: true }[mem.filter] ?? true;
}
/** Texto para pesquisar: sem acentos e em minúsculas («gijon» encontra «Gijón»). */
const plain = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchKey = (x) => plain(`${x.code ?? ''} ${x.name ?? ''} ${x.building ?? ''} ${x.region ?? ''} ${x.address ?? ''}`);
/** Alojamento que a empresa paga mas desconta aos funcionários: tarja na ficha e etiqueta no cartão (o custo conta na mesma). */
const DEDUCT_TXT = 'A empresa paga este alojamento, mas desconta o valor aos funcionários alojados.';
const deductBanner = (x) => (x.deducts ? h('div', { class: 'alert info deduct', role: 'note' }, icon('users'), h('span', h('b', 'Desconta dos funcionários. '), DEDUCT_TXT)) : null);
/** Etiqueta «desconta ⓘ» no cartão: ao tocar abre (ou fecha) um balão com a explicação, sem abrir a ficha. */
function closeDeduct() {
  document.querySelectorAll('.dpop').forEach((p) => p.remove());
  document.querySelectorAll('.tag2.deduct[aria-expanded=true]').forEach((t) => t.setAttribute('aria-expanded', 'false'));
}
function toggleDeduct(e) {
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault(); e.stopPropagation();
  const tag = e.currentTarget, card = tag.closest('.card'), wasOpen = tag.getAttribute('aria-expanded') === 'true';
  closeDeduct();
  if (!card || wasOpen) return;
  const pop = h('div', { class: 'alert info deduct dpop', role: 'note', onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); closeDeduct(); } },
    icon('users'), h('span', h('b', 'Desconta dos funcionários. '), DEDUCT_TXT));
  (card.querySelector(':scope > .t') ?? card.firstChild).after(pop); tag.setAttribute('aria-expanded', 'true');
}
document.addEventListener('click', (e) => { if (!e.target.closest?.('.dpop, .tag2.deduct')) closeDeduct(); });
const deductTag = (x) => (x.deducts ? h('span', { class: 'tag2 deduct', role: 'button', tabindex: '0', 'aria-expanded': 'false', title: 'O que significa?', onclick: toggleDeduct, onkeydown: toggleDeduct }, 'desconta', h('span', { class: 'ib', 'aria-hidden': 'true' }, 'i')) : null);
function houseCard(x) {
  const s = stats(x), st = statusOf(x);
  return h('a', { class: `card s-${st}`, href: `#/casa/${x.id}`, 'data-q': searchKey(x) },
    h('div', { class: 't' }, h('div', h('div', { class: 'name' }, x.name, deductTag(x)), h('div', { class: 'reg' }, [x.code, x.building ? `Ed. ${x.building}` : null, x.region || '—'].filter(Boolean).join(' · '))), alertChip(houseAlerts(x))),
    h('div', { class: 'big' }, `${s.used}${s.cap != null ? `/${s.cap}` : ''}`, h('small', 'camas'), x.active && s.cap == null ? h('small', { class: 'need warn-t', title: 'Lotação por preencher' }, ' lotação ?') : null), occBar(s.used, s.cap),
    h('div', { class: 'row key' }, h('span', STATUS[st]), h('b', s.perPerson != null ? `${eur(s.perPerson, 0)}/pessoa` : eur(s.cost, 0))),
    confirmedNote(x));
}
/** Itens da lista: uma casa, ou um edifício com os seus andares (2+ andares do mesmo edifício na lista). */
function groupByBuilding(list) {
  const out = [], bld = new Map();
  for (const x of list) {
    if (!x.building) { out.push({ house: x }); continue; }
    const k = bldKey(x);
    if (!bld.has(k)) { const it = { building: x.building, floors: [] }; bld.set(k, it); out.push(it); }
    bld.get(k).floors.push(x);
  }
  return out.map((it) => (it.floors?.length === 1 ? { house: it.floors[0] } : it))
    .map((it) => (it.floors ? { ...it, floors: it.floors.sort((a, b) => a.name.localeCompare(b.name, 'pt', { numeric: true })) } : it));
}
const worstOf = (xs) => ST_RANK.find((k) => xs.some((x) => statusOf(x) === k)) ?? 'off';
/** Cartão do edifício: totais somados e cada andar com a sua ocupação e acesso à ficha. */
function buildingCard(it) {
  const xs = it.floors, T = totals(xs.filter((x) => x.active)), st = worstOf(xs);
  return h('div', { class: `card bldcard s-${st}`, 'data-q': xs.map(searchKey).join(' ') },
    h('div', { class: 't' }, h('div', h('div', { class: 'name' }, icon('building'), ' ', it.building), h('div', { class: 'reg' }, [`${xs.length} andares`, xs[0].region].filter(Boolean).join(' · '))), alertChip(xs.flatMap(houseAlerts))),
    h('div', { class: 'big' }, `${T.usedKnown}${T.cap ? `/${T.cap}` : ''}`, h('small', 'camas no edifício')), occBar(T.usedKnown, T.cap),
    T.nUnknown ? h('div', { class: 'row' }, h('span', `${T.nUnknown} andar${T.nUnknown === 1 ? '' : 'es'} por confirmar`), h('b', `${T.usedUnknown} pessoas`)) : null,
    h('ul', { class: 'floors' }, xs.map((x) => { const fs = stats(x), fst = statusOf(x);
      return h('li', h('span', { class: `dot s-${fst}`, title: STATUS[fst] }), h('a', { href: `#/casa/${x.id}` }, x.name), deductTag(x),
        h('span', { class: 'muted small' }, `${fs.used}${fs.cap != null ? `/${fs.cap}` : ''}${fs.free != null && fs.free > 0 ? ` · ${fs.free} livre${fs.free === 1 ? '' : 's'}` : ''}`), confirmedNote(x)); })),
    h('div', { class: 'row key' }, h('span', 'Custo mensal'), h('b', `${eur(T.cost, 0)}${T.perPerson != null ? ` · ${eur(T.perPerson, 0)}/pessoa` : ''}`)));
}
function houseTable(list) {
  return table([{ t: '' }, 'Alojamento', 'Região', { t: 'Ocupação', n: true }, { t: 'Livres', n: true }, { t: 'Custo mensal', n: true }, { t: '€/pessoa', n: true }, ''],
    groupByBuilding(list).flatMap((it) => (it.floors ? [buildingRow(it), ...it.floors.map((x) => houseRow(x, true))] : [houseRow(it.house)])));
}
function buildingRow(it) {
  const T = totals(it.floors.filter((x) => x.active)), st = worstOf(it.floors);
  return h('tr', { class: 'bldrow', 'data-q': it.floors.map(searchKey).join(' ') },
    h('td', h('span', { class: `dot s-${st}`, title: STATUS[st] })), h('td', h('b', icon('building'), ' ', it.building), h('span', { class: 'muted small' }, ` · ${it.floors.length} andares`)),
    td(it.floors[0].region || '—'), td(`${T.usedKnown}${T.cap ? `/${T.cap}` : ''}`, true), td(T.free || '—', true), td(eur(T.cost, 0), true), td(eur(T.perPerson, 0), true), h('td'));
}
function houseRow(x, floor = false) {
  { const s = stats(x), st = statusOf(x);
      return h('tr', { class: `link${x.active ? '' : ' off'}${floor ? ' floor' : ''}`, 'data-q': searchKey(x), onclick: () => { location.hash = `#/casa/${x.id}`; } },
        h('td', h('span', { class: `dot s-${st}`, title: STATUS[st] })), h('td', floor ? h('span', { class: 'muted' }, '↳ ') : null, h('b', x.name)), td(x.region || '—'), td(`${s.used}${s.cap != null ? `/${s.cap}` : ''}`, true),
        h('td', { class: `n${s.free !== null && s.free < 0 ? ' bad-t' : ''}` }, s.free ?? '—'), td(eur(s.cost, 0), true), td(eur(s.perPerson, 0), true), h('td', alertChip(houseAlerts(x))));
  }
}
/** Botão «Ações ▾» com um menu (fecha ao escolher, ao clicar fora ou com Esc). */
function actionsMenu(items) {
  const menu = h('details', { class: 'menu' },
    h('summary', { class: 'btn', 'aria-haspopup': 'menu' }, icon('gear'), 'Ações', h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
    h('div', { class: 'menu-pop', role: 'menu' }, items));
  menu.addEventListener('click', (e) => { if (e.target.closest('.menu-pop a, .menu-pop button')) menu.open = false; });
  return menu;
}
document.addEventListener('click', (e) => { document.querySelectorAll('details.menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('details.menu[open]').forEach((m) => { m.open = false; }); });
function viewDelegation(del) {
  const all = D.houses.filter((x) => x.delegation === del);
  const regions = [...new Set(all.map((x) => x.region).filter(Boolean))].sort();
  if (mem.region && !regions.includes(mem.region)) mem.region = '';
  const list = all.filter((x) => passFilter(x) && (!mem.region || x.region === mem.region));
  const T = totals(all.filter((x) => x.active));
  const inactiveN = all.filter((x) => !x.active).length;
  const content = h('div', mem.view === 'list' ? (list.length ? houseTable(list) : null) : h('div', { class: 'grid' }, groupByBuilding(list).map((it) => (it.floors ? buildingCard(it) : houseCard(it.house)))),
    list.length ? null : h('p', { class: 'muted' }, 'Nenhum alojamento com estes filtros.'));
  const applySearch = () => { const q = plain(mem.q.trim()); content.querySelectorAll('[data-q]').forEach((el) => { el.hidden = !!q && !el.dataset.q.includes(q); }); };
  const search = h('input', { type: 'search', value: mem.q, placeholder: 'Procurar alojamento, região ou morada', 'aria-label': 'Procurar', oninput: (e) => { mem.q = e.target.value; remember(); applySearch(); } });
  mounts.push(applySearch);
  const sel = (key, opts, label) => h('select', { 'aria-label': label, onchange: (e) => { mem[key] = e.target.value; remember(); render(); } }, opts.map(([v, l]) => h('option', { value: v, selected: mem[key] === v }, l)));
  return h('div',
    h('div', { class: 'head' }, h('div', h('h1', delLabel(del)), h('div', { class: 'sub' }, `${T.n} alojamento${T.n === 1 ? '' : 's'} ativo${T.n === 1 ? '' : 's'}${inactiveN ? ` · ${inactiveN} inativo${inactiveN === 1 ? '' : 's'}` : ''}`)),
      h('div', { class: 'acts' },
        h('a', { class: 'btn', href: '#/mapa', onclick: () => { mem.mapDel = del; remember(); } }, icon('map'), 'Mapa'),
        actionsMenu([
          h('a', { href: `/api/excel/exportar?delegacao=${del}`, download: '', role: 'menuitem' }, icon('list'), h('span', h('b', 'Exportar Excel'), h('small', `Alojamentos e funcionários de ${delLabel(del)}`))),
          W(h('button', { type: 'button', role: 'menuitem', onclick: () => openExcelImport(del) }, icon('enter'), h('span', h('b', 'Importar Excel'), h('small', `Só dados de ${delLabel(del)}, com pré-visualização`)))),
          W(h('button', { type: 'button', role: 'menuitem', onclick: () => openCheckinQueue(del) }, icon('users'), h('span', h('b', 'Pedir listas aos responsáveis'), h('small', `WhatsApp em sequência · ${checkinTargets(del).length} por pedir esta semana`)))),
        ]),
        W(h('button', { class: 'btn pri', onclick: () => openHouseForm(null, del) }, icon('plus'), 'Novo alojamento')))),
    kpiRow(T, monthLabel(thisMonth()), all),
    alertsPanel(sortAlerts(all.filter((x) => x.active)), D.delegations.filter(([k]) => k === del)),
    h('div', { class: 'toolbar' },
      h('div', { class: 'grow' }, icon('search'), search),
      regions.length > 1 ? sel('region', [['', 'Todas as regiões'], ...regions.map((r) => [r, r])], 'Região') : null,
      sel('filter', FILTERS, 'Estado'),
      seg([['cards', 'Cards', 'grid'], ['list', 'Lista', 'list']], mem.view, (v) => { mem.view = v; remember(); render(); })),
    content);
}

// ---------- mapa geral ----------
const MAP_OCC = [['', 'Toda a ocupação'], ['ok', 'Com camas livres'], ['full', 'Cheios'], ['over', 'Acima da lotação'], ['empty', 'Vazios'], ['unknown', 'Por confirmar']];
// ---------- viaturas Cartrack no mapa (só master, em afinação desde 14/12/2026) ----------
const FLEET_REFRESH = 10 * 1000; // tempo real: 6 pedidos/min (a Cartrack permite 60/min na conta)
const FLEET_ST = { move: 'Em andamento', on: 'Ligada, parada', off: 'Desligada' };
const fleetState = (v) => (v.ignition && !v.idling && (v.speed ?? 0) > 0 ? 'move' : v.ignition ? 'on' : 'off');
/** «2026-12-14 16:48:03+00» / «…+00:00» → Date (ou null). */
const fleetTime = (at) => { if (!at) return null; const t = new Date(String(at).trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')); return Number.isNaN(+t) ? null : t; };
const fleetWhen = (t) => (t ? `${t.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })} ${t.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}` : '—');
const escHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Símbolo do carro (SVG fixo, sem dados externos). */
const CAR_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M5 11l1.6-4.3A2 2 0 0 1 8.5 5.4h7a2 2 0 0 1 1.9 1.3L19 11a2 2 0 0 1 2 2v4a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-4a2 2 0 0 1 2-2zm2.2 0h9.6l-1.2-3.3a.5.5 0 0 0-.5-.3h-6.2a.5.5 0 0 0-.5.3L7.2 11zM7 15.5A1.5 1.5 0 1 0 7 12.5a1.5 1.5 0 0 0 0 3zm10 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/></svg>';
/** Carrinha de 9 lugares (SVG fixo). */
const VAN_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="currentColor"><path d="M3 7a2 2 0 0 1 2-2h10.2a2 2 0 0 1 1.6.8l3.8 5A2 2 0 0 1 21 12v4a1 1 0 0 1-1 1h-1a2.5 2.5 0 0 1-5 0H9.5a2.5 2.5 0 0 1-5 0H4a1 1 0 0 1-1-1V7zm2 0v3.5h3V7H5zm4.5 0v3.5h3V7h-3zm4.5 0v3.5h4.2L15.6 7H14zM7 18.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6zm9.5 0a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z"/></svg>';
const FLEET_LABEL_ZOOM = 11; // a partir deste zoom (cidade) a matrícula aparece por baixo do carro
const FLEET_GLIDE_MS = 2500;  // o carro desliza até à posição nova em vez de saltar
/** Texto para pesquisar: sem acentos, minúsculas; matrícula também sem hífens. */
const fleetKey = (v) => { const t = [v.plate, String(v.plate ?? '').replace(/[^A-Za-z0-9]/g, ''), v.name, v.model, v.type, v.colour, v.kind === 'van' ? 'carrinha van 9 lugares' : 'ligeiro carro'].join(' ');
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
const fleetMatch = (v, q) => q.split(/\s+/).filter(Boolean).every((w) => fleetKey(v).includes(w));
const fleetIconHtml = (v, st, old) => `<div class="car c-${st}${old ? ' old' : ''}" title="${escHtml(`${v.plate} · ${FLEET_ST[st]}`)}">`
  + (v.bearing != null ? '<span class="dir"></span>' : '')
  + `<span class="cic">${v.kind === 'van' ? VAN_SVG : CAR_SVG}</span><span class="cpl">${escHtml(v.plate || v.name || '?')}</span></div>`;
function fleetPopup(v) {
  const st = fleetState(v), t = fleetTime(v.at), old = t && Date.now() - t > 24 * 3600 * 1000;
  return h('div', { class: 'carpop' },
    h('b', v.plate || '—'), v.name && v.name !== v.plate ? h('div', { class: 'muted small' }, v.name) : null,
    h('div', { class: 'small' }, v.kind === 'van' ? 'Carrinha (9 lugares)' : 'Ligeiro', [v.model, v.colour, v.type].some(Boolean) ? h('span', { class: 'muted' }, ` · ${[v.model, v.colour, v.type].filter(Boolean).join(' · ')}`) : null),
    h('div', h('span', { class: `dot c-${st}` }), ' ', FLEET_ST[st], st === 'move' && v.speed != null ? ` · ${v.speed} km/h` : ''),
    h('div', { class: 'small' }, `Posição de ${fleetWhen(t)}`, old ? h('span', { class: 'warn-t' }, ' (há mais de 24 h)') : null),
    v.addr ? h('div', { class: 'small muted' }, v.addr) : null);
}
/** Camada «Viaturas» no mapa: liga/desliga, atualiza a cada 10 s; os carros deslizam até à posição nova; pesquisa por matrícula, modelo ou cor. */
/**
 * Viaturas da Cartrack no mapa. Os controlos (ligar/desligar, pesquisa, estado) são criados por viewMap e ligados aqui.
 * ui: { chk, q, results, stSel, onInfo(text, bad), onCount(shown, total, fetchedAt) }
 */
function fleetLayer(m, ui, houses) {
  // carros muito juntos agrupam-se num só carro com um número; ao aproximar, separam-se nos carros e carrinhas de cada um
  const layer = L.markerClusterGroup ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 36, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => L.divIcon({ html: `<div class="car carcl"><span class="cic">${CAR_SVG}</span><b class="cn">${c.getChildCount()}</b></div>`,
      className: 'car-wrap', iconSize: [30, 30], iconAnchor: [15, 15] }) }) : L.layerGroup();
  const marks = new Map(); // id → { mk, v, html, anim }
  let timer = null, last = [], lastR = null, first = true;
  const { chk, q, results, stSel } = ui;
  const labels = () => m.getContainer().classList.toggle('car-labels', m.getZoom() >= FLEET_LABEL_ZOOM);
  m.on('zoomend', labels); labels();
  const visible = (mk) => !layer.getVisibleParent || layer.getVisibleParent(mk) === mk;
  /** Desliza o marcador até ao destino (só se estiver à vista; agrupado ou longe, muda logo). */
  const glide = (e, to) => {
    if (e.anim) cancelAnimationFrame(e.anim);
    const from = e.mk.getLatLng();
    if (!visible(e.mk) || from.distanceTo(to) < 1 || from.distanceTo(to) > 20000) { e.mk.setLatLng(to); return; }
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / FLEET_GLIDE_MS), s = k * (2 - k); // abranda no fim
      e.mk.setLatLng([from.lat + (to[0] - from.lat) * s, from.lng + (to[1] - from.lng) * s]);
      e.anim = k < 1 && maps.includes(m) ? requestAnimationFrame(step) : null;
    };
    e.anim = requestAnimationFrame(step);
  };
  /** Seta do sentido da marcha: só roda, sem redesenhar o ícone. */
  const turn = (e) => { const d = e.mk.getElement()?.querySelector('.dir'); if (d && e.v.bearing != null) d.style.transform = `rotate(${Math.round(e.v.bearing)}deg)`; };
  const focus = (v) => {
    const e = marks.get(v.id); if (!e) return;
    const open = () => e.mk.openPopup();
    if (layer.zoomToShowLayer) layer.zoomToShowLayer(e.mk, () => { if (m.getZoom() < 14) m.setView(e.mk.getLatLng(), 14); open(); });
    else { m.setView(e.mk.getLatLng(), Math.max(m.getZoom(), 14)); open(); }
  };
  const showResults = () => {
    const term = q.value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    mem.fleetQ = q.value; remember();
    if (!term) { results.hidden = true; results.replaceChildren(); return; }
    const hits = last.filter((v) => fleetMatch(v, term));
    results.hidden = false;
    results.replaceChildren(...(hits.length ? hits.slice(0, 30).map((v) => { const st = fleetState(v);
      return h('li', { tabindex: 0, class: v.lat == null ? 'nopos' : '', onclick: () => focus(v), onkeydown: (ev) => { if (ev.key === 'Enter') focus(v); } },
        h('span', { class: `dot c-${st}`, title: FLEET_ST[st] }), h('b', v.plate || '—'),
        h('span', { class: 'muted small' }, [v.model, v.colour, v.kind === 'van' ? 'carrinha' : null].filter(Boolean).join(' · ') || v.name || ''),
        h('span', { class: 'small' }, v.lat == null ? 'sem posição' : st === 'move' && v.speed != null ? `${v.speed} km/h` : FLEET_ST[st])); })
      : [h('li', { class: 'muted' }, 'Nenhuma viatura corresponde.')]),
      hits.length > 30 ? h('li', { class: 'muted small' }, `… e mais ${hits.length - 30}. Escreva mais para afinar.`) : null);
  };
  q.addEventListener('input', showResults);
  /** Desenha as viaturas da última resposta, só as do estado escolhido. */
  const draw = () => {
    if (!lastR) return;
    const want = mem.fleetSt || '';
    const seen = new Set();
    for (const v of lastR.vehicles) {
      if (v.lat == null || v.lng == null || v.id == null) continue;
      const st = fleetState(v);
      if (want && st !== want) continue;
      seen.add(v.id);
      const t = fleetTime(v.at), old = t && Date.now() - t > 24 * 3600 * 1000, html = fleetIconHtml(v, st, old);
      let e = marks.get(v.id);
      if (!e) {
        const mk = L.marker([v.lat, v.lng], { icon: L.divIcon({ html, className: 'car-wrap', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14] }), title: v.plate, zIndexOffset: 1000 }).bindPopup(fleetPopup(v));
        e = { mk, v, html, anim: null }; marks.set(v.id, e); layer.addLayer(mk);
        mk.on('add', () => turn(e)); turn(e);
      } else {
        if (e.html !== html) { e.mk.setIcon(L.divIcon({ html, className: 'car-wrap', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14] })); e.html = html; }
        e.mk.setPopupContent(fleetPopup(v)); e.v = v; turn(e);
        glide(e, [v.lat, v.lng]);
      }
    }
    for (const [id, e] of marks) if (!seen.has(id)) { layer.removeLayer(e.mk); marks.delete(id); }
    const withPos = lastR.vehicles.filter((v) => v.lat != null && v.lng != null).length;
    const moving = lastR.vehicles.filter((v) => fleetState(v) === 'move').length;
    const noPos = lastR.vehicles.length - withPos;
    ui.onCount?.(seen.size, lastR.vehicles.length, lastR.fetchedAt);
    ui.onInfo?.(`${moving} em andamento${noPos ? ` · ${noPos} sem posição` : ''}${lastR.stale ? ' · a Cartrack pediu para esperar: posições anteriores' : ''}`);
  };
  const load = async () => {
    if (!chk.checked) return;
    if (first) ui.onInfo?.('A carregar viaturas…');
    try {
      const r = await api('GET', '/api/frota');
      if (!maps.includes(m)) return;
      first = false; last = r.vehicles; lastR = r;
      draw();
      if (q.value.trim()) showResults();
    } catch (e) { ui.onInfo?.(e.message, true); }
  };
  stSel?.addEventListener('change', () => { mem.fleetSt = stSel.value; remember(); draw(); });
  const apply = () => {
    mem.fleetOn = chk.checked; remember();
    if (chk.checked) { layer.addTo(m); load(); timer ??= setInterval(load, FLEET_REFRESH); } else { layer.remove(); clearInterval(timer); timer = null; ui.onCount?.(null); ui.onInfo?.(''); }
    q.disabled = !chk.checked; if (stSel) stSel.disabled = !chk.checked; if (!chk.checked) results.hidden = true;
  };
  chk.addEventListener('change', apply);
  m.on('unload', () => { clearInterval(timer); timer = null; for (const e of marks.values()) if (e.anim) cancelAnimationFrame(e.anim); });
  apply();
}

// ---------- postos Cepsa / Moeve (listas oficiais DGEG + Geoportal de Gasolineras, em public/postos-moeve.json; atualizar com scripts/atualizar-postos.js) ----------
let postosData = null;
const POSTO_SVG = '<circle cx="15" cy="14.6" r="9" fill="#fff"/><svg x="8" y="7.6" width="14" height="14" viewBox="0 0 24 24" class="pump"><path d="M3 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M2 21h13M3 10h11M14 8h3l3 3v7a1.5 1.5 0 0 1-3 0v-4h-3"/></svg>';
function postosLayer(m, chk, onCount) {
  const layer = L.markerClusterGroup ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50, disableClusteringAtZoom: 12,
    iconCreateFunction: (c) => L.divIcon({ html: `<div class="posto pcl">${c.getChildCount()}</div>`, className: 'posto-wrap', iconSize: [28, 28], iconAnchor: [14, 14] }) }) : L.layerGroup();
  let built = false;
  const build = async () => {
    if (built) return;
    try {
      postosData ??= await (await fetch('/postos-moeve.json')).json();
      if (!maps.includes(m)) return;
      const ic = L.divIcon({ html: `<div class="posto">${dropSvg(POSTO_SVG)}</div>`, className: 'posto-wrap', iconSize: [26, 35], iconAnchor: [13, 34], popupAnchor: [0, -31] });
      const mks = postosData.rows.map(([lat, lng, brand, name, addr, city, hours]) => L.marker([lat, lng], { icon: ic, title: name || brand }).bindPopup(() => h('div', { class: 'pop' },
        h('div', { class: 'pt' }, name ? `${brand} · ${name}` : `Posto ${brand}`),
        addr || city ? h('div', { class: 'muted' }, [addr, city].filter(Boolean).join(', ')) : null,
        hours ? h('div', { class: 'pl' }, h('span', 'Horário'), h('b', hours === '24/7' ? '24 horas' : hours)) : null,
        h('a', { class: 'btn sm', href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, target: '_blank', rel: 'noopener' }, 'Como chegar ↗'))));
      layer.addLayers ? layer.addLayers(mks) : mks.forEach((x) => x.addTo(layer));
      built = true; onCount?.(postosData.rows.length);
    } catch { onCount?.(null, 'Não foi possível carregar a lista de postos.'); }
  };
  const apply = () => { mem.postosOn = chk.checked; remember(); if (chk.checked) { build(); layer.addTo(m); } else layer.remove(); };
  chk.addEventListener('change', apply);
  apply();
}

// Mapa operacional: filtros numa linha, cartões Viaturas / Alojamentos / Postos com interruptor, mapa claro por baixo
const IBERIA = [[36.0, -9.5], [43.8, 3.3]]; // Portugal e Espanha inteiros
/** Mar e rios num azul claro: só puxa o azul do que já é azulado (água); terra e estradas ficam iguais. */
function seaFilter() {
  if (document.getElementById('mapsea')) return;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true'); svg.style.position = 'absolute';
  const f = document.createElementNS(NS, 'filter'); f.id = 'mapsea'; f.setAttribute('color-interpolation-filters', 'sRGB');
  const cm = document.createElementNS(NS, 'feColorMatrix'); cm.setAttribute('type', 'matrix');
  cm.setAttribute('values', '1.7 0 -0.7 0 0  -0.15 1 0.15 0 0  -1.3 0 2.3 0 0  0 0 0 1 0');
  f.append(cm); svg.append(f); document.body.append(svg);
}
function viewMap() {
  // ao entrar no mapa: tudo ligado (viaturas, alojamentos e postos); o botão «Viaturas» do Painel abre só as viaturas
  if (lastRoute !== 'mapa') {
    const onlyV = mem.mapOnly === 'v';
    Object.assign(mem, { fleetOn: true, housesOn: !onlyV, postosOn: !onlyV, mapOnly: '', mapOpen: {}, mapFull: false }); remember();
  }
  const del = seesAll() ? mem.mapDel : user.delegation;
  const scope = D.houses.filter((x) => !del || x.delegation === del);
  const regions = [...new Set(scope.map((x) => x.region).filter(Boolean))].sort();
  if (mem.mapRegion && !regions.includes(mem.mapRegion)) mem.mapRegion = '';
  const list = scope.filter((x) => (mem.mapState === 'todas' || (mem.mapState === 'ativas' ? x.active : !x.active))
    && (!mem.mapRegion || x.region === mem.mapRegion) && (!mem.mapOcc || statusOf(x) === mem.mapOcc));
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const houseHit = (x, t) => !t || t.split(/\s+/).every((w) => norm([x.name, x.code, x.address, x.region, x.building].join(' ')).includes(w));
  const sel = (key, opts, label) => h('select', { 'aria-label': label, onchange: (e) => { mem[key] = e.target.value; remember(); render(); } }, opts.map(([v, l]) => h('option', { value: v, selected: mem[key] === v }, l)));
  const fleetOk = isMaster();
  const el = h('div', { class: 'map soft' });
  const panel = h('aside', { class: 'panel mapside', hidden: true, 'aria-live': 'polite' });
  const wrap = h('div', { class: 'mapwrap' }, el, panel);
  const status = h('div', { class: 'small muted', 'aria-live': 'polite' });
  const missing = h('div');
  const showMissing = () => {
    const miss = list.filter((x) => x.lat == null);
    missing.replaceChildren(miss.length ? h('details', { class: 'panel fold' }, h('summary', h('span', 'Alojamentos sem pino no mapa ', chip('warn', String(miss.length)))),
      h('ul', { class: 'alerts' }, miss.map((x) => h('li', houseLink(x), h('span', { class: 'muted' }, geoFailed.get(x.id) ?? (x.address ? 'à espera de pesquisa' : 'sem morada')), h('span', { class: 'muted small' }, '→ abra a ficha e use «Definir localização»'))))) : '');
  };
  // ---- controlos (os mesmos nos três protótipos; muda só a arrumação) ----
  const tog = (checked, label) => { const i = h('input', { type: 'checkbox', role: 'switch', checked, 'aria-label': label }); return [i, h('label', { class: 'mtog' }, i, h('span', { class: 'knob' }))]; };
  const [chkV, togV] = tog(mem.fleetOn !== false, 'Mostrar viaturas');
  const [chkH, togH] = tog(mem.housesOn !== false, 'Mostrar alojamentos');
  const [chkP, togP] = tog(mem.postosOn !== false, 'Mostrar postos Cepsa / Moeve');
  const nV = h('span', { class: 'mcn' }, '…'), nH = h('span', { class: 'mcn' }), nP = h('span', { class: 'mcn' }, '1 702');
  const vInfo = h('div', { class: 'small muted mcinfo', 'aria-live': 'polite' });
  const live = h('span', { class: 'mlive', hidden: true });
  const vq = h('input', { type: 'search', placeholder: 'Matrícula, modelo ou cor…', 'aria-label': 'Pesquisar viatura', value: mem.fleetQ ?? '' });
  const vres = h('ul', { class: 'fleetres', hidden: true });
  const vst = h('select', { 'aria-label': 'Estado da viatura' }, [['', 'Todos os estados'], ...Object.entries(FLEET_ST)].map(([v, l]) => h('option', { value: v, selected: (mem.fleetSt || '') === v }, l)));
  const hq = h('input', { type: 'search', placeholder: 'Nome ou morada…', 'aria-label': 'Pesquisar alojamento', value: mem.mapHq ?? '' });
  const clearAll = () => { Object.assign(mem, { mapDel: seesAll() ? '' : mem.mapDel, mapRegion: '', mapState: 'ativas', mapOcc: '', mapHq: '', fleetQ: '', fleetSt: '' }); remember(); render(); };
  const filtersOn = (seesAll() && mem.mapDel) || mem.mapRegion || mem.mapState !== 'ativas' || mem.mapOcc || mem.mapHq || mem.fleetQ || mem.fleetSt;
  const tabs = seesAll() ? seg([['', 'Todas', null], ...D.delegations.map(([k, l]) => [k, l, null])], mem.mapDel, (v) => { mem.mapDel = v; remember(); render(); }, 'mtabs') : null;
  const regionSel = regions.length > 1 ? sel('mapRegion', [['', 'Todas as regiões'], ...regions.map((r) => [r, r])], 'Região') : null;
  const clearBtn = h('button', { class: 'btn ghost sm mclear', disabled: !filtersOn, onclick: clearAll }, '✕ Limpar filtros');
  // cartões recolhidos por omissão (só a linha com o interruptor); a setinha abre os filtros de cada um
  const card = (cls, ic, title, n, toggle, ...body) => {
    const open = !!mem.mapOpen?.[cls];
    const box = h('div', { class: 'mcb', hidden: !open }, ...body);
    const sec = h('section', { class: `mcard ${cls}${open ? ' open' : ''}` });
    const flip = () => { const o = box.hidden; box.hidden = !o; sec.classList.toggle('open', o); arrow.setAttribute('aria-expanded', String(o)); mem.mapOpen = { ...mem.mapOpen, [cls]: o }; remember(); };
    const arrow = h('button', { type: 'button', class: 'mcx', 'aria-expanded': String(open), 'aria-label': `Filtros de ${title}`, title: 'Mostrar ou esconder os filtros', onclick: flip }, '▾');
    sec.append(h('div', { class: 'mch' }, arrow, h('span', { class: 'mci' }, icon(ic)), h('b', { class: 'mct', onclick: flip }, title), n, toggle), box);
    return sec;
  };
  const cardV = fleetOk ? card('mc-v', 'truck', 'Viaturas', nV, togV, h('div', { class: 'mcf' }, h('div', { class: 'fleetsearch' }, vq, vres), vst), vInfo) : null;
  const cardH = card('mc-h', 'home', 'Alojamentos', nH, togH, h('div', { class: 'mcf' }, hq,
    sel('mapState', [['ativas', 'Ativos'], ['inativas', 'Inativos'], ['todas', 'Ativos e inativos']], 'Estado'), sel('mapOcc', MAP_OCC, 'Ocupação')));
  const cardP = card('mc-p', 'fuel', 'Postos Cepsa / Moeve', nP, togP, h('div', { class: 'small muted' }, 'Portugal e Espanha · listas oficiais (DGEG e Ministerio)'));
  // legenda (por cima do mapa, abre e fecha)
  const legend = h('details', { class: 'mlegend' }, h('summary', 'Legenda'),
    h('div', { class: 'mlg' },
      h('b', 'Alojamentos'), ...['ok', 'full', 'over', 'empty', 'unknown'].map((k) => h('span', h('span', { class: `dot s-${k}` }), STATUS[k])),
      fleetOk ? h('b', 'Viaturas') : null, ...(fleetOk ? Object.entries(FLEET_ST).map(([k, l]) => h('span', h('span', { class: `dot c-${k}` }), l)) : []),
      h('b', 'Postos'), h('span', h('span', { class: 'posto mini' }), 'Cepsa / Moeve')));
  mounts.push(() => {
    if (!window.L) { el.replaceChildren(alert('bad', 'Não foi possível carregar o mapa.')); return; }
    seaFilter();
    const m = makeMap(el, del ? DEL_CENTER[del] : [40, -3.5], del ? 8 : 6);
    if (!del) m.fitBounds(IBERIA);
    m.zoomControl.setPosition('bottomright');
    // ecrã inteiro + legenda, por cima do mapa
    // seta: esconde o topo (título, filtros, cartões) e a lateral da aplicação — o mapa fica com a janela toda; outra vez volta ao normal
    const full = (on) => {
      mem.mapFull = on; remember(); document.body.classList.toggle('mapfull', on);
      fb.textContent = on ? '⇲' : '⇱'; fb.title = on ? 'Mostrar as informações (o mapa encolhe)' : 'Esconder as informações (mapa na janela toda)'; fb.setAttribute('aria-label', fb.title); fb.setAttribute('aria-pressed', String(on));
      setTimeout(() => m.invalidateSize(), 60);
    };
    const fb = h('a', { href: '#', role: 'button', class: 'mfull', onclick: (e) => { e.preventDefault(); full(!mem.mapFull); } });
    const Ctl = L.Control.extend({ onAdd: () => { const d = h('div', { class: 'leaflet-bar mfs' }, fb); L.DomEvent.disableClickPropagation(d); return d; } });
    new Ctl({ position: 'topleft' }).addTo(m);
    full(!!mem.mapFull);
    const Lg = L.Control.extend({ onAdd: () => { L.DomEvent.disableClickPropagation(legend); L.DomEvent.disableScrollPropagation(legend); return legend; } });
    new Lg({ position: 'topright' }).addTo(m);
    const group = pinGroup().addTo(m);
    const closePanel = () => { panel.hidden = true; wrap.classList.remove('open'); m.invalidateSize(); };
    // clique num grupo: o mapa aproxima-se e abre ao lado a lista das casas desse grupo
    group.on('clusterclick', (e) => {
      const houses = e.layer.getAllChildMarkers().flatMap((mk) => (mk.options.houseIds ?? []).map((id) => [mk, house(id)])).filter(([, x]) => x)
        .sort(([, a], [, b]) => ST_RANK.indexOf(statusOf(a)) - ST_RANK.indexOf(statusOf(b)) || a.name.localeCompare(b.name));
      const T = totals(houses.map(([, x]) => x));
      panel.replaceChildren(
        h('div', { class: 'head' }, h('div', h('h2', `${houses.length} alojamentos neste grupo`), h('div', { class: 'small muted' }, `${T.used} pessoas · ${T.cap ? `${T.usedKnown}/${T.cap} camas · ` : ''}${eur(T.cost, 0)}/mês`)),
          h('button', { class: 'btn sm ghost', 'aria-label': 'Fechar lista', onclick: closePanel }, '✕')),
        h('ul', { class: 'clist' }, houses.map(([mk, x]) => { const s = stats(x), st = statusOf(x);
          return h('li', { tabindex: 0, onclick: () => group.zoomToShowLayer(mk, () => mk.openPopup()), onkeydown: (ev) => { if (ev.key === 'Enter') group.zoomToShowLayer(mk, () => mk.openPopup()); } },
            h('span', { class: `dot s-${st}`, title: STATUS[st] }),
            h('div', { class: 'ci' }, h('b', x.name), h('span', { class: 'muted small' }, [x.code, x.region].filter(Boolean).join(' · '))),
            h('div', { class: 'cn2' }, h('b', `${s.used}${s.cap != null ? `/${s.cap}` : ''}`), h('span', { class: 'muted small' }, s.perPerson != null ? `${eur(s.perPerson, 0)}/p.` : eur(s.cost, 0))),
            h('a', { class: 'btn sm', href: `#/casa/${x.id}`, onclick: (ev) => ev.stopPropagation() }, 'Ficha')); })));
      panel.hidden = false; wrap.classList.add('open');
      m.invalidateSize();
    });
    // alojamentos: a pesquisa filtra os pinos sem redesenhar a página
    const drawHouses = (fit) => {
      const t = norm(hq.value.trim());
      const shown = list.filter((x) => houseHit(x, t));
      group.clearLayers();
      const pins = pinsFor(shown);
      group.addLayers ? group.addLayers(pins) : pins.forEach((mk) => mk.addTo(group));
      nH.textContent = `${shown.length} de ${scope.length}`;
      if (fit && group.getLayers().length) m.fitBounds(group.getBounds().pad(0.15), { maxZoom: 14 });
    };
    let hqT = null;
    hq.addEventListener('input', () => { clearTimeout(hqT); hqT = setTimeout(() => { mem.mapHq = hq.value; remember(); clearBtn.disabled = !hq.value && !filtersOn; drawHouses(true); }, 250); });
    const applyH = () => { mem.housesOn = chkH.checked; remember(); if (chkH.checked) group.addTo(m); else group.remove(); hq.disabled = !chkH.checked; };
    chkH.addEventListener('change', applyH);
    drawHouses(!!del || !!mem.mapRegion); applyH(); // com delegação ou região escolhida: aproxima-se dos alojamentos dela; senão fica a Península inteira
    showMissing();
    if (fleetOk) fleetLayer(m, { chk: chkV, q: vq, results: vres, stSel: vst,
      onInfo: (t, bad) => { vInfo.replaceChildren(bad ? h('span', { class: 'warn-t' }, t) : t); },
      onCount: (n, total, at) => {
        if (n == null) { nV.textContent = '—'; live.hidden = true; return; }
        nV.textContent = n === total ? String(n) : `${n} de ${total}`;
        live.hidden = false; live.textContent = `Cartrack ao vivo · ${new Date(at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}`;
      } }, group);
    postosLayer(m, chkP, (n, err) => { nP.textContent = n == null ? '—' : num(n); if (err) nP.title = err; });
    const alive = () => maps.includes(m);
    geocodeMissing(list, (x) => { if (houseHit(x, norm(hq.value.trim()))) group.addLayer(pinFor(x)); },
      (i, n) => { status.textContent = n ? `A localizar alojamentos no mapa pela morada… ${i} de ${n}` : ''; if (!n) showMissing(); }, alive);
  });
  const title = h('div', { class: 'head mhead' },
    h('div', h('div', { class: 'mtitle' }, h('h1', 'Mapa operacional'), live),
      h('div', { class: 'sub' }, `${list.length} de ${scope.length} alojamentos${del ? ` · ${delLabel(del)}` : ''}${!seesAll() ? ' · só a sua delegação' : ''}`)),
    canFleet() && !isDir() ? h('a', { class: 'btn', href: '#/rastreioviaturas', target: '_blank', rel: 'noopener', title: 'Abre noutro separador' }, icon('map'), ' Rastreio de viaturas ↗') : null);
  const filterRow = h('div', { class: 'mfilters' }, tabs, regionSel, clearBtn);
  return h('div', { class: 'mapop' }, title, filterRow, h('div', { class: 'mcards' }, cardV, cardH, cardP), wrap, status, missing);
}

// ---------- ficha da casa ----------
// ---------- Rastreio de viaturas (#/rastreioviaturas): master e gestores ----------
// Separadores: Viaturas (consumo L/100 km), Motoristas (condução e km), Viagens sem motorista (o motorista não passou o identificador) e Paradas (+48 h).
// O servidor guarda tudo por dia: dias anteriores nunca se pedem de novo à Cartrack; o dia de hoje no máximo a cada 15 min.
const canFleet = () => user?.role === 'master' || user?.role === 'gestor';
// período: Hoje, Este mês (do dia 1 até agora), um mês fechado (dia 1 ao último dia) ou um período livre
const FV_PERIODS = [['1', 'Hoje'], ['m', 'Este mês'], ['a', 'Este ano'], ['y', 'Últimos 12 meses'], ['p', 'Período']];
const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Mês i meses atrás → { from: 'AAAA-MM-01', to: último dia, label: 'novembro 2026' }. */
const fvMonth = (back) => { const n = new Date(), d = new Date(n.getFullYear(), n.getMonth() - back, 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0); return { from: isoDay(d), to: isoDay(last), label: `${MONTHS_PT[d.getMonth()]} ${d.getFullYear()}` }; };
/** Há um campo de formulário com o foco dentro de el (não atualizar por baixo de quem está a escrever). */
/** O utilizador está a mexer nesta zona (campo com foco ou editor «Editar/Alterar» aberto): as atualizações automáticas esperam. */
const editing = (el) => { const f = document.activeElement; return (!!f && el.contains(f) && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName)) || !!el.querySelector('tr.fvmore:not([hidden]), .fvrisk:not(.off), details.fvalert[open]'); };
const FV_MINKM = [['0', 'Todos'], ['50', '≥ 50 km'], ['200', '≥ 200 km'], ['500', '≥ 500 km']];
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayStart = (s) => new Date(`${s}T00:00:00`);
/** Período escolhido → { from, to } (datas locais). */
function fvRange() {
  const now = new Date(), today = dayStart(isoDay(now));
  if (mem.fvDays === 'p' && mem.fvFrom && mem.fvTo && mem.fvFrom <= mem.fvTo) return { from: dayStart(mem.fvFrom), to: new Date(+dayStart(mem.fvTo) + 864e5) };
  if (mem.fvDays === '1') return { from: today, to: now };
  if (mem.fvDays === 'a') return { from: new Date(now.getFullYear(), 0, 1), to: now }; // desde 1 de janeiro
  if (mem.fvDays === 'y') return { from: new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1), to: now }; // 12 meses até hoje (dias já copiados não se pedem de novo)
  return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: now }; // «Este mês» (e o antigo «7/30 dias»)
}
const hoursLabel = (hrs) => (hrs == null ? 'mais de 30 dias' : hrs >= 48 ? `${Math.floor(hrs / 24)} dias` : `${hrs} h`);
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
let fvStale = null; // dados guardados no navegador, mostrados enquanto chega a versão nova (contadores da lateral)
let fvCache = null; // { key, at, data } — resposta da última abertura (1 min), para mudar de separador sem voltar ao servidor
/** Cache no navegador (IndexedDB) das últimas respostas do rastreio: a página abre logo com os dados guardados e atualiza em segundo plano.
 *  Os dias fechados já estão na BD do servidor (não se pedem à Cartrack); isto evita esperar pelo servidor a cada abertura. Apagada ao sair (RGPD). */
const fvIdb = (() => {
  let p = null;
  const open = () => (p ??= new Promise((ok, ko) => { const r = indexedDB.open('fonsat-frota', 1); r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }));
  return {
    get: async (k) => { try { const db = await open(); return await new Promise((ok) => { const q = db.transaction('c').objectStore('c').get(k); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => ok(null); }); } catch { return null; } },
    set: async (k, v) => { try { const db = await open(); db.transaction('c', 'readwrite').objectStore('c').put(v, k); } catch { /* sem cache */ } },
    clear: () => { try { p?.then((db) => db.close()).catch(() => {}); p = null; indexedDB.deleteDatabase('fonsat-frota'); } catch { /* sem cache */ } },
  };
})();
const fmt1 = (x) => (x == null ? '—' : num(x, 1));
const speedCls = (mx) => (mx >= 140 ? ' fvbad' : mx >= 120 ? ' fvwarn' : '');

// Página própria com lateral própria (#/rastreioviaturas/<secção>); «← Alojamentos» no topo volta à app.
const FV_SECS = [['painel', 'Painel', 'grid'], ['alertas', 'Alertas', 'alert'], ['viaturas', 'Viaturas', 'truck'], ['motoristas', 'Condutores', 'users'],
  ['combustivel', 'Combustível', 'fuel'], ['quilometragem', 'Quilometragem', 'gauge'], ['paradas', 'Paradas', 'pause'], ['semcartao', 'Viagens sem motorista', 'card'],
  ['rotas', 'Rotas', 'route'], ['configuracoes', 'Configurações', 'gear'], ['historico', 'Histórico', 'clock'], ['fronteiras', 'Fronteiras', 'flag']];
const isFleetRoute = (route) => /^rastreioviaturas(\/|$)/.test(route);
/** Chave de cache do período: em «últimos N dias» o fim é «agora» (muda a cada desenho), por isso conta só o início. */
const fvKey = (from, to) => `${+from}|${mem.fvDays === 'p' ? +to : 'now'}`;
const fvSec = (route) => { const s = route.split('/')[1] || 'painel'; return FV_SECS.some(([k]) => k === s) && (s !== 'historico' || isMaster()) ? s : 'painel'; };
const fvGo = (sec) => { location.hash = `#/rastreioviaturas/${sec}`; };
/** Abre a rota de uma viatura (secção Rotas) — de qualquer secção. */
const fvOpenRoute = (plate, day) => { mem.fvRoute = { plate: typeof plate === 'string' ? plate : plate.plate, day: day ?? null }; remember(); fvGo('rotas'); };
const fvPeriodText = () => {
  if (mem.fvDays === '1') return 'Hoje';
  if (mem.fvDays === 'a') return `Este ano (${new Date().getFullYear()})`;
  if (mem.fvDays === 'y') return 'Últimos 12 meses';
  if (mem.fvDays === 'p' && mem.fvFrom && mem.fvTo) {
    const f = dayStart(mem.fvFrom), last = new Date(f.getFullYear(), f.getMonth() + 1, 0);
    if (mem.fvFrom.endsWith('-01') && mem.fvTo === isoDay(last)) return `${MONTHS_PT[f.getMonth()]} ${f.getFullYear()}`; // mês fechado
    return `${dateLabel(mem.fvFrom)} – ${dateLabel(mem.fvTo)}`;
  }
  return `Este mês (${MONTHS_PT[new Date().getMonth()]})`;
};

/** Lateral da frota (substitui a dos alojamentos enquanto se está no rastreio). */
function fleetSide(el, route, foot) {
  const sec = fvSec(route);
  const link = ([k, label, ic]) => h('a', { href: `#/rastreioviaturas/${k}`, 'data-sec': k, title: label, 'aria-current': sec === k ? 'page' : null }, icon(ic), h('span', { class: 'lbl' }, label));
  el.append(
    h('a', { class: 'brand', href: '#/rastreioviaturas' }, h('img', { src: '/logo.jpg', alt: '', width: 32, height: 32 }), h('span', 'Fonsat', h('small', 'Rastreio de viaturas'))),
    h('nav', { 'aria-label': 'Rastreio de viaturas' },
      h('div', { class: 'sec' }, 'Frota'), ...FV_SECS.slice(0, 2).map(link),
      h('div', { class: 'sec' }, 'Operação'), ...FV_SECS.slice(2, 4).map(link), ...FV_SECS.slice(6, 9).map(link), link(FV_SECS[11]),
      h('div', { class: 'sec' }, 'Custos'), ...FV_SECS.slice(4, 6).map(link),
      h('div', { class: 'sec' }, 'Gestão'), link(FV_SECS[9]), isMaster() ? link(FV_SECS[10]) : null),
    foot);
  fvBadges();
}
// morada curta: sem país nem código postal («Calle X, 4, Langreo (Asturias)»)
const shortAddr = (a) => (a ? String(a).replace(/,\s*(Spain|España|Portugal|France|Andorra)\s*$/i, '').replace(/\b\d{4,5}(-\d{3})?\s*/g, '').replace(/,\s*,/g, ',').replace(/^[,\s]+|[,\s]+$/g, '').trim() || '—' : '—');
const WD_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']; // getDay(): 0 = domingo
const WD_TXT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
/** «Sex–Dom 00:00–03:00», «Todos os dias 22:00–06:00», «Sáb, Dom dia inteiro» (igual a windowText no servidor). */
function winText(w) {
  const d = [...(w.days ?? [])].sort((a, b) => a - b), runs = [];
  for (const x of d) { const r = runs.at(-1); if (r && x === r[1] + 1) r[1] = x; else runs.push([x, x]); }
  const days = d.length === 7 ? 'Todos os dias' : runs.map(([a, b]) => (a === b ? WD_TXT[a] : b === a + 1 ? `${WD_TXT[a]}, ${WD_TXT[b]}` : `${WD_TXT[a]}–${WD_TXT[b]}`)).join(', ');
  return `${days || 'sem dias'} ${w.from === w.to ? 'dia inteiro' : `${w.from}–${w.to === '00:00' ? '24:00' : w.to}`}`;
}
/** Alertas ligados no catálogo (Configurações › Alertas) → contagens por tipo. k = quilometragem, f = combustível (podem faltar). */
function fvAlertCounts(d, k, f) {
  const cfg = d.alertCfg ?? {}, on = (key) => cfg[key]?.on !== false, P = (key) => cfg[key]?.params ?? {};
  const V = d.vehicles, out = [];
  const add = (key, sec, label, list, sub) => { if (on(key)) out.push({ key, sec, label, n: list == null ? null : Array.isArray(list) ? list.length : list, list: Array.isArray(list) ? list : null, sub }); };
  const fx = f && f.totals.tx ? f : null; // período sem transações do extrato: não há nada para conferir
  add('combustivel', 'combustivel', 'Combustível', fx ? fx.rows.filter((r) => r.status === 'alerta').length + (fx.sensors?.length ?? 0) + (fx.officeMismatch?.length ?? 0) : null,
    fx ? (() => { // curto: só o que compõe o número (o resto está na própria página do combustível)
      const a = fx.rows.filter((r) => r.status === 'alerta').length, se = fx.sensors?.length ?? 0, om = fx.officeMismatch?.length ?? 0;
      return [a ? `${a} abastecimento${a > 1 ? 's' : ''}` : null, se ? `${se} centralina${se > 1 ? 's' : ''}` : null, om ? `${om} ≠ escritório` : null].filter(Boolean).join(' · ') || 'tudo confere';
    })() : 'sem extrato importado');
  add('quilometragem', 'quilometragem', 'Quilometragem', k && !k.tripsPending ? k.alerts : null, k?.rules?.some((r) => r.active) ? 'viaturas acima do limite' : 'sem regras ativas');
  add('parada', 'paradas', `Paradas há +${d.stopH} h`, V.filter((v) => v.stoppedH == null || v.stoppedH > d.stopH), 'viaturas sem andar');
  add('sem_sinal', 'paradas', `Sem sinal há +${d.silentLimitH ?? d.stopH} h`, V.filter((v) => v.silentH != null && v.silentH > (d.silentLimitH ?? d.stopH)), 'centralina sem comunicar');
  add('velocidade', 'viaturas', `Pico ≥ ${P('velocidade').kmh ?? 140} km/h`, V.filter((v) => v.max >= (P('velocidade').kmh ?? 140)).sort((a, b) => b.max - a.max), 'viaturas neste período');
  add('acima_limite', 'viaturas', `Acima do limite > ${P('acima_limite').pct ?? 15}%`, V.filter((v) => v.overPct > (P('acima_limite').pct ?? 15) && v.km >= (P('acima_limite').minKm ?? 50)).sort((a, b) => b.overPct - a.overPct), 'do tempo de condução');
  add('sem_cartao', 'semcartao', `Sem motorista > ${P('sem_cartao').n ?? 10} viagens`, V.filter((v) => v.noCard > (P('sem_cartao').n ?? 10)).sort((a, b) => b.noCard - a.noCard), 'viaturas neste período');
  // fora de horas: um alerta por janela (Configurações › Alertas); a mesma viagem pode contar em mais de um
  if (on('fora_horas')) (P('fora_horas').windows ?? []).forEach((w, i) => out.push({ key: 'fora_horas', win: i, sec: 'viaturas', label: `Fora de horas${w.name ? ` · ${w.name}` : ''}`,
    list: V.filter((v) => v.offW?.[i]?.[0] > 0).sort((a, b) => b.offW[i][0] - a.offW[i][0]), get n() { return this.list.length; }, sub: winText(w) }));
  return out;
}
/** Aviso no topo do rastreio: meses do período escolhido sem extrato de combustível (Cepsa/Moeve) importado. */
function fvMissing() {
  const box = document.querySelector('.fvmiss'); if (!box) return;
  const f = fuNow(); if (!f?.stmtMonths) { box.replaceChildren(); box.dataset.sig = ''; return; }
  const { from, to } = fvRange(), last = new Date(+to - 1);
  const months = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= last; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  const have = new Map(f.stmtMonths.map((x) => [x.m, x]));
  const label = (m) => { const [y, mm] = m.split('-').map(Number); return `${MONTHS_PT[mm - 1]} de ${y}`; };
  const miss = months.filter((m) => !have.has(m));
  const sig = `${miss.join(',')}|${f.lastStatement?.month ?? ''}`;
  if (box.dataset.sig === sig && box.firstChild) return; // igual: não fecha o aviso que está aberto
  box.dataset.sig = sig;
  const out = [];
  if (miss.length) {
    const ls = f.lastStatement, lsM = ls?.month;
    const short = miss.length === 1 ? `Falta extrato de ${MONTHS_PT[Number(miss[0].slice(5)) - 1]}` : `Faltam ${miss.length} extratos`;
    const d = h('details', { class: 'menu fvmissd' },
      h('summary', { class: 'fvmissb', title: 'Informação em falta — clique para ver' }, icon('alert'), h('span', short)),
      h('div', { class: 'menu-pop fvmissp', role: 'dialog', 'aria-label': 'Informação em falta' },
        h('b', 'Informação em falta'),
        h('p', miss.length === 1 ? `O extrato de combustível Cepsa/Moeve de ${label(miss[0])} ainda não foi importado. Sem ele não há litros, € nem conferência com a Cartrack deste mês.`
          : `Os extratos de combustível Cepsa/Moeve destes meses não foram importados: ${miss.map(label).join(', ')}. Os dados de combustível do período estão incompletos.`),
        h('div', { class: 'fvmissa' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => { d.open = false; document.querySelector('.fv input[type=file]')?.click(); } }, icon('upload'), ' Importar extrato'),
          lsM && !months.includes(lsM) ? h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { const t = new Date(+new Date(ls.to) - 864e5); mem.fvDays = 'p'; mem.fvFrom = ls.from.slice(0, 10); mem.fvTo = isoDay(t); remember(); render(); } }, `Ver ${label(lsM)}`) : null)));
    out.push(d);
  }
  box.replaceChildren(...out);
}
/** Chave do período escolhido agora. */
const fvKeyNow = () => { const { from, to } = fvRange(); return fvKey(from, to); };
/** Resumo e combustível só se forem do período escolhido agora (um pedido lento de outro período pode acabar depois). */
const fvNow = () => (fvCache?.key === fvKeyNow() ? fvCache.data : fvStale);
const fuNow = () => (fuCache?.key === fvKeyNow() ? fuCache.data : null);
/** Contadores na lateral (com o que já está em memória; atualizam quando cada secção carrega). */
function fvBadges() {
  const d = fvNow(), k = kmCache?.data, f = fuNow();
  const counts = d ? fvAlertCounts(d, k, f) : [];
  const get = (key) => counts.find((c) => c.key === key)?.n ?? null;
  const total = counts.reduce((s, c) => s + (c.n ?? 0), 0);
  const n = { paradas: get('parada'), semcartao: d?.noCard.total ?? null, quilometragem: get('quilometragem'), combustivel: get('combustivel'), alertas: counts.length ? total : null };
  for (const a of document.querySelectorAll('#side a[data-sec]')) {
    a.querySelector('.navbadge')?.remove();
    const x = n[a.dataset.sec];
    if (x) a.append(h('span', { class: 'navbadge', title: a.dataset.sec === 'alertas' ? 'Soma dos alertas ligados em Configurações' : '' }, x > 999 ? '999+' : String(x)));
  }
}

// «Porque importa»: o risco por trás de cada página de alertas (faixa no topo, recolhida por omissão; abre com «Mostrar» e volta a recolher ao mudar de secção ou redesenhar)
const FV_RISK = {
  fronteiras: ['Viagens entre países', ['Viagens ao estrangeiro não autorizadas ou para fins particulares.', 'Portagens, multas e coimas de outro país que chegam meses depois, muitas vezes sem saber quem conduzia.', 'Combustível: diferenças de preço e de IVA entre países (onde se abastece importa).', 'Deslocações de trabalhadores entre países: confirmar com RH a documentação necessária.']],
  alertas: ['Alertas da frota', ['Cruzam a Cartrack, os extratos de combustível e o controlo do escritório: uma diferença entre eles é o primeiro sinal de uso indevido ou de informação errada.', 'Alerta não tratado = prejuízo que continua (combustível, multas, aluguer de viaturas paradas).', 'Tratar semanalmente evita que o problema só se descubra no fecho do mês.']],
  viaturas: ['Consumo fora do normal', ['Consumo (L/100 km) muito acima do habitual pode indicar combustível desviado: abastecido no cartão mas não gasto nesta viatura.', 'Condução agressiva ou excesso de carga: mais gasto, mais desgaste e mais risco de acidente.', 'Avaria (injeção, pneus, filtros) que fica mais cara se não for vista a tempo.']],
  motoristas: ['Velocidade acima do limite', ['Multas e perda de pontos na carta do condutor; coimas que chegam à empresa como proprietária da viatura.', 'Risco de acidente grave, com pessoas feridas e viatura parada.', 'Mais consumo, mais desgaste de travões e pneus.', 'Imagem da empresa: as viaturas circulam identificadas.']],
  semcartao: ['Viagens sem motorista identificado', ['Multas, portagens e coimas sem saber a quem imputar.', 'Acidente sem condutor identificado: problemas com o seguro e com a responsabilidade.', 'Uso fora do horário ou passeios sem autorização (fins de semana, noites, desvios).', 'Viatura conduzida por quem não está autorizado ou não tem carta válida.']],
  combustivel: ['Combustível', ['Cartão usado para abastecer outra viatura (particular ou de terceiros).', 'Litros pagos acima do que entrou no depósito ou do que o depósito leva.', 'Cartão usado em mais de uma viatura sem aviso, ou cartão perdido que continua a ser usado sem ninguém saber.', 'Informação do escritório que não corresponde à realidade (viatura errada no controlo de frota).']],
  quilometragem: ['Quilómetros acima do normal', ['Uso particular da viatura (fins de semana, férias, serviços não autorizados).', 'Excesso de quilómetros nos contratos de aluguer, com custo extra no fim do contrato.', 'Mais desgaste e manutenção antecipada.']],
  paradas: ['Viaturas paradas ou sem sinal', ['Viatura parada a pagar aluguer e seguro sem trabalhar.', 'Centralina desligada ou removida: pode esconder uso fora de controlo.', 'Possível furto, acidente ou avaria que não foi comunicada.']],
};
function fvRisk(sec) {
  const r = FV_RISK[sec]; if (!r) return null;
  let off = true; // não se memoriza: cada vez que a página é desenhada começa recolhida
  const box = h('div', { class: 'fvrisk off', role: 'note' });
  const draw = () => {
    box.className = `fvrisk${off ? ' off' : ''}`;
    const btn = h('button', { type: 'button', class: 'btn sm', 'aria-expanded': String(!off), onclick: () => { off = !off; draw(); } }, off ? 'Mostrar' : 'Recolher');
    box.replaceChildren(h('div', { class: 'fvrisk-hd' }, h('b', `⚠ Porque importa · ${r[0]}`), btn), off ? null : h('ul', r[1].map((x) => h('li', x))));
  };
  draw();
  return box;
}
function viewFleetPage(sec) {
  if (!isFleetRoute(lastRoute ?? '')) mem.fvDays = 'm'; // ao abrir o rastreio: sempre o mês corrente
  if (!['1', 'm', 'a', 'y', 'p'].includes(mem.fvDays)) mem.fvDays = 'm'; mem.fvSort ??= 'l100'; mem.fvDrvSort ??= 'overPct'; mem.fvMinKm ??= '0'; mem.fvQ ??= '';
  if (mem.fvDays === 'p') { mem.fvFrom ??= isoDay(new Date(Date.now() - 6 * 864e5)); mem.fvTo ??= isoDay(new Date()); }
  const { from, to } = fvRange();
  const key = `${+from}|${mem.fvDays === 'p' ? +to : 'now'}`;
  const [, title] = FV_SECS.find(([k]) => k === sec);
  const body = h('div', h('p', { class: 'muted' }, 'A carregar… (só a primeira abertura de cada dia vai buscar tudo à Cartrack e pode demorar até 1 minuto)'));
  const stamp = h('span', { class: 'small muted fvstamp', 'aria-live': 'polite' });
  let refreshing = false;
  const refresh = () => { if (!refreshing) { refreshing = true; fuCache = null; kmCache = null; load(true); } };

  // período global (menu) — vale para todas as secções e fica memorizado
  const setDays = (v) => { mem.fvDays = v; remember(); render(); };
  const periodMenu = h('details', { class: 'menu' },
    h('summary', { class: 'btn sm', 'aria-haspopup': 'menu' }, icon('calendar'), ' ', fvPeriodText(), h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
    h('div', { class: 'menu-pop left', role: 'menu' },
      ...FV_PERIODS.filter(([k]) => k !== 'p').map(([k, l]) => h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(mem.fvDays === k), onclick: () => setDays(k) }, h('span', h('b', l)), mem.fvDays === k ? '✓' : '')),
      h('div', { class: 'menu-months' }, ...Array.from({ length: 12 }, (_, i) => fvMonth(i + 1)).map((m) => {
        const on = mem.fvDays === 'p' && mem.fvFrom === m.from && mem.fvTo === m.to;
        return h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(on), onclick: () => { mem.fvDays = 'p'; mem.fvFrom = m.from; mem.fvTo = m.to; remember(); render(); } }, h('span', m.label), on ? '✓' : '');
      })),
      h('div', { class: 'menu-dates' }, h('b', { class: 'small' }, 'Período'),
        h('input', { type: 'date', value: isoDay(from), max: isoDay(new Date()), 'aria-label': 'De', onchange: (e) => { mem.fvFrom = e.target.value; mem.fvTo = isoDay(new Date(+to - 1)); mem.fvDays = 'p'; remember(); render(); } }),
        h('input', { type: 'date', value: isoDay(new Date(+to - 1)), max: isoDay(new Date()), 'aria-label': 'Até', onchange: (e) => { mem.fvTo = e.target.value; mem.fvFrom = isoDay(from); mem.fvDays = 'p'; remember(); render(); } }))));
  periodMenu.addEventListener('click', (e) => { if (e.target.closest('.menu-pop button')) periodMenu.open = false; });

  // «⋯ Mais»: ações menos frequentes
  const file = h('input', { type: 'file', hidden: true, accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'aria-label': 'Ficheiro do extrato Cepsa',
    onchange: async () => {
      const f = file.files?.[0]; if (!f) return;
      flash = { kind: 'info', text: 'A importar o extrato…', at: Date.now() }; render();
      try {
        const r = await api('POST', '/api/frota/combustivel/importar', { file: await fileToB64(f), name: f.name });
        flash = { kind: 'ok', text: `Extrato importado: ${r.added} transações novas${r.repeated ? `, ${r.repeated} já existiam (ignoradas)` : ''}${r.badRows ? `, ${r.badRows} linhas sem data/matrícula/litros` : ''}. De ${fleetWhen(new Date(r.from))} a ${fleetWhen(new Date(r.to))}.`, at: Date.now() };
      } catch (e) { flash = { kind: 'bad', text: e.message, at: Date.now() }; }
      fuCache = null; file.value = ''; fvGo('combustivel'); render();
    } });
  const more = h('details', { class: 'menu' },
    h('summary', { class: 'btn sm ghost', 'aria-haspopup': 'menu', 'aria-label': 'Mais ações' }, icon('dots'), ' Mais', h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
    h('div', { class: 'menu-pop', role: 'menu' },
      h('button', { type: 'button', onclick: refresh }, icon('refresh'), h('span', h('b', 'Atualizar agora'), h('small', 'Vai já à Cartrack buscar os dados de hoje (sem esperar 15 min)'))),
      h('button', { type: 'button', onclick: () => file.click() }, icon('upload'), h('span', h('b', 'Importar combustível (extrato Cepsa/Moeve)'), h('small', 'Ficheiro .xlsx do portal; importar de novo não duplica'))),
      h('a', { href: '#/rastreioviaturas/configuracoes' }, icon('gear'), h('span', h('b', 'Configurações da frota'), h('small', 'Alertas de quilometragem e combustível de cada viatura'))),
      h('a', { href: '#/mapa' }, icon('map'), h('span', h('b', 'Mapa em tempo real'), h('small', 'Onde está cada viatura agora (nos Alojamentos)')))));
  more.addEventListener('click', (e) => { if (e.target.closest('.menu-pop a, .menu-pop button')) more.open = false; });

  const page = h('div', { class: 'fv' },
    h('div', { class: 'fvtop' },
      h('a', { class: 'btn sm ghost fvback', href: '#/' }, icon('back'), ' Alojamentos'),
      h('h1', title), h('span', { class: 'fvgrow' }), stamp, h('span', { class: 'fvmiss', 'aria-live': 'polite' }), periodMenu, more, file),
    body);

  // stale: dados guardados no navegador (mostrados logo); a resposta nova substitui-os quando chegar
  let firstShown = false;
  const show = (d, stale) => {
    stamp.textContent = stale ? `Dados guardados${d.updatedAt ? ` (${hhmm(d.updatedAt)})` : ''} · a atualizar…` : d.updatedAt ? `Atualizado às ${hhmm(d.updatedAt)}` : '';
    stamp.title = d.updatedAt ? `Dados de hoje copiados da Cartrack às ${hhmm(d.updatedAt)}; voltam a ser pedidos no máximo a cada ${d.freshMin} min (ou «Mais › Atualizar agora»). Os dias anteriores ficam guardados e não se pedem outra vez.` : '';
    // primeira cópia do mês ainda a meio (o servidor copia aos bocados): continua sozinho
    if (!stale && d.tripsPending) { body.replaceChildren(alert('info', `A copiar da Cartrack as viagens dos últimos dias: faltam ${d.tripsPending} dia(s). Só acontece na primeira vez; continua sozinho…`)); fvCache = null; setTimeout(() => { if (page.isConnected) load(); }, 500); return; }
    fvStale = stale ? d : null;
    const nb = fleetBody(d, from, to, sec);
    // 1.ª vez nesta vista: entrada suave e números a contar; as atualizações seguintes trocam sem movimento
    if (!firstShown) { firstShown = true; nb.classList?.add('fvin'); body.replaceChildren(nb); countUp(nb); } else body.replaceChildren(nb);
    fvBadges(); fvMissing();
    if (stale) return;
    // contadores da lateral: quilometragem e combustível em segundo plano
    if (!kmCache) api('GET', '/api/frota/km').then((k) => { if (!k.tripsPending) { kmCache = { at: Date.now(), data: k }; fvBadges(); } }).catch(() => {});
    const fk = fvKey(from, to);
    if (fuCache?.key !== fk) fuelFetch(from, to).then((f) => { if (fvKeyNow() !== fk) return; fuCache = { key: fk, data: f }; fvBadges(); fvMissing(); }).catch(() => {});
    // abastecimentos ainda a copiar da Cartrack: volta a pedir daqui a 20 s
    if (d.fills.pending && !d.fills.error) { const again = () => { if (!page.isConnected) return; if (editing(page)) { setTimeout(again, 20000); return; } fvCache = null; load(); }; setTimeout(again, 20000); }
  };
  const load = async (force = false) => {
    let d = null, shown = false;
    if (!force && fvCache && fvCache.key === key && Date.now() - fvCache.at < 60e3) d = fvCache.data;
    else if (!force && !fvCache) { const c = await fvIdb.get(`fv|${key}`); if (c && page.isConnected) { show(c.data, true); shown = true; } }
    if (!d) {
      try {
        if (force) stamp.textContent = 'A atualizar da Cartrack…';
        d = await api('GET', `/api/frota/resumo?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}${force ? '&refresh=1' : ''}`);
        if (fvKeyNow() === key) fvCache = { key, at: Date.now(), data: d };
        if (!d.tripsPending) fvIdb.set(`fv|${key}`, { at: Date.now(), data: d });
      } catch (e) {
        refreshing = false;
        if (!page.isConnected) return;
        if (shown) stamp.textContent = 'Sem ligação: a mostrar os dados guardados'; else body.replaceChildren(alert('bad', e.message));
        return;
      }
    }
    refreshing = false;
    if (!page.isConnected) return;
    // quem está a escrever ou com um detalhe aberto não perde o sítio: a versão nova fica para a próxima vista
    if (shown && editing(page)) { stamp.textContent = d.updatedAt ? `Atualizado às ${hhmm(d.updatedAt)}` : ''; return; }
    show(d, false);
  };
  mounts.push(() => load());
  return page;
}

// ---------- Condutores (#/rastreioviaturas/motoristas): Condução · Condutores · Chaves de identificação ----------
// Dados da Cartrack copiados para a BD (GET /api/frota/condutores; cópia nova se tiver mais de 6 h ou com «Atualizar»).
let cdCache = null; // { at, data }
const CD_TABS = [['conducao', 'Condução'], ['condutores', 'Condutores'], ['chaves', 'Chaves de identificação']];
const TAG_ST = { ASSIGNED: ['Atribuída', 's-ok'], UNASSIGNED: ['Livre', ''], LOST: ['Perdida', 'bad'] };
const cdDate = (s) => { const t = fleetTime(s); return t ? t.toLocaleDateString('pt-PT') : '—'; };
/** Descrição da chave: «n.º 047» quando é número; senão o texto como está na Cartrack. */
const tagNo = (s) => (/^\s*\d+\s*$/.test(String(s ?? '')) ? `n.º ${String(s).trim()}` : String(s ?? ''));
const cdNum = (s) => { const m = String(s ?? '').match(/\d+/); return m ? Number(m[0]) : Infinity; };
/** Validade da licença: caducada a vermelho, a menos de 60 dias a amarelo. */
function licenseCell(end) {
  if (!end) return h('span', { class: 'muted' }, '—');
  const days = Math.floor((+new Date(`${end}T00:00:00`) - Date.now()) / 864e5), txt = new Date(`${end}T00:00:00`).toLocaleDateString('pt-PT');
  return days < 0 ? chip('bad', `${txt} · caducada`) : days <= 60 ? chip('warn', `${txt} · faltam ${days} d`) : h('span', txt);
}
function cdAvatar(x, size = 34) {
  const ini = x.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return x.photo ? h('img', { class: 'cdav', src: x.photo, alt: '', width: size, height: size, style: `width:${size}px;height:${size}px` })
    : h('span', { class: 'cdav ini', style: `width:${size}px;height:${size}px;font-size:${Math.round(size / 2.7)}px` }, ini || '?');
}
/** Reduz a foto original da Cartrack a uma miniatura JPEG quadrada (no navegador; o servidor não tem biblioteca de imagens). */
async function cdThumb(src, size = 128) {
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), s = Math.min(img.naturalWidth, img.naturalHeight);
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
  g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.82);
}
let cdPhotoRun = false;
/** Importa em segundo plano as fotos novas ou alteradas (uma de cada vez, só com a página aberta). */
async function cdPhotos(onEach) {
  if (cdPhotoRun) return; cdPhotoRun = true;
  try {
    for (;;) {
      const x = cdCache?.data.drivers.find((d) => d.photoPending && !d.photoFailed);
      if (!x || !document.querySelector('.cdwrap')) break;
      try {
        const r = await api('GET', `/api/frota/condutores/${encodeURIComponent(x.id)}/foto-cartrack`);
        if (r.src) { const thumb = await cdThumb(r.src); await api('POST', `/api/frota/condutores/${encodeURIComponent(x.id)}/foto`, { thumb, hash: r.hash }); x.photo = thumb; }
        x.photoPending = false; onEach?.();
      } catch { x.photoFailed = true; }
    }
  } finally { cdPhotoRun = false; }
}
/** Chaves de um condutor: atuais, perdidas e histórico. */
function cdKeysOf(d, id) {
  const tagOf = new Map(d.tags.map((t) => [t.id, t]));
  const current = d.tags.filter((t) => t.driverId === id && t.status === 'ASSIGNED');
  const lostMap = new Map();
  for (const t of d.tags) if (t.driverId === id && t.status === 'LOST') lostMap.set(t.id, { tag: t.tag, description: t.description, at: t.to ?? t.from });
  for (const r of d.history) if (r.driverId === id && r.lost) lostMap.set(r.tagId, { tag: tagOf.get(r.tagId)?.tag ?? r.tagId, description: r.description, at: r.to ?? r.from });
  const hist = d.history.filter((r) => r.driverId === id).map((r) => ({ ...r, tag: tagOf.get(r.tagId)?.tag ?? r.tagId }));
  return { current, lost: [...lostMap.values()], hist };
}
function cdDriverDialog(d, x) {
  const K = cdKeysOf(d, x.id);
  const row = (l, v) => h('div', { class: 'cdrow' }, h('span', { class: 'muted' }, l), h('span', v));
  dialog(x.name, h('div', { class: 'cddlg' },
    h('div', { class: 'cdhead' }, cdAvatar(x, 88), h('div',
      h('b', { class: 'cdname' }, x.name), h('div', chip(x.active ? 's-ok' : '', x.active ? 'Condutor ativo' : 'Inativo')),
      x.groups.length ? h('div', { class: 'muted small' }, x.groups.join(' · ')) : null)),
    h('div', { class: 'cdrows' },
      row('Telemóvel', x.phone ? h('a', { href: `tel:${x.phone.replace(/\s+/g, '')}` }, x.phone) : '—'),
      row('N.º da licença', x.license || '—'), row('Validade da licença', licenseCell(x.licenseEnd))),
    h('h3', { class: 'cdh3' }, 'Chaves atribuídas ', chip('', String(K.current.length))),
    K.current.length ? h('ul', { class: 'cdkeys' }, K.current.map((t) => h('li', icon('card'), h('b', t.tag), t.description ? chip('s-ok', tagNo(t.description)) : null, h('span', { class: 'muted small' }, `desde ${cdDate(t.from)}`))))
      : h('p', { class: 'muted small' }, 'Nenhuma chave atribuída neste momento.'),
    h('h3', { class: 'cdh3 bad' }, 'Chaves perdidas ', chip(K.lost.length ? 'bad' : '', String(K.lost.length))),
    K.lost.length ? h('ul', { class: 'cdkeys' }, K.lost.map((t) => h('li', icon('card'), h('b', t.tag), t.description ? chip('bad', tagNo(t.description)) : null, h('span', { class: 'muted small' }, t.at ? `em ${cdDate(t.at)}` : '')))) : null,
    h('h3', { class: 'cdh3' }, 'Histórico de chaves'),
    K.hist.length ? table(['Chave', 'N.º', 'Desde', 'Até', 'Estado'], K.hist.map((r) => h('tr',
      td(r.tag), td(r.description || '—'), td(cdDate(r.from)), td(r.to ? cdDate(r.to) : '—'),
      h('td', r.lost ? chip('bad', 'Perdida') : r.to ? chip('', 'Devolvida') : chip('s-ok', 'Atual')))))
      : h('p', { class: 'muted small' }, d.histPending ? 'O histórico ainda está a ser copiado da Cartrack…' : 'Sem histórico na Cartrack.')));
}
/** Abas Condutores e Chaves de identificação. */
function fvCondutores(kind) {
  const list = h('div', h('p', { class: 'muted' }, 'A carregar da Cartrack… (a primeira vez pode demorar até 1 minuto)'));
  const note = h('div', { 'aria-live': 'polite' });
  const stamp = h('span', { class: 'small muted' });
  const q = h('input', { type: 'search', class: 'cdq', value: mem.cdQ ?? '', placeholder: kind === 'chaves' ? 'Pesquisar chave, n.º interno ou condutor' : 'Pesquisar nome, telemóvel, chave ou grupo', 'aria-label': 'Pesquisar' });
  const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const filterBar = h('span');
  let D = null;
  const draw = () => {
    if (!D || !list.isConnected) return;
    const t = plain(q.value.trim());
    const byId = new Map(D.drivers.map((x) => [x.id, x]));
    if (kind === 'condutores') {
      mem.cdSt ??= 'a';
      const keysOf = new Map(); for (const k of D.tags) if (k.status === 'ASSIGNED' && k.driverId) { if (!keysOf.has(k.driverId)) keysOf.set(k.driverId, []); keysOf.get(k.driverId).push(k); }
      const nAct = D.drivers.filter((x) => x.active).length;
      filterBar.replaceChildren(seg([['a', `Ativos ${nAct}`], ['i', `Inativos ${D.drivers.length - nAct}`], ['t', `Todos ${D.drivers.length}`]], mem.cdSt, (v) => { mem.cdSt = v; remember(); draw(); }));
      const rows = D.drivers.filter((x) => (mem.cdSt === 't' || (mem.cdSt === 'a') === x.active)
        && (!t || t.split(/\s+/).every((w) => plain([x.name, x.phone, x.license, ...x.groups, ...(keysOf.get(x.id) ?? []).flatMap((k) => [k.tag, k.description])].join(' ')).includes(w))));
      list.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', { class: 'fvrank cdtbl' },
        h('thead', h('tr', ...['', 'Condutor', 'Grupo', 'Telemóvel', 'Chave de identificação', 'Licença', 'Validade'].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', rows.map((x) => h('tr', { class: 'link', tabindex: 0, onclick: () => cdDriverDialog(D, x), onkeydown: (e) => { if (e.key === 'Enter') cdDriverDialog(D, x); } },
          h('td', { class: 'cdavc' }, cdAvatar(x)),
          h('td', h('b', x.name), x.active ? null : h('div', chip('', 'Inativo'))),
          td(x.groups.join(', ') || '—'), td(x.phone || '—'),
          h('td', (keysOf.get(x.id) ?? []).length ? (keysOf.get(x.id)).map((k) => h('div', { class: 'cdkey' }, h('span', { class: 'small mono' }, k.tag), k.description ? chip('s-ok', tagNo(k.description)) : null)) : h('span', { class: 'muted' }, '—')),
          td(x.license || '—'), h('td', licenseCell(x.licenseEnd))))))) : h('p', { class: 'muted' }, 'Nenhum condutor com estes filtros.'));
    } else {
      mem.ckSt ??= '';
      const cnt = (s) => D.tags.filter((k) => k.status === s).length;
      filterBar.replaceChildren(seg([['', `Todas ${D.tags.length}`], ['ASSIGNED', `Atribuídas ${cnt('ASSIGNED')}`], ['UNASSIGNED', `Livres ${cnt('UNASSIGNED')}`], ['LOST', `Perdidas ${cnt('LOST')}`]], mem.ckSt, (v) => { mem.ckSt = v; remember(); draw(); }));
      const rows = D.tags.filter((k) => (!mem.ckSt || k.status === mem.ckSt)
        && (!t || t.split(/\s+/).every((w) => plain([k.tag, k.description, byId.get(k.driverId)?.name].join(' ')).includes(w))))
        .sort((a, b) => cdNum(a.description) - cdNum(b.description) || a.tag.localeCompare(b.tag));
      list.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', { class: 'fvrank' },
        h('thead', h('tr', ...['N.º interno', 'Chave de identificação', 'Estado', 'Condutor', 'Desde', 'Até'].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', rows.flatMap((k) => {
          const drv = byId.get(k.driverId), [stl, stc] = TAG_ST[k.status] ?? [k.status ?? '—', ''];
          const hist = D.history.filter((r) => r.tagId === k.id);
          const more = h('tr', { class: 'fvmore', hidden: true }, h('td', { colspan: 6 }, hist.length
            ? table(['Condutor', 'N.º', 'Desde', 'Até', 'Estado'], hist.map((r) => h('tr', td(r.name || '—'), td(r.description || '—'), td(cdDate(r.from)), td(r.to ? cdDate(r.to) : '—'),
              h('td', r.lost ? chip('bad', 'Perdida') : r.to ? chip('', 'Devolvida') : chip('s-ok', 'Atual')))))
            : h('span', { class: 'muted small' }, D.histPending ? 'Histórico ainda a copiar da Cartrack…' : 'Sem histórico na Cartrack.')));
          return [h('tr', { class: `link${k.status === 'LOST' ? ' cdlost' : ''}`, 'aria-expanded': 'false', title: 'Clique para ver o histórico da chave', onclick: (e) => { more.hidden = !more.hidden; e.currentTarget.setAttribute('aria-expanded', String(!more.hidden)); } },
            h('td', k.description ? h('b', k.description) : h('span', { class: 'muted' }, '—')), h('td', { class: 'mono small' }, k.tag), h('td', chip(stc, stl)),
            h('td', drv ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); e.stopPropagation(); cdDriverDialog(D, drv); } }, drv.name) : h('span', { class: 'muted' }, k.status === 'ASSIGNED' ? '(condutor apagado)' : 'Não atribuída')),
            td(k.from ? cdDate(k.from) : '—'), td(k.to ? cdDate(k.to) : '—')), more];
        })))) : h('p', { class: 'muted' }, 'Nenhuma chave com estes filtros.'));
    }
  };
  let qT = null;
  q.addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(() => { mem.cdQ = q.value; remember(); draw(); }, 200); });
  const load = async (refresh = false) => {
    if (refresh) stamp.textContent = 'A copiar da Cartrack…';
    try {
      D = !refresh && cdCache && Date.now() - cdCache.at < 60e3 && !cdCache.data.histPending ? cdCache.data : await api('GET', `/api/frota/condutores${refresh ? '?refresh=1' : ''}`);
      cdCache = { at: Date.now(), data: D };
    } catch (e) { if (list.isConnected) { stamp.textContent = ''; list.replaceChildren(alert('bad', e.message)); } return; }
    if (!list.isConnected) return;
    stamp.textContent = D.syncedAt ? `Copiado da Cartrack às ${hhmm(D.syncedAt)}` : '';
    const ph = D.drivers.filter((x) => x.photoPending).length;
    note.replaceChildren(
      D.syncError ? alert('warn', `Não foi possível atualizar da Cartrack: ${D.syncError} — a mostrar a última cópia.`) : null,
      D.histPending ? alert('info', `A copiar da Cartrack o histórico das chaves: faltam ${D.histPending}. Só acontece na primeira vez; continua sozinho…`) : null,
      ph ? h('p', { class: 'small muted' }, `A importar fotografias da Cartrack (${ph} por fazer)…`) : null);
    draw();
    if (D.histPending) setTimeout(() => { if (list.isConnected) { cdCache = null; load(); } }, 1500);
    if (ph) cdPhotos(() => { if (!list.isConnected) return; const left = D.drivers.filter((x) => x.photoPending && !x.photoFailed).length;
      const p = note.querySelector('p'); if (p) p.textContent = left ? `A importar fotografias da Cartrack (${left} por fazer)…` : 'Fotografias importadas.'; draw(); });
  };
  setTimeout(() => load(), 0); // a secção é desenhada depois do render (o resumo chega mais tarde)
  return h('div', { class: 'cdwrap' },
    h('div', { class: 'toolbar' }, q, filterBar, h('span', { class: 'fvgrow' }), stamp,
      h('button', { class: 'btn sm', type: 'button', onclick: () => load(true) }, icon('refresh'), ' Atualizar da Cartrack')),
    h('p', { class: 'muted small' }, kind === 'chaves'
      ? 'Chaves de identificação da Cartrack. O «N.º interno» é a descrição da chave na Cartrack (o número do cartão). Clique numa linha para ver o histórico da chave.'
      : 'Condutores registados na Cartrack. Clique num condutor para ver as chaves atribuídas, as perdidas e o histórico.'),
    note, list);
}

/** Faixa compacta de números (cada um abre a sua secção). */
function fvStrip(items) {
  return h('div', { class: 'fvstrip' }, items.filter(Boolean).map(([sec, value, label, cls]) => h('a', { href: `#/rastreioviaturas/${sec}`, class: cls ?? '' }, h('b', value), ' ', h('span', label))));
}

function fleetBody(d, from, to, sec) {
  const V = d.vehicles, D2 = d.drivers, NC = d.noCard;
  const moved = V.filter((v) => v.km > 0);
  const km = V.reduce((s, v) => s + v.km, 0);
  const withL = V.filter((v) => v.l100 != null), kmL = withL.reduce((s, v) => s + v.tankKm, 0), lL = withL.reduce((s, v) => s + v.tankL, 0);
  const stopped = V.filter((v) => v.stoppedH == null || v.stoppedH > d.stopH).sort((a, b) => (b.stoppedH ?? 1e9) - (a.stoppedH ?? 1e9));
  const openRoute = (v, day) => fvOpenRoute(v, day);
  const tab = sec, pane = h('div');
  const add = (...xs) => pane.append(...xs.filter((x) => x != null && x !== false)); // append nativo escreveria «null»
  const go = (k) => fvGo(k === 'km' ? 'quilometragem' : k);

  // filtros comuns (pesquisa e km mínimos)
  const q = plain(mem.fvQ.trim()), minKm = Number(mem.fvMinKm) || 0;
  const filters = (ph) => h('div', { class: 'toolbar' },
    h('input', { type: 'search', value: mem.fvQ, placeholder: ph, 'aria-label': 'Filtrar', class: 'fvq',
      oninput: (e) => { mem.fvQ = e.target.value; remember(); clearTimeout(filters.t); filters.t = setTimeout(() => { const pos = e.target.selectionStart; render(); const n = document.querySelector('.fvq'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250); } }),
    h('label', { class: 'small muted' }, 'Mínimo ', h('select', { 'aria-label': 'Km mínimos', onchange: (e) => { mem.fvMinKm = e.target.value; remember(); render(); } },
      FV_MINKM.map(([v, l]) => h('option', { value: v, selected: mem.fvMinKm === v }, l)))));
  const th = (k, label, n, stateKey) => h('th', { class: `${n ? 'n ' : ''}sortable`, scope: 'col', 'aria-sort': k === mem[stateKey] ? 'descending' : null, tabindex: 0,
    onclick: () => { mem[stateKey] = k; remember(); render(); }, onkeydown: (e) => { if (e.key === 'Enter') { mem[stateKey] = k; remember(); render(); } } }, label, k === mem[stateKey] ? ' ▾' : '');
  const sortBy = (rows, k, txt) => rows.sort((a, b) => (k === txt ? String(a[k] ?? '').localeCompare(String(b[k] ?? '')) : ((b[k] ?? -1) - (a[k] ?? -1)) || b.km - a.km));
  const overTd = (x) => h('td', { class: 'n', title: x.overMin ? `${x.overMin} min acima do limite da estrada` : '' }, x.overPct == null ? '—' : `${fmt1(x.overPct)}%`);

  { const rb = fvRisk(tab); if (rb) pane.append(rb); }
  if (tab === 'viaturas') {
    const rows = sortBy(V.filter((v) => v.km >= minKm && (!q || plain(`${v.plate} ${v.model} ${v.colour}`).includes(q))), mem.fvSort, 'plate');
    add(filters('Filtrar por matrícula, modelo ou cor'),
      h('p', { class: 'muted small' }, 'L/100 km de depósito a depósito: litros abastecidos depois do 1.º abastecimento ÷ km do conta-quilómetros entre o 1.º e o último (precisa de 2 abastecimentos no período; 30 dias dá valores mais fiáveis). * = leitura pouco precisa. Clique numa linha para ver a rota da viatura.'),
      h('div', { class: 'tw' }, h('table', { class: 'fvrank' },
        h('thead', h('tr', h('th', { class: 'n', scope: 'col' }, '#'), th('plate', 'Viatura', false, 'fvSort'), th('km', 'Km', true, 'fvSort'), th('trips', 'Viagens', true, 'fvSort'),
          th('litres', 'Litros', true, 'fvSort'), th('l100', 'L/100 km', true, 'fvSort'), th('avg', 'Vel. média', true, 'fvSort'), th('max', 'Pico', true, 'fvSort'),
          th('overPct', 'Acima do limite', true, 'fvSort'), th('noCard', 'Sem motorista', true, 'fvSort'))),
        h('tbody', rows.map((v, i) => h('tr', { class: 'link', onclick: () => openRoute(v) },
          td(String(i + 1), true),
          h('td', h('b', v.plate), ' ', v.kind === 'van' ? chip('s', 'carrinha') : null, h('div', { class: 'muted small' }, [v.model, v.colour].filter(Boolean).join(' · ') || '—')),
          td(num(v.km, 0), true), td(String(v.trips), true),
          h('td', { class: 'n', title: v.roughFills ? `${v.roughFills} abastecimento(s) com leitura pouco precisa` : '' }, v.litres ? num(v.litres, 0) : '—', v.roughFills ? ' *' : ''),
          h('td', { class: 'n', title: v.l100 == null ? (v.fills < 2 ? 'Precisa de pelo menos 2 abastecimentos no período' : 'Menos de 100 km entre o primeiro e o último abastecimento') : `${num(v.tankL, 0)} L em ${num(v.tankKm, 0)} km (entre o 1.º e o último abastecimento)` }, v.l100 == null ? h('span', { class: 'muted' }, '—') : h('b', fmt1(v.l100))),
          td(v.avg == null ? '—' : `${v.avg} km/h`, true),
          h('td', { class: `n${speedCls(v.max)}` }, v.max == null ? '—' : `${v.max} km/h`),
          overTd(v),
          h('td', { class: 'n' }, v.noCard ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); e.stopPropagation(); mem.fvQ = v.plate; remember(); go('semcartao'); } }, chip('bad', String(v.noCard))) : h('span', { class: 'muted' }, '0'))))))),
      rows.length ? null : h('p', { class: 'muted' }, 'Nenhuma viatura com estes filtros.'));
  }

  if (tab === 'motoristas') add(h('div', { class: 'toolbar cdtabs' }, seg(CD_TABS, CD_TABS.some(([k]) => k === mem.cdTab) ? mem.cdTab : 'conducao', (k) => { mem.cdTab = k; remember(); render(); })));
  if (tab === 'motoristas' && ['condutores', 'chaves'].includes(mem.cdTab)) add(fvCondutores(mem.cdTab));
  else if (tab === 'motoristas') {
    const rows = sortBy(D2.filter((x) => x.km >= minKm && (!q || plain(`${x.name} ${x.plates.join(' ')}`).includes(q))), mem.fvDrvSort, 'name');
    add(h('div', { class: 'toolbar' }, h('span', { class: 'small muted' }, 'Ordenar por'),
      seg([['overPct', 'Condução'], ['km', 'Quilómetros']], ['overPct', 'km'].includes(mem.fvDrvSort) ? mem.fvDrvSort : '', (k) => { mem.fvDrvSort = k; remember(); render(); })),
    filters('Filtrar por nome do motorista ou matrícula'),
    h('p', { class: 'muted small' }, 'Motorista = nome do cartão de condutor passado na viatura. «Condução» ordena pela % do tempo a conduzir acima do limite da estrada; «Bruscas» = travagens, acelerações e curvas bruscas por cada 100 km. Clique num motorista para ver as viaturas que conduziu.'),
    h('div', { class: 'tw' }, h('table', { class: 'fvrank' },
      h('thead', h('tr', h('th', { class: 'n', scope: 'col' }, '#'), th('name', 'Motorista', false, 'fvDrvSort'), th('km', 'Km', true, 'fvDrvSort'), th('trips', 'Viagens', true, 'fvDrvSort'),
        th('avg', 'Vel. média', true, 'fvDrvSort'), th('max', 'Pico', true, 'fvDrvSort'), th('overPct', 'Acima do limite', true, 'fvDrvSort'), th('harsh100', 'Bruscas /100 km', true, 'fvDrvSort'), th('last', 'Última viagem', false, 'fvDrvSort'))),
      h('tbody', rows.flatMap((x, i) => {
        const more = h('tr', { class: 'fvmore', hidden: true }, h('td'), h('td', { colspan: 8 }, h('span', { class: 'small muted' }, 'Viaturas (por km): '),
          ...x.plates.map((p) => h('button', { class: 'btn sm ghost', type: 'button', onclick: () => openRoute(p) }, p, ' · rota'))));
        return [h('tr', { class: 'link', 'aria-expanded': 'false', onclick: (e) => { more.hidden = !more.hidden; e.currentTarget.setAttribute('aria-expanded', String(!more.hidden)); } },
          td(String(i + 1), true),
          h('td', h('b', x.name), h('div', { class: 'muted small' }, `${x.plates.length} viatura${x.plates.length === 1 ? '' : 's'}: ${x.plates.slice(0, 3).join(', ')}${x.plates.length > 3 ? '…' : ''}`)),
          td(num(x.km, 0), true), td(String(x.trips), true), td(x.avg == null ? '—' : `${x.avg} km/h`, true),
          h('td', { class: `n${speedCls(x.max)}` }, x.max == null ? '—' : `${x.max} km/h`), overTd(x),
          td(fmt1(x.harsh100), true), td(x.last ? fleetWhen(new Date(x.last)) : '—')), more];
      })))),
    rows.length ? null : h('p', { class: 'muted' }, D2.length ? 'Nenhum motorista com estes filtros.' : 'Sem viagens com cartão de condutor neste período.'));
  }

  if (tab === 'semcartao') {
    const groups = new Map();
    for (const t of NC.trips) { if (!groups.has(t.plate)) groups.set(t.plate, []); groups.get(t.plate).push(t); }
    const veh = (p) => V.find((v) => v.plate === p) ?? { plate: p, model: '' };
    const list = [...groups.entries()].map(([p, trips]) => ({ p, trips, km: trips.reduce((s, t) => s + t.km, 0) }))
      .filter((g) => g.km >= minKm && (!q || plain(`${g.p} ${veh(g.p).model}`).includes(q))).sort((a, b) => b.trips.length - a.trips.length || b.km - a.km);
    add(filters('Filtrar por matrícula ou modelo'),
      h('p', { class: 'muted small' }, 'Viagens em que o motorista não passou o identificador da Cartrack (o cartão de motorista).'),
      NC.trips.length < NC.total ? alert('warn', `Mostram-se as ${NC.trips.length} viagens mais recentes de ${NC.total}. Escolha um período mais curto para ver todas.`) : null,
      list.length ? h('div', { class: 'fvgroups' }, list.map((g, gi) => h('details', { class: 'panel fold', open: list.length === 1 || (gi === 0 && !!q) },
        h('summary', { class: 'fvgsum' }, h('b', g.p), h('span', { class: 'muted small fvcol-sub' }, veh(g.p).model || ''), h('span', { class: 'fvcol-n' }, chip('bad', `${g.trips.length} viage${g.trips.length === 1 ? 'm' : 'ns'}`)), h('span', { class: 'muted small fvcol-km' }, `${num(g.km, 0)} km`)),
        table(['Início', 'Fim', { t: 'Km', n: true }, { t: 'Pico', n: true }, 'De → Para', ''], g.trips.map((t) => h('tr',
          td(fleetWhen(new Date(t.start))), td(t.end ? hhmm(t.end) : '—'), td(num(t.km, 1), true),
          h('td', { class: `n${speedCls(t.max)}` }, t.max == null ? '—' : `${t.max} km/h`),
          h('td', { class: 'small' }, `${t.from || '—'} → ${t.to || '—'}`),
          h('td', h('button', { class: 'btn sm', type: 'button', onclick: () => openRoute(veh(g.p), isoDay(new Date(t.start))) }, 'Rota'))))))))
        : h('p', { class: 'muted' }, NC.total ? 'Nenhuma viatura com estes filtros.' : 'Todas as viagens do período têm motorista identificado.'));
  }

  if (tab === 'quilometragem') kmPane(pane, (plate) => openRoute(plate));
  if (tab === 'combustivel') fuelPane(pane, from, to, (plate, day) => openRoute(plate, day));

  if (tab === 'paradas') {
    add(h('p', { class: 'muted small' }, `Viaturas que não andam há mais de ${d.stopH} horas. «Sem sinal» quer dizer que a centralina também não comunica: pode ser bateria, avaria do equipamento ou viatura numa garagem sem rede.`),
      stopped.length ? table(['Viatura', 'Parada há', 'Última viagem', 'Estado', 'Onde está', ''], stopped.map((v) => h('tr',
        h('td', h('b', v.plate), h('div', { class: 'muted small' }, v.model || '—')),
        td(hoursLabel(v.stoppedH)), td(v.lastMove ? fleetWhen(new Date(v.lastMove)) : '—'),
        h('td', v.silentH != null && v.silentH > (d.silentLimitH ?? d.stopH) ? chip('bad', `sem sinal há ${hoursLabel(v.silentH)}`) : chip('', 'com sinal')),
        h('td', { class: 'small' }, v.addr || '—'),
        h('td', v.lastMove ? h('button', { class: 'btn sm', type: 'button', title: 'Rota do último dia em que andou', onclick: () => openRoute(v, isoDay(new Date(v.lastMove))) }, 'Rota') : null))))
        : h('p', { class: 'muted' }, `Nenhuma viatura parada há mais de ${d.stopH} horas.`));
  }

  if (tab === 'painel') fvPainel(pane, d, V, D2, NC, stopped, withL, kmL, lL, from, to);
  if (tab === 'alertas') fvAlertas(pane, d, V, NC, stopped, from, to);
  if (tab === 'rotas') fvRotas(pane, V, from, to);
  if (tab === 'fronteiras') fvFronteiras(pane, V, from, to);
  if (tab === 'configuracoes') pane.append(fleetSettingsBody(() => { fuCache = null; kmCache = null; }));
  if (tab === 'historico' && isMaster()) fvHistorico(pane);

  const fillNote = d.fills.error ? alert('warn', `Não foi possível copiar os abastecimentos da Cartrack: ${d.fills.error}`)
    : d.fills.pending && ['viaturas', 'painel'].includes(tab) ? alert('info', `A copiar da Cartrack os abastecimentos detetados pela centralina: faltam ${d.fills.pending} dia(s). Os litros e o L/100 km vão aparecendo (atualiza sozinho).`) : null;
  const ncPct = d.tripsTotal ? Math.round((NC.total / d.tripsTotal) * 100) : 0;
  const silent = stopped.filter((v) => v.silentH > (d.silentLimitH ?? d.stopH)).length;
  // faixa de números só nas secções de operação (o Painel tem os seus cartões; combustível e quilometragem têm a sua)
  const strip = ['viaturas', 'motoristas', 'paradas', 'semcartao'].includes(tab) ? fvStrip([
    ['viaturas', String(V.length), `viaturas · ${num(km, 0)} km`],
    ['viaturas', kmL ? num((lL / kmL) * 100, 1) : '—', 'L/100 km médio'],
    ['motoristas', String(D2.length), 'motoristas'],
    ['semcartao', String(NC.total), `sem motorista (${ncPct}%)`, NC.total ? 'bad' : ''],
    ['paradas', String(stopped.length), `paradas +${d.stopH} h${silent ? ` · ${silent} sem sinal` : ''}`, stopped.length ? 'bad' : ''],
  ]) : null;
  return h('div', strip, fillNote, h('section', { class: `fvsec${['painel', 'alertas', 'configuracoes'].includes(tab) ? ' bare' : ' panel'}` }, pane));
}

/** Painel: o essencial do período num relance. */
function fvPainel(pane, d, V, D2, NC, stopped, withL, kmL, lL, from, to) {
  const moved = V.filter((v) => v.km > 0), km = V.reduce((s, v) => s + v.km, 0);
  const ncPct = d.tripsTotal ? Math.round((NC.total / d.tripsTotal) * 100) : 0;
  // variação face ao mês anterior: preenchida quando chega /api/frota/comparar (só BD, rápido)
  const dl = { moved: h('div', { class: 'kdelta' }), km: h('div', { class: 'kdelta' }), drivers: h('div', { class: 'kdelta' }), fuel: h('div', { class: 'kdelta' }), noCard: h('div', { class: 'kdelta' }) };
  const fuelV = h('span', '…'), fuelS = h('span', 'extratos de combustível');
  fvCompare(from, to).then((c) => {
    if (!c) return;
    const lbl = c.lbl;
    const put = (el, a, b, worseUp) => {
      if (a == null || b == null || !b) return;
      const pc = Math.round(((a - b) / b) * 100), up = pc > 0;
      el.className = `kdelta ${pc === 0 ? 'eq' : worseUp == null ? 'neu' : up === worseUp ? 'worse' : 'better'}`;
      el.textContent = `${pc === 0 ? '=' : up ? '▲' : '▼'} ${Math.abs(pc)}% vs ${lbl}`;
      el.title = `Período anterior (${new Date(c.prevFrom).toLocaleDateString("pt-PT")} – ${new Date(+new Date(c.prevTo) - 1).toLocaleDateString("pt-PT")}): ${num(b, 0)}`;
    };
    const P = c.prev.tripsComplete ? c.prev : null;
    put(dl.moved, c.cur.moved, P?.moved, false); put(dl.km, c.cur.km, P?.km, null); put(dl.drivers, c.cur.drivers, P?.drivers, null); put(dl.noCard, c.cur.noCard, P?.noCard, true);
    if (c.cur.fuel) { fuelV.textContent = eur(c.cur.fuel.net, 0); fuelS.textContent = `${num(c.cur.fuel.litres, 0)} L · com IVA ${eur(c.cur.fuel.gross, 0)}`; put(dl.fuel, c.cur.fuel.net, c.prev.fuel?.net, true); }
    else { fuelV.textContent = '—'; fuelS.textContent = 'sem extrato importado deste período'; }
  });
  const kpiGo = (sec, ...args) => { const el = kpi(...args); el.classList.add('link'); el.tabIndex = 0; el.title = 'Abrir'; el.onclick = () => fvGo(sec); el.onkeydown = (e) => { if (e.key === 'Enter') fvGo(sec); }; return el; };
  const top = (title, sec, rows, cols) => h('section', { class: 'panel' },
    h('div', { class: 'fvhd' }, h('h3', title), h('a', { class: 'small', href: `#/rastreioviaturas/${sec}` }, 'Ver tudo →')),
    rows.length ? table(cols[0], rows.map(cols[1])) : h('p', { class: 'muted small' }, 'Sem dados neste período.'));
  pane.append(
    h('div', { class: 'kpis' },
      // só factos do período, cada um com a variação face ao mesmo período do mês anterior (quando há dados completos);
      // os problemas (paradas, sem sinal, sem motorista…) ficam na página Alertas
      kpiGo('viaturas', 'Viaturas em uso', String(moved.length), `de ${V.length} viaturas`, '', dl.moved),
      kpiGo('viaturas', 'Quilómetros', num(km, 0), `${num(d.tripsTotal ?? 0, 0)} viagens`, '', dl.km),
      kpiGo('motoristas', 'Motoristas', String(D2.length), 'com cartão de condutor', '', dl.drivers),
      kpiGo('combustivel', 'Combustível (sem IVA)', fuelV, fuelS, '', dl.fuel),
      d.alertCfg?.sem_cartao?.on === false ? kpiGo('semcartao', 'Viagens sem motorista', String(NC.total), `${ncPct}% das viagens`, NC.total ? 'bad' : '', dl.noCard) : null),
    h('div', { class: 'fvgrid2' },
      fvTopConsumo(V, from, to),
      top('Mais quilómetros', 'viaturas', V.slice().sort((a, b) => b.km - a.km).slice(0, 5),
        [['Viatura', { t: 'Km', n: true }, { t: 'Viagens', n: true }], (v) => h('tr', { class: 'link', onclick: () => fvOpenRoute(v.plate) }, h('td', h('b', v.plate), h('div', { class: 'muted small' }, v.model || '—')), td(num(v.km, 0), true), td(String(v.trips), true))]),
      top('Condução: mais tempo acima do limite', 'motoristas', D2.filter((x) => x.overPct != null && x.km >= 50).sort((a, b) => b.overPct - a.overPct).slice(0, 5),
        [['Motorista', { t: 'Acima do limite', n: true }, { t: 'Pico', n: true }], (x) => h('tr', h('td', h('b', x.name)), td(`${fmt1(x.overPct)}%`, true), h('td', { class: `n${speedCls(x.max)}` }, x.max == null ? '—' : `${x.max} km/h`))]),
      top('Mais viagens sem motorista', 'semcartao', V.filter((v) => v.noCard).sort((a, b) => b.noCard - a.noCard).slice(0, 5),
        [['Viatura', { t: 'Viagens', n: true }, { t: 'Km', n: true }], (v) => h('tr', { class: 'link', onclick: () => { mem.fvQ = v.plate; remember(); fvGo('semcartao'); } }, h('td', h('b', v.plate), h('div', { class: 'muted small' }, v.model || '—')), td(String(v.noCard), true), td(num(v.noCardKm ?? 0, 0), true))])));
}
/** Painel › Maior consumo: por carro (L/100 km da Cartrack) ou por cartão de combustível (litros do extrato, com a viatura associada ou o aviso). */
function fvTopConsumo(V, from, to) {
  const byCard = mem.fvTopBy === 'cartao';
  const body = h('div');
  const sec = h('section', { class: 'panel' },
    h('div', { class: 'fvhd' }, h('h3', 'Maior consumo'), seg([['carro', 'Carro'], ['cartao', 'Cartão']], byCard ? 'cartao' : 'carro', (k) => { mem.fvTopBy = k; remember(); render(); }),
      h('a', { class: 'small', href: `#/rastreioviaturas/${byCard ? 'combustivel' : 'viaturas'}`, onclick: () => { if (byCard) { mem.fuTab = 'cartoes'; remember(); } } }, 'Ver tudo →')),
    body);
  if (!byCard) {
    const rows = V.filter((v) => v.l100 != null).sort((a, b) => b.l100 - a.l100).slice(0, 5);
    body.append(rows.length ? table(['Viatura', { t: 'L/100 km', n: true }, { t: 'Km', n: true }], rows.map((v) => h('tr', { class: 'link', onclick: () => fvOpenRoute(v.plate) }, h('td', h('b', v.plate), h('div', { class: 'muted small' }, v.model || '—')), td(fmt1(v.l100), true), td(num(v.km, 0), true)))) : h('p', { class: 'muted small' }, 'Sem dados neste período.'));
    return sec;
  }
  body.append(h('p', { class: 'muted small' }, 'A carregar os extratos…'));
  const fk = fvKey(from, to);
  (fuCache?.key === fk ? Promise.resolve(fuCache.data) : fuelFetch(from, to).then((x) => { fuCache = { key: fk, data: x }; return x; })).then((f) => {
    if (!body.isConnected) return;
    const alias = new Map(f.cards.filter((c) => c.alias).map((c) => [c.label, c.alias.replace(/[^A-Z0-9]/gi, '')]));
    const name = (l) => { const m = /^(\d{6,})-(\d{4})$/.exec(l), al = alias.get(l); return m ? (al ? `${m[1]}${al}` : `${m[1]} · …${m[2]}`) : l; };
    const mis = new Map((f.officeMismatch ?? []).map((x) => [x.label, x]));
    const g = new Map();
    for (const r of f.rows) { const e = g.get(r.label) ?? { label: r.label, l: 0, eur: 0, plates: new Set(), person: null, loose: 0 }; e.l += r.litres; e.eur += r.amount; if (r.plate) e.plates.add(r.plate); if (r.person) e.person = r.person; if (r.status === 'por_associar') e.loose++; g.set(r.label, e); }
    const list = [...g.values()].sort((a, b) => b.l - a.l).slice(0, 5);
    const veh = (e) => {
      const m = mis.get(e.label), off = f.officeByLabel?.[e.label];
      if (m) return [h('b', m.app?.plate && m.app.plate !== '—' ? m.app.plate : [...e.plates].join(', ') || '—'), h('div', chip('warn', `noutra viatura · folha: ${m.office.plate}`))];
      if (e.loose && !e.plates.size) return [chip('bad', 'sem viatura'), off ? h('div', { class: 'muted small' }, `folha: ${off.plate}`) : null];
      return [h('b', [...e.plates].join(', ') || e.person || '—'), e.plates.size && e.person ? h('div', { class: 'muted small' }, e.person) : null];
    };
    body.replaceChildren(list.length ? table(['Cartão', 'Viatura', { t: 'Litros', n: true }, { t: '€', n: true }], list.map((e) => h('tr', { class: 'link', onclick: () => { mem.fuTab = mis.has(e.label) ? 'alertas' : e.loose ? 'associar' : 'cartoes'; remember(); fvGo('combustivel'); } },
      h('td', h('b', name(e.label))), h('td', ...veh(e)), td(num(e.l, 0), true), td(eur(e.eur, 0), true)))) : h('p', { class: 'muted small' }, 'Sem extratos neste período.'));
  }).catch(() => { if (body.isConnected) body.replaceChildren(h('p', { class: 'muted small' }, 'Não foi possível carregar os extratos de combustível.')); });
  return sec;
}
const MONTHS_SHORT = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
const monthShort = (d) => MONTHS_SHORT[d.getMonth()];
/** A mesma data um mês antes (dia limitado ao fim do mês: 31/03 → 28/02). */
const monthBack = (d) => { const y = d.getFullYear(), m = d.getMonth() - 1, last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(d.getDate(), last), d.getHours(), d.getMinutes(), d.getSeconds()); };
/** Período atual vs o período anterior do mesmo tamanho: até um mês → o mesmo período no mês anterior; N meses fechados → os N meses antes;
 *  «Este ano» → o mesmo troço do ano passado; outros períodos longos → o mesmo número de dias antes. Sem dados completos o cartão não mostra a variação. */
async function fvCompare(from, to) {
  const whole = from.getDate() === 1 && from.getHours() === 0 && to.getDate() === 1 && to.getHours() === 0 && +to - +from > 27 * 864e5;
  const len = +to - +from;
  let pfrom, pto, lbl;
  if (whole) {
    const n = (to.getFullYear() * 12 + to.getMonth()) - (from.getFullYear() * 12 + from.getMonth());
    pfrom = new Date(from.getFullYear(), from.getMonth() - n, 1); pto = new Date(from);
    lbl = n === 1 ? monthShort(pfrom) : `${monthShort(pfrom)}–${monthShort(new Date(from.getFullYear(), from.getMonth() - 1, 1))}`;
  } else if (len <= 32 * 864e5) { pfrom = monthBack(from); pto = monthBack(to); lbl = monthShort(pfrom); }
  else if (mem.fvDays === 'a') { pfrom = new Date(from.getFullYear() - 1, 0, 1); pto = new Date(to.getFullYear() - 1, to.getMonth(), to.getDate(), to.getHours(), to.getMinutes()); lbl = String(from.getFullYear() - 1); }
  else { pfrom = new Date(+from - len); pto = new Date(from); lbl = 'período anterior'; }
  try { const r = await api('GET', `/api/frota/comparar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}&pfrom=${encodeURIComponent(pfrom.toISOString())}&pto=${encodeURIComponent(pto.toISOString())}`); r.lbl = lbl; return r; }
  catch { return null; }
}
/** Contagens dos alertas ligados (pede quilometragem e combustível se ainda não estiverem em memória). */
async function fvAlertSummary(d, stopped, from, to) {
  const fk = fvKey(from, to);
  const [k, f] = await Promise.all([
    kmCache && !kmCache.data.tripsPending ? kmCache.data : api('GET', '/api/frota/km').then((x) => { if (!x.tripsPending) kmCache = { at: Date.now(), data: x }; return x; }).catch(() => null),
    fuCache?.key === fk ? fuCache.data : fuelFetch(from, to).then((x) => { fuCache = { key: fk, data: x }; return x; }).catch(() => null)]);
  fvBadges();
  return fvAlertCounts(d, k, f).map((c) => [c.sec, c.n ?? '—', c.label, c.sub, 'bad']);
}

/** Alertas: caixa única com os tipos ligados em Configurações › Alertas. */
function fvAlertas(pane, d, V, NC, stopped, from, to) {
  const box = h('div', h('p', { class: 'muted' }, 'A juntar os alertas…'));
  pane.append(box);
  (async () => {
    await fvAlertSummary(d, stopped, from, to);
    if (!box.isConnected) return;
    const k = kmCache?.data, f = fuNow(), counts = fvAlertCounts(d, k, f);
    const sec = (c, content) => h('details', { class: 'panel fold fvalert' }, // recolhido por defeito; abre ao clicar
      h('summary', h('b', c.label), h('span', { class: 'fvcol-n' }, chip(c.n ? 'bad' : '', String(c.n ?? '—'))), h('span', { class: 'small muted fvcol-sub' }, c.sub), h('a', { class: 'small', href: `#/rastreioviaturas/${c.sec}`, onclick: (e) => e.stopPropagation() }, 'Abrir →')), content);
    const veh = (v) => h('td', h('b', v.plate), h('div', { class: 'muted small' }, v.model || ''));
    const vtable = (cols, list, cells) => (list?.length ? table(['Viatura', ...cols], list.slice(0, 30).map((v) => h('tr', { class: 'link', onclick: () => fvOpenRoute(v.plate) }, veh(v), ...cells(v)))) : h('p', { class: 'muted small' }, 'Nenhuma.'));
    const content = {
      combustivel: () => { const rows = f ? f.rows.filter((r) => r.status === 'alerta').sort((a, b) => (a.at < b.at ? 1 : -1)) : []; return h('div',
        f?.sensors?.length ? h('p', { class: 'small' }, chip('warn', 'centralina não deteta'), ' ', f.sensors.map((s) => s.plate).join(', ')) : null,
        rows.length ? table(['Data', 'Viatura', { t: 'Extrato (L)', n: true }, { t: 'Cartrack (L)', n: true }, 'Motivo'], rows.slice(0, 15).map((r) => h('tr',
          td(fleetWhen(new Date(r.at))), h('td', h('b', r.plate ?? r.label), h('div', { class: 'muted small' }, r.model || '')), td(num(r.litres, 1), true), td(r.detected == null ? '—' : num(r.detected, 1), true),
          h('td', r.reasons.map((x) => chip('bad', FU_REASON[x] ?? x)))))) : h('p', { class: 'muted small' }, f ? 'Sem alertas de combustível neste período.' : 'Sem extrato importado para este período.'),
        rows.length > 15 ? h('p', { class: 'small muted' }, `+${rows.length - 15} — ver todos em Combustível.`) : null); },
      quilometragem: () => (k?.alerts?.length
        ? table(['Viatura', 'Regra', { t: 'Km na janela', n: true }, { t: 'Km/dia', n: true }], k.alerts.map((a) => h('tr',
          h('td', h('b', a.plate), h('div', { class: 'muted small' }, a.model || '')), td(ruleLabel({ km: a.limit, days: a.days })), td(num(a.km, 0), true), td(num(a.perDay, 0), true))))
        : h('p', { class: 'muted small' }, k?.rules?.some((r) => r.active) ? 'Nenhuma viatura acima dos limites.' : 'Sem regras ativas — crie-as em Configurações.')),
      parada: (c) => vtable(['Parada há', 'Estado'], c.list, (v) => [td(hoursLabel(v.stoppedH)), h('td', v.silentH != null && v.silentH > (d.silentLimitH ?? d.stopH) ? chip('bad', `sem sinal há ${hoursLabel(v.silentH)}`) : chip('', 'com sinal'))]),
      sem_sinal: (c) => vtable(['Sem sinal há', 'Onde estava'], c.list, (v) => [td(hoursLabel(v.silentH)), h('td', { class: 'small' }, v.addr || '—')]),
      velocidade: (c) => vtable([{ t: 'Pico', n: true }, { t: 'Acima do limite', n: true }], c.list, (v) => [h('td', { class: `n${speedCls(v.max)}` }, `${v.max} km/h`), td(v.overPct == null ? '—' : `${fmt1(v.overPct)}%`, true)]),
      acima_limite: (c) => vtable([{ t: 'Acima do limite', n: true }, { t: 'Km', n: true }, { t: 'Pico', n: true }], c.list, (v) => [td(`${fmt1(v.overPct)}%`, true), td(num(v.km, 0), true), h('td', { class: `n${speedCls(v.max)}` }, v.max == null ? '—' : `${v.max} km/h`)]),
      sem_cartao: (c) => vtable([{ t: 'Viagens sem motorista', n: true }, { t: 'Km', n: true }], c.list, (v) => [td(String(v.noCard), true), td(num(v.noCardKm ?? 0, 0), true)]),
      fora_horas: (c) => {
        if (!c.list?.length) return h('p', { class: 'muted small' }, 'Nenhuma.');
        const trips = (d.offTrips?.trips ?? []).filter((t) => t.w?.includes(c.win));
        const rows = c.list.slice(0, 30).flatMap((v) => {
          const mine = trips.filter((t) => t.plate === v.plate);
          const more = h('tr', { class: 'fvmore fvoff', hidden: '' }, h('td', { colspan: 4 }, mine.length ? table(['Início', 'Fim', { t: 'Km', n: true }, 'Motorista', 'De → Para', ''], mine.map((t) => h('tr',
            h('td', h('b', WD_LONG[new Date(t.start).getDay()]), ' ', fleetWhen(new Date(t.start))), td(t.end ? hhmm(t.end) : '—'), td(num(t.km, 1), true), td(t.driver || 'sem cartão'),
            h('td', { class: 'small addr' }, `${shortAddr(t.from)} → ${shortAddr(t.to)}`),
            h('td', h('button', { class: 'btn sm', type: 'button', onclick: () => fvOpenRoute(v.plate, isoDay(new Date(t.start))) }, 'Rota'))))) : h('p', { class: 'muted small' }, 'Viagens não disponíveis (período com demasiadas viagens).')));
          const caret = h('span', { class: 'muted', 'aria-hidden': 'true' }, '▸');
          const tr = h('tr', { class: 'link', tabIndex: 0, title: 'Ver as viagens fora de horas', onclick: () => { more.hidden = !more.hidden; caret.textContent = more.hidden ? '▸' : '▾'; } },
            h('td', caret, ' ', h('b', v.plate), h('div', { class: 'muted small' }, v.model || '')), td(String(v.offW[c.win][0]), true), td(num(v.offW[c.win][1], 0), true),
            h('td', h('button', { class: 'btn sm ghost', type: 'button', onclick: (e) => { e.stopPropagation(); fvOpenRoute(v.plate); } }, 'Rota')));
          return [tr, more];
        });
        return h('div', table(['Viatura', { t: 'Viagens', n: true }, { t: 'Km', n: true }, ''], rows),
          (d.offTrips?.trips?.length ?? 0) < (d.offTrips?.total ?? 0) ? h('p', { class: 'small muted' }, `Mostram-se as ${d.offTrips.trips.length} viagens fora de horas mais recentes de ${d.offTrips.total}.`) : null);
      },
    };
    box.replaceChildren(
      h('div', { class: 'kpis' }, ...counts.filter((c) => c.key !== 'sem_sinal').map((c) => { const el = kpi(c.label, String(c.n ?? '—'), c.sub, c.n ? 'bad' : ''); el.classList.add('link'); el.tabIndex = 0; el.onclick = () => fvGo(c.sec); return el; })),
      ...counts.map((c) => sec(c, content[c.key](c))),
      counts.length ? null : h('p', { class: 'muted' }, 'Nenhum tipo de alerta ligado. Ligue-os em Configurações › Alertas.'),
      h('p', { class: 'small muted' }, h('a', { href: '#/rastreioviaturas/configuracoes' }, 'Configurar que alertas aparecem e os seus limites →')));
  })();
}

/** Configurações › Alertas: catálogo com ligar/desligar e limites de cada tipo (grava ao alterar). */
/** Editor dos alertas «fora de horas»: uma linha por alerta com nome, 7 botões de dia e das/às; + Adicionar. Grava a cada alteração. */
function winEditor(list, save) {
  let W = (list ?? []).map((w) => ({ ...w, days: [...w.days] }));
  const box = h('div', { class: 'fvwin' });
  const draw = () => {
    box.replaceChildren(...W.map((w, i) => {
      const name = h('input', { type: 'text', value: w.name ?? '', placeholder: `Alerta ${i + 1} (nome opcional)`, maxlength: 40, 'aria-label': 'Nome do alerta', onchange: (e) => { e.stopPropagation(); w.name = name.value; save(); } });
      const days = h('span', { class: 'fvdays', role: 'group', 'aria-label': 'Dias' }, ...WD_TXT.slice(1).map((lbl, k) => {
        const dd = k + 1, b = h('button', { type: 'button', class: `fvday${w.days.includes(dd) ? ' on' : ''}`, 'aria-pressed': String(w.days.includes(dd)), onclick: () => {
          if (w.days.includes(dd) && w.days.length === 1) return; // pelo menos um dia
          w.days = w.days.includes(dd) ? w.days.filter((x) => x !== dd) : [...w.days, dd].sort((a, b) => a - b);
          b.classList.toggle('on'); b.setAttribute('aria-pressed', String(w.days.includes(dd))); sum.textContent = winText(w); save();
        } }, lbl);
        return b;
      }));
      const tm = (k, lbl) => h('input', { type: 'time', value: w[k], 'aria-label': lbl, onchange: (e) => { e.stopPropagation(); if (!e.target.value) return; w[k] = e.target.value; sum.textContent = winText(w); save(); } });
      const sum = h('span', { class: 'small muted' }, winText(w));
      return h('div', { class: 'fvwinrow' }, name, days, h('span', { class: 'small' }, tm('from', 'Das'), ' → ', tm('to', 'Às')), sum,
        h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Apagar este alerta', title: 'Apagar este alerta', onclick: () => { W.splice(i, 1); draw(); save(); } }, '✕'));
    }), h('button', { type: 'button', class: 'btn sm', onclick: () => { W.push({ name: '', days: [6, 7], from: '00:00', to: '03:00' }); draw(); save(); } }, '+ Adicionar alerta'));
  };
  draw();
  return { el: box, value: () => W.map((w) => ({ name: w.name ?? '', days: w.days, from: w.from, to: w.to })) };
}
function alertCatalogSection(onChange) {
  const box = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  const FIELDS = { kmh: ['km/h', 'number'], pct: ['%', 'number'], minKm: ['km mínimos', 'number'], h: ['horas', 'number'], n: ['viagens', 'number'], from: ['das', 'time'], to: ['às', 'time'], weekend: ['fins de semana', 'checkbox'], overPct: ['% litros a mais', 'number'], matchH: ['h janela', 'number'], sensorPct: ['% centralina', 'number'] };
  const draw = async () => {
    let r;
    try { r = await api('GET', '/api/frota/alertas/config'); } catch (e) { box.replaceChildren(alert('bad', e.message)); return; }
    box.replaceChildren(
      h('p', { class: 'muted small' }, 'Ligue os alertas que quer acompanhar e ajuste os limites. Os ligados aparecem em «Alertas» e contam no número da lateral. Grava ao alterar.'),
      h('div', { class: 'fvcat' }, Object.values(r.types).map((t) => {
        const out = h('span', { class: 'small', 'aria-live': 'polite' });
        const on = h('input', { type: 'checkbox', checked: t.on, 'aria-label': `Ligar «${t.label}»` });
        let winEd = null;
        const inputs = Object.entries(t.params).map(([p, v]) => {
          if (p === 'windows') { winEd = winEditor(v, () => save()); return winEd.el; }
          const [lbl, type] = FIELDS[p] ?? [p, 'number'];
          const i = h('input', type === 'checkbox' ? { type, checked: !!v, 'data-p': p } : { type, value: v, 'data-p': p, style: type === 'number' ? 'width:90px' : '' });
          return h('label', { class: 'small' }, type === 'checkbox' ? [i, ` ${lbl}`] : [i, ` ${lbl}`]);
        });
        const save = async () => {
          const params = {};
          for (const i of row.querySelectorAll('input[data-p]')) params[i.dataset.p] = i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value;
          if (winEd) params.windows = winEd.value();
          try { await api('POST', '/api/frota/alertas/config', { key: t.key, on: on.checked, params }); out.textContent = 'Guardado'; out.className = 'small ok-t'; fvCache = null; onChange?.(); setTimeout(() => { out.textContent = ''; }, 2000); }
          catch (e) { out.textContent = e.message; out.className = 'small bad-t'; }
        };
        const row = h('div', { class: `fvcatrow${t.on ? '' : ' off'}`, onchange: () => { row.classList.toggle('off', !on.checked); save(); } },
          h('label', { class: 'fvcatname' }, on, ' ', h('b', t.label)),
          h('div', { class: 'fvcatpar' }, ...inputs, out),
          h('div', { class: 'small muted' }, t.help, t.by ? ` · alterado por ${t.by}` : ''));
        return row;
      })));
  };
  draw();
  return box;
}

const fxRoutes = new Map(); // id da viagem → pontos da rota (já pedidos nesta sessão)
const CT_NAME = { PT: 'Portugal', ES: 'Espanha', FR: 'França', AD: 'Andorra' };
const ctName = (c) => CT_NAME[c] ?? c;
const fuelCountry = (s) => { const x = String(s ?? '').toUpperCase(); return x.startsWith('PORT') ? 'PT' : /^(ESP|SPA)/.test(x) ? 'ES' : x.startsWith('FR') ? 'FR' : x.startsWith('AND') ? 'AD' : null; };
/** Fronteiras: viagens que mudam de país (PT⇄ES e também França, Andorra…). Visão geral: cartões, ocorrências fora de PT/ES, mapa, passagens por sentido e últimas viagens. */
function fvFronteiras(pane, V, from, to) {
  const box = h('div', h('p', { class: 'muted' }, 'A procurar viagens entre países…'));
  pane.append(box);
  mem.fxSel ??= 'all';
  (async () => {
    let r, f = null;
    try {
      r = await api('GET', `/api/frota/fronteiras?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
      const key = fvKey(from, to);
      if (fuCache?.key === key) f = fuCache.data; else { try { f = await fuelFetch(from, to); fuCache = { key, data: f }; } catch { f = null; } }
    } catch (e) { box.replaceChildren(alert('bad', e.message)); return; }
    if (!box.isConnected) return;
    const C = r.crossings, vBy = new Map(V.map((v) => [v.plate, v]));
    const abroad = (t) => ![t.o, t.d].every((c) => c === 'PT' || c === 'ES');
    const pairs = new Map(); for (const t of C) { const k = `${t.o}>${t.d}`; pairs.set(k, (pairs.get(k) ?? 0) + 1); }
    const estL = (t) => { const l = vBy.get(t.plate)?.l100; return l ? (t.km * l) / 100 : null; };
    const R = f?.rows ?? [], pL = R.reduce((a, x) => a + (x.litres ?? 0), 0), pE = R.reduce((a, x) => a + (x.amount ?? 0), 0), price = pL ? pE / pL : null;
    const dur = (t) => { if (!t.end) return 'em curso'; const m = Math.round((+new Date(t.end) - +new Date(t.start)) / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
    const when = (t) => `${WD_LONG[new Date(t.start).getDay()].slice(0, 3)} ${fleetWhen(new Date(t.start))}`;
    const cc = (c) => h('span', { class: `fxcc fx-${c.length === 2 ? c : 'xx'}` }, c.length === 2 ? c : c.slice(0, 2).toUpperCase());
    let showAll = false;
    const draw = () => {
      const sel = mem.fxSel, list = sel === 'all' ? C : C.filter((t) => `${t.o}>${t.d}` === sel), [O, D] = sel === 'all' ? [null, null] : sel.split('>');
      const plates = new Set(list.map((t) => t.plate)), drivers = new Set(list.filter((t) => t.driver).map((t) => t.driver));
      const noDrv = list.filter((t) => !t.driver).length, km = list.reduce((a, t) => a + t.km, 0);
      const withL = list.filter((t) => estL(t) != null), litres = withL.reduce((a, t) => a + estL(t), 0);
      // abastecido no destino: com cartão, nessa viatura, no país de destino, até 48 h depois da chegada (ou antes, se voltar a mudar de país)
      const nextCross = (t) => { const n = C.filter((x) => x.plate === t.plate && x.start > t.start).map((x) => x.start).sort()[0], cap = new Date(+new Date(t.end ?? t.start) + 48 * 36e5).toISOString(); return n && n < cap ? n : cap; };
      const dest = f ? R.filter((x) => x.plate && plates.has(x.plate) && list.some((t) => t.plate === x.plate && fuelCountry(x.country) === t.d && x.at >= (t.end ?? t.start) && x.at < nextCross(t))) : [];
      const dL = dest.reduce((a, x) => a + x.litres, 0), dE = dest.reduce((a, x) => a + (x.amount ?? 0), 0);
      const occ = C.filter(abroad);
      const go = (k) => { mem.fxSel = k; remember(); showAll = false; draw(); };
      const swap = O ? h('button', { class: 'btn sm', type: 'button', title: 'Trocar o sentido', onclick: () => go(`${D}>${O}`) }, icon('swap'), ' Trocar sentido') : null;
      // passagens por sentido (fixos PT⇄ES, ES⇄FR, ES⇄AD + os que houver)
      const keys = [...new Set(['PT>ES', 'ES>PT', 'ES>FR', 'FR>ES', 'ES>AD', 'AD>ES', ...pairs.keys()])];
      const passRow = (k, label, n, bad) => h('button', { type: 'button', class: `fxrow${sel === k ? ' on' : ''}${n ? '' : ' zero'}${bad && n ? ' bad' : ''}`, 'aria-pressed': String(sel === k), onclick: () => go(k) }, label, h('b', String(n)));
      const mapEl = h('div', { class: 'fxmap', role: 'img', 'aria-label': 'Mapa das viagens entre países' });
      const shown = showAll ? list : list.slice(0, 15);
      box.replaceChildren(
        h('div', { class: 'kpis fxkpis' },
          kpi('Travessias', String(list.length), O ? `${ctName(O)} → ${ctName(D)}` : 'todos os sentidos'),
          kpi('Viaturas', String(plates.size), 'diferentes'),
          kpi('Condutores', String(drivers.size), noDrv ? `+ ${noDrv} viage${noDrv === 1 ? 'm' : 'ns'} sem cartão` : 'com cartão de condutor', noDrv ? 'warn' : ''),
          kpi('Fora de Portugal e Espanha', String(occ.length), occ.length ? 'por verificar' : 'nenhuma viagem', occ.length ? 'bad' : ''),
          kpi('Quilómetros', num(km, 0), list.length ? `${num(km / list.length, 0)} km por viagem` : ''),
          kpi('Combustível (≈)', withL.length ? `${num(litres, 0)} L` : '—', [withL.length && price ? `≈ ${eur(litres * price, 0)}` : null, f ? `abastecido no destino ${num(dL, 0)} L · ${eur(dE, 0)}` : 'sem extrato deste período'].filter(Boolean).join(' · '))),
        ...occ.slice(0, 3).map((t) => h('div', { class: 'fxocc', role: 'note' }, h('span', { class: 'fxocc-i', 'aria-hidden': 'true' }, '⚠'),
          h('div', h('b', `${ctName(abroad({ o: t.o, d: 'PT' }) ? t.o : t.d)} · viagem fora de Portugal e Espanha`), h('div', { class: 'small muted' }, `${t.plate} · ${t.driver || 'sem cartão'} · ${when(t)}–${t.end ? hhmm(t.end) : '…'} · ${ctName(t.o)} → ${ctName(t.d)}`)),
          h('button', { class: 'btn sm', type: 'button', onclick: () => fvOpenRoute(t.plate, isoDay(new Date(t.start))) }, 'Ver rota'))),
        occ.length > 3 ? h('p', { class: 'small muted' }, `+${occ.length - 3} viagens fora de Portugal e Espanha — escolha o sentido à direita.`) : null,
        h('div', { class: 'fxgrid' },
          h('div', { class: 'panel fxmapbox' }, mapEl),
          h('div', { class: 'panel fxpass' }, h('div', { class: 'fxpass-hd' }, h('h3', 'Passagens por fronteira'), swap),
            passRow('all', h('span', 'Todos os sentidos'), C.length, false),
            ...keys.map((k) => { const [a, b] = k.split('>'); return passRow(k, h('span', cc(a), ` ${ctName(a)} → ${ctName(b)} `), pairs.get(k) ?? 0, abroad({ o: a, d: b })); }))),
        h('div', { class: 'panel' }, h('div', { class: 'fxpass-hd' }, h('h3', sel === 'all' ? 'Últimas viagens' : `Últimas viagens · ${ctName(O)} → ${ctName(D)}`),
          list.length > 15 ? h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { showAll = !showAll; draw(); } }, showAll ? 'Ver só as últimas 15' : `Ver todas (${list.length})`) : null),
          list.length ? h('div', { class: 'futbl' }, table(['Data', 'Matrícula', 'Condutor', 'Percurso', 'Duração', { t: 'Km', n: true }, { t: '≈ L', n: true }, ''], shown.map((t) => h('tr', { class: abroad(t) ? 'fxbadrow' : '' },
            td(when(t)), h('td', h('b', t.plate), h('div', { class: 'muted small' }, vBy.get(t.plate)?.model || '')), td(t.driver || 'sem cartão'),
            h('td', h('b', `${ctName(t.o)} → ${ctName(t.d)}`), h('div', { class: 'small muted addr' }, `${shortAddr(t.from)} → ${shortAddr(t.to)}`)),
            h('td', { style: 'white-space:nowrap' }, dur(t)), td(num(t.km, 0), true), td(estL(t) == null ? '—' : num(estL(t), 0), true),
            h('td', h('button', { class: 'btn sm', type: 'button', onclick: () => fvOpenRoute(t.plate, isoDay(new Date(t.start))) }, 'Rota'))))))
            : h('p', { class: 'muted' }, sel === 'all' ? 'Nenhuma viagem entre países neste período.' : `Nenhuma viagem de ${ctName(O)} para ${ctName(D)} neste período.`)),
        h('p', { class: 'small muted' }, 'Conta cada viagem da Cartrack em que o país de partida é diferente do de chegada (pela morada). No mapa aparece o percurso real de cada viagem (pontos GPS da Cartrack; na primeira vez são copiados e ficam guardados). «≈ L» = km × consumo médio da viatura; o custo estimado usa o preço médio por litro dos extratos do período. «Abastecido no destino» = pago com cartão dessa viatura no país de chegada nas 48 h seguintes (ou até voltar a mudar de país).'));
      // mapa: rota verdadeira de cada viagem (pontos GPS da Cartrack, copiados uma vez e guardados); vermelho = fora de PT/ES
      requestAnimationFrame(() => {
        if (!mapEl.isConnected) return;
        seaFilter(); mapEl.classList.add('soft'); // mesmas cores do Mapa operacional
        const m = makeMap(mapEl, [40.3, -4], 5), bounds = [];
        const note = h('div', { class: 'fxmapnote small' });
        mapEl.append(note);
        const drawOne = (t) => {
          const pts = fxRoutes.get(t.id); if (!pts?.length) return;
          const col = abroad(t) ? '#dc2626' : '#0f766e';
          L.polyline(pts, { color: col, weight: 3, opacity: 0.8 }).bindTooltip(`${t.plate} · ${ctName(t.o)} → ${ctName(t.d)} · ${when(t)}`, { sticky: true }).addTo(m);
          L.circleMarker(pts[0], { radius: 4, color: col, weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(m);
          L.circleMarker(pts.at(-1), { radius: 5, color: col, weight: 2, fillColor: col, fillOpacity: 1 }).addTo(m);
          bounds.push(pts[0], pts.at(-1));
        };
        list.forEach(drawOne);
        let fitted = false;
        if (bounds.length) { m.fitBounds(bounds, { padding: [24, 24], maxZoom: 8 }); fitted = true; }
        const want = list.filter((t) => !fxRoutes.has(t.id)).map((t) => t.id);
        const total = list.length, done = () => list.filter((t) => fxRoutes.has(t.id)).length;
        const upd = () => { note.textContent = done() < total ? `Rotas: ${done()} de ${total} — a copiar da Cartrack (só da primeira vez)…` : ''; note.hidden = done() >= total; };
        upd();
        (async () => {
          let queue = want.slice();
          while (queue.length && mapEl.isConnected) {
            const part = queue.slice(0, 20);
            let x; try { x = await api('GET', `/api/frota/fronteiras/rotas?ids=${part.join(',')}`); } catch (e) { note.textContent = `Rotas: ${e.message}`; return; }
            for (const [id, pts] of Object.entries(x.routes)) fxRoutes.set(Number(id), pts);
            if (!mapEl.isConnected) return;
            for (const t of list) if (part.includes(t.id) && x.routes[t.id]) drawOne(t);
            if (bounds.length && (!fitted || !queue.slice(20).length)) { m.fitBounds(bounds, { padding: [24, 24], maxZoom: 8 }); fitted = true; }
            queue = [...x.pending, ...queue.slice(20)];
            upd();
          }
        })();
      });
    };
    draw();
  })();
}

/** Rotas: escolher viatura (pesquisa por matrícula/modelo) e ver o percurso por dia, semana ou período. */
function fvRotas(pane, V, from, to) {
  const box = h('div');
  const opts = V.slice().sort((a, b) => a.plate.localeCompare(b.plate));
  const pick = h('select', { 'aria-label': 'Viatura', style: 'min-width:260px', onchange: () => show() });
  const fill = (q = '') => {
    const k = plain(q).replace(/[\s-]/g, ''), cur = pick.value || mem.fvRoute?.plate || '';
    const list = opts.filter((v) => !k || plain(`${v.plate} ${v.model}`).replace(/[\s-]/g, '').includes(k));
    pick.replaceChildren(h('option', { value: '' }, list.length ? 'Escolher viatura…' : 'Nenhuma viatura encontrada'),
      ...list.map((v) => h('option', { value: v.plate, selected: v.plate === cur || (list.length === 1 && !!k) }, v.model ? `${v.plate} · ${v.model}` : v.plate)));
  };
  const find = h('input', { type: 'search', placeholder: 'Pesquisar matrícula ou modelo', 'aria-label': 'Pesquisar viatura', style: 'width:240px', oninput: (e) => { fill(e.target.value); if (pick.value) show(); } });
  const show = () => {
    const v = V.find((x) => x.plate === pick.value);
    if (!v) { box.replaceChildren(h('p', { class: 'muted' }, 'Escolha uma viatura para ver a rota.')); return; }
    const day = mem.fvRoute?.plate === v.plate ? mem.fvRoute.day : null;
    mem.fvRoute = { plate: v.plate, day }; remember();
    fleetRoute(box, v, day, from, to);
  };
  fill();
  pane.append(h('div', { class: 'toolbar' }, find, pick), box);
  setTimeout(show, 0);
}

// ---------- Combustível (separador do Rastreio): extrato Cepsa/Moeve × abastecimentos da centralina Cartrack ----------
const FU_REASON = {
  sem_abastecimento: 'Pago sem abastecimento detetado na viatura',
  litros_a_mais: 'Litros a mais do que a centralina detetou',
  acima_deposito: 'Mais litros do que cabem no depósito',
  combustivel_errado: 'Combustível diferente do habitual',
};
const FU_STATUS = { ok: ['', 'confere'], alerta: ['bad', 'alerta'], pequeno: ['', 'pequeno (< 8 L)'], sem_cartrack: ['s', 'sem Cartrack'], por_associar: ['warn', 'por associar'], sem_carro: ['s', 'sem carro'], so_pessoa: ['s', 'só pessoa'], adblue: ['s', 'AdBlue'], sensor: ['warn', 'centralina não deteta'] };
const FU_KIND = { matricula: 'Com matrícula', generico: 'Genérico', administrativo: 'Administrativo' };
const FU_FUEL = { gasoleo: 'gasóleo', gasolina: 'gasolina', eletrico: 'elétrico' };
const FU_TYPE = { gasoleo: 'Gasóleo', gasolina: 'Gasolina', eletrico: 'Elétrico' };
let fuCache = null; // { key, data }
/** Relatório de combustível do período (sem extrato desse período fica vazio e o aviso «Falta informação» diz o que falta). */
async function fuelFetch(from, to) {
  const q = (a, b) => api('GET', `/api/frota/combustivel?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`);
  return q(from.toISOString(), to.toISOString());
}
const fileToB64 = (f) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => ko(new Error('Não foi possível ler o ficheiro.')); r.readAsDataURL(f); });

/** Relatório para PDF (imprimir → «Guardar como PDF»): viaturas que não coincidem com o cartão segundo o escritório, e cartões sem viatura. */
function fuelPdfReport(d, R, cardName) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const n0 = (v) => num(v, 0), e0 = (v) => eur(v, 0);
  const day = (iso) => dateLabel(String(iso).slice(0, 10));
  const fromD = d.from, toD = new Date(+new Date(d.to) - 1).toISOString();
  const period = `${day(fromD)} a ${day(toD)}`;
  const appTxt = (a) => (a.source === 'varias' ? 'O escritório tem este cartão em várias viaturas' : a.source === 'associado' ? `Associado na app a ${esc(a.plate)}` : a.source === 'cartao' ? `O cartão tem a matrícula ${esc(a.plate)}` : `Os abastecimentos coincidem com ${esc(a.plate)} (Cartrack)`);
  // lista 1: o escritório diz «cartão X na viatura Y», a app indica outra coisa
  const l1 = (d.officeMismatch ?? []).slice().sort((a, b) => a.office.plate.localeCompare(b.office.plate));
  // lista 2: cartões com abastecimentos no período sem viatura (nem na folha do escritório nem associados na app)
  const sug = new Map((d.suggestions ?? []).filter((s) => s.plate).map((s) => [s.label, s]));
  const g = new Map();
  for (const r of R.filter((x) => x.status === 'por_associar' && !d.officeByLabel?.[x.label])) {
    const e = g.get(r.label) ?? { label: r.label, kind: r.kind, n: 0, l: 0, eur: 0, first: r.at, last: r.at };
    e.n++; e.l += r.litres; e.eur += r.amount; if (r.at < e.first) e.first = r.at; if (r.at > e.last) e.last = r.at; g.set(r.label, e);
  }
  const l2 = [...g.values()].sort((a, b) => b.l - a.l);
  // lista 3: o escritório indica a viatura, mas a app não tem como confirmar (cartão por associar, sem sugestão da Cartrack). Administrativos ficam de fora (resolvem-se à mão).
  const g3 = new Map(), inL1 = new Set(l1.map((x) => x.label));
  for (const r of R.filter((x) => x.status === 'por_associar' && x.kind !== 'administrativo' && d.officeByLabel?.[x.label] && !inL1.has(x.label))) {
    const e = g3.get(r.label) ?? { label: r.label, office: d.officeByLabel[r.label], n: 0, l: 0, eur: 0 }; e.n++; e.l += r.litres; e.eur += r.amount; g3.set(r.label, e);
  }
  const l3 = [...g3.values()].sort((a, b) => a.office.plate.localeCompare(b.office.plate));
  const kindTxt = { generico: 'Genérico', administrativo: 'Administrativo', matricula: 'Com matrícula' };
  const now = new Date();
  const html = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><title>Fonsat — Cartões de combustível × viaturas — ${esc(period)}</title>
<style>
@page{size:A4;margin:16mm 14mm 18mm}
@page{@bottom-right{content:"Página " counter(page) " de " counter(pages);font:9px system-ui,Segoe UI,Arial,sans-serif;color:#687684}}
*{box-sizing:border-box}
body{font:11px/1.45 system-ui,"Segoe UI",Arial,sans-serif;color:#17212b;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.top{display:flex;align-items:center;gap:14px;padding-bottom:12px;border-bottom:3px solid #0d857f}
.top img{width:54px;height:54px;border-radius:10px}
.brand{font-size:20px;font-weight:800;letter-spacing:.3px}.brand small{display:block;font-size:10px;font-weight:500;color:#687684;letter-spacing:0}
.meta{margin-left:auto;text-align:right;color:#687684;font-size:10px}
h1{font-size:18px;margin:16px 0 2px}.sub{color:#687684;margin:0 0 12px}
.kpis{display:flex;gap:10px;margin:10px 0 18px}
.kpi{flex:1;border:1px solid #e3e8ed;border-radius:10px;padding:10px 12px;background:#f8fafb}
.kpi b{display:block;font-size:22px;line-height:1.1}.kpi.bad b{color:#d64545}.kpi.warn b{color:#c27c00}
h2{font-size:13px;margin:18px 0 4px;padding:6px 10px;border-radius:8px;background:#e1f2f0;color:#0b6b66}
h2,p.note{break-after:avoid;page-break-after:avoid}
h2.warn{background:#fff3dc;color:#8a5800}
.note{color:#687684;margin:4px 0 8px}
table{width:100%;border-collapse:collapse;page-break-inside:auto}
th{text-align:left;font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:#687684;border-bottom:1.5px solid #cfd8df;padding:6px 6px}
td{padding:7px 6px;border-bottom:1px solid #e3e8ed;vertical-align:top}
tr{page-break-inside:avoid}tbody tr:nth-child(even) td{background:#fafbfc}
td.n,th.n{text-align:right;white-space:nowrap}
.pl{font-weight:700;font-size:12px}.m{color:#687684;font-size:10px}
.msg{font-weight:600}.msg .x{color:#d64545}
.empty{padding:14px;border:1px dashed #cfd8df;border-radius:10px;color:#687684;text-align:center}
.foot{margin-top:22px;padding-top:8px;border-top:1px solid #e3e8ed;color:#687684;font-size:9px;display:flex;justify-content:space-between}
.bar{position:sticky;top:0;background:#17212b;color:#fff;padding:10px 14px;display:flex;gap:10px;align-items:center;font:13px system-ui,Segoe UI,Arial,sans-serif}
.bar button{font:inherit;padding:6px 12px;border-radius:8px;border:0;background:#35b3aa;color:#05201d;font-weight:700;cursor:pointer}
.page{padding:18px 22px;max-width:900px;margin:0 auto}
@media print{.bar{display:none}.page{padding:0;max-width:none}}
</style></head><body>
<div class="bar">Relatório pronto. Na janela de impressão escolha «Guardar como PDF». <button type="button">Imprimir / Guardar PDF</button></div>
<div class="page">
<div class="top"><img src="${location.origin}/logo.jpg" alt=""><div class="brand">Fonsat<small>Rastreio de viaturas · Combustível</small></div>
<div class="meta">Emitido em ${esc(now.toLocaleDateString('pt-PT'))} às ${esc(now.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }))}<br>por ${esc(user?.name ?? '')}</div></div>
<h1>Cartões de combustível × viaturas</h1>
<p class="sub">Período dos extratos: <b>${esc(period)}</b>${d.office ? ` · Controlo do escritório: folha «${esc(d.office.sheet)}» importada em ${esc(day(d.office.at))}` : ' · Ainda sem controlo do escritório importado'}</p>
<div class="kpis">
<div class="kpi bad"><b>${l1.length}</b>viatura(s) não coincidem com o cartão indicado pelo escritório</div>
<div class="kpi warn"><b>${l2.length}</b>cartão(ões) com abastecimentos sem nenhuma viatura</div>
<div class="kpi"><b>${l3.length}</b>indicado(s) pelo escritório sem confirmação da app</div>
<div class="kpi"><b>${n0(l2.reduce((s, x) => s + x.l, 0))} L</b>${e0(l2.reduce((s, x) => s + x.eur, 0))} abastecidos com cartões sem viatura</div>
</div>
<h2>1. Esta viatura não coincide com este cartão de abastecimento</h2>
<p class="note">O controlo de frota do escritório indica o cartão nesta viatura, mas a app (associação, matrícula do cartão ou abastecimentos detetados pela Cartrack) indica outra.</p>
${l1.length ? `<table><thead><tr><th>Viatura (escritório)</th><th>Cartão de combustível</th><th>O que a app indica</th><th class="n">Abast.</th><th class="n">Litros</th></tr></thead><tbody>
${l1.map((x) => `<tr><td><div class="pl">${esc(x.office.plate)}</div><div class="m">${esc([x.office.brand, x.office.model].filter(Boolean).join(' '))}</div></td>
<td><div class="msg">${esc(cardName(x.label))} <span class="x">✕ não coincide</span></div></td><td>${appTxt(x.app)}</td><td class="n">${x.n}</td><td class="n">${n0(x.litres)}</td></tr>`).join('')}
</tbody></table>` : '<div class="empty">Nenhuma diferença: todas as viaturas coincidem com o cartão indicado pelo escritório.</div>'}
<h2 class="warn">2. Este cartão de abastecimento não coincide com nenhuma viatura</h2>
<p class="note">Cartões com abastecimentos no período que não estão no controlo do escritório nem associados a uma viatura na app. Falta indicar em que viatura estão.</p>
${l2.length ? `<table><thead><tr><th>Cartão de combustível</th><th>Tipo</th><th>Abastecimentos</th><th class="n">Litros</th><th class="n">Valor</th><th>Pista (Cartrack)</th></tr></thead><tbody>
${l2.map((x) => `<tr><td><div class="pl">${esc(cardName(x.label))}</div></td><td>${esc(kindTxt[x.kind] ?? x.kind)}</td><td>${x.n} · ${esc(day(x.first))}${x.first.slice(0, 10) !== x.last.slice(0, 10) ? ` a ${esc(day(x.last))}` : ''}</td>
<td class="n">${n0(x.l)}</td><td class="n">${e0(x.eur)}</td><td>${sug.get(x.label) ? `provável ${esc(sug.get(x.label).plate)} <span class="m">(${sug.get(x.label).hits} de ${sug.get(x.label).of})</span>` : '<span class="m">sem pista</span>'}</td></tr>`).join('')}
</tbody></table>` : '<div class="empty">Todos os cartões com abastecimentos têm viatura.</div>'}
<h2>3. O escritório indica a viatura, mas a app não consegue confirmar</h2>
<p class="note">Cartões que o controlo do escritório põe numa viatura, mas sem abastecimentos detetados pela Cartrack que o confirmem (viatura sem rastreio, alugada ou centralina sem dados). Confirmar e associar.</p>
${l3.length ? `<table><thead><tr><th>Cartão de combustível</th><th>Viatura (escritório)</th><th class="n">Abast.</th><th class="n">Litros</th><th class="n">Valor</th></tr></thead><tbody>
${l3.map((x) => `<tr><td><div class="pl">${esc(cardName(x.label))}</div></td><td><div class="pl">${esc(x.office.plate)}</div><div class="m">${esc([x.office.brand, x.office.model].filter(Boolean).join(' '))}</div></td><td class="n">${x.n}</td><td class="n">${n0(x.l)}</td><td class="n">${e0(x.eur)}</td></tr>`).join('')}
</tbody></table>` : '<div class="empty">Nada por confirmar.</div>'}
<div class="foot"><span>Fonsat · Documento interno e confidencial</span><span>Gerado pela app de alojamentos e frota</span></div>
</div>
</body></html>`;
  const w = window.open('', '_blank');
  if (!w) { window.alert('O navegador bloqueou a janela do relatório. Permita janelas deste site e tente de novo.'); return; }
  w.document.open(); w.document.write(html); w.document.close();
  // a política de segurança (CSP) bloqueia scripts escritos na própria janela: o botão e a impressão automática ligam-se daqui
  const doPrint = () => { w.focus(); w.print(); };
  w.document.querySelector('.bar button').addEventListener('click', doPrint);
  const img = w.document.querySelector('img');
  if (img.complete) setTimeout(doPrint, 300); else { img.addEventListener('load', () => setTimeout(doPrint, 300)); img.addEventListener('error', () => setTimeout(doPrint, 300)); }
}

/** Controlo de frota do escritório (Excel «CONTROLE FROTA TARJETA»): compara com a app e associa o que coincide. Só master. */
const OFFICE_SEC = { particulares: 'Particulares (funcionários)', propria: 'Frota própria', alugada: 'Frota alugada', administracao: 'Administração', outra: '—' };
function officeImportDialog(linkTypes, done) {
  const file = h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'aria-label': 'Ficheiro do controlo de frota' });
  const out = h('div', { 'aria-live': 'polite' });
  const card = (l) => String(l ?? '').replace(/^(\d{6,})-(\d{4})$/, '$1 · …$2');
  const veh = (x) => h('td', h('b', x.plate || '—'), x.brand || x.model ? h('div', { class: 'muted small' }, [x.brand, x.model].filter(Boolean).join(' ')) : null);
  const appTxt = (a) => (!a ? '—' : a.source === 'varias' ? 'várias viaturas no escritório' : a.source === 'associado' ? `${a.plate} (associado)` : a.source === 'cartao' ? `${a.plate} (matrícula do cartão)` : `${a.plate} (sugestão · ${a.hits} de ${a.of})`);
  let b64 = null;
  const analyse = async () => {
    const f = file.files[0]; if (!f) return;
    out.replaceChildren(h('p', { class: 'muted' }, 'A comparar com os extratos e a Cartrack…'));
    let p;
    try { b64 = await fileToB64(f); p = await api('POST', '/api/frota/combustivel/escritorio/analisar', { file: b64 }); }
    catch (e) { out.replaceChildren(alert('bad', e.message)); return; }
    const toLink = p.items.filter((x) => x.action === 'associar'), clash = p.items.filter((x) => x.action === 'nao_coincide');
    const same = p.items.filter((x) => !['associar', 'nao_coincide'].includes(x.action));
    // sem Cartrack: o que «só a folha indica» pode afinal não coincidir → fica desmarcado
    const unsure = (x) => !!p.cartrack && !x.app && x.section !== 'particulares';
    const boxes = new Map(toLink.map((x) => [x.label, h('input', { type: 'checkbox', checked: !unsure(x), 'aria-label': `Associar ${x.label}` })]));
    const count = h('b'), upd = () => { count.textContent = String([...boxes.values()].filter((b) => b.checked).length); };
    for (const b of boxes.values()) b.addEventListener('change', upd); upd();
    const go = h('button', { class: 'btn pri', type: 'button', onclick: async () => {
      go.disabled = true;
      try {
        const r = await api('POST', '/api/frota/combustivel/escritorio/aplicar', { file: b64, labels: [...boxes].filter(([, b]) => b.checked).map(([l]) => l) });
        flash = { kind: p.cartrack ? 'warn' : 'ok', text: `Controlo de frota importado (folha «${r.sheet}»): ${r.linked} cartões associados${r.failed.length ? `, ${r.failed.length} com erro` : ''}. Os que não coincidem ficam em Combustível › Alertas.${p.cartrack ? ` A Cartrack não respondeu (motivo: ${p.cartrack.replace(/\.? Tente[^.]*\.$/, '').replace(/\.$/, '')}) — volte a importar o ficheiro mais tarde para completar a comparação.` : ''}`, at: Date.now() };
        d.close(); done();
      } catch (e) { go.disabled = false; out.prepend(alert('bad', e.message)); }
    } }, 'Associar ', count, ' e guardar a informação do escritório');
    const sec = (title, note, body, open = true) => h('details', { class: 'panel fold', open }, h('summary', title), note ? h('p', { class: 'muted small' }, note) : null, body);
    const nUnsure = toLink.filter(unsure).length;
    out.replaceChildren(
      p.cartrack ? alert('warn', h('span', h('b', 'A Cartrack não respondeu agora.'), h('div', { style: 'margin:4px 0' }, h('b', 'Motivo: '), p.cartrack), `Pode importar na mesma: a informação do escritório fica guardada, mas sem a Cartrack a app não tem todas as sugestões nem a lista completa da frota — alguns cartões podem aparecer como «só a folha indica» quando na verdade não coincidem, e viaturas da frota podem aparecer como alugadas.${nUnsure ? ` Por isso ${nUnsure} ${nUnsure === 1 ? 'cartão ficou desmarcado' : 'cartões ficaram desmarcados'}.` : ''} Para ter a comparação completa, volte a importar o mesmo ficheiro mais tarde.`)) : null,
      h('p', { class: 'small muted' }, `Folha usada: «${p.sheet}» (a mais recente do ficheiro).`),
      toLink.length ? sec(`Coincidem — vão ser associados (${toLink.length})`, 'A folha do escritório coincide com a sugestão da app, ou é a única informação (a app ainda não tinha sugestão). Veículos particulares ficam como «carro de funcionário» (sem rastreio). A associação vale desde o primeiro abastecimento do cartão. Desmarque o que não quiser associar.',
        table(['', 'Cartão', 'Viatura (escritório)', 'Como fica', 'Porquê'], toLink.map((x) => h('tr', h('td', boxes.get(x.label)), h('td', h('b', card(x.label)), h('div', { class: 'muted small' }, `${x.n} abast.`)), veh(x),
          h('td', { class: 'small' }, linkTypes[x.type] ?? x.type, h('div', { class: 'muted' }, `${OFFICE_SEC[x.section] ?? x.section} · desde ${dateLabel(x.since)}`)), h('td', { class: 'small', style: 'white-space:normal' }, x.why, x.app ? h('div', { class: 'muted' }, appTxt(x.app)) : null))))) : null,
      clash.length ? sec(`Não coincidem com a informação do escritório (${clash.length})`, 'Não são associados. Ficam como alerta em Combustível › Alertas até serem resolvidos (associar como o escritório ou corrigir a folha).',
        table(['Cartão', 'Escritório diz', 'Secção', 'A app diz', { t: 'Abastec.', n: true }], clash.map((x) => h('tr', h('td', h('b', card(x.label))), veh(x), td(OFFICE_SEC[x.section] ?? x.section), td(appTxt(x.app)), td(String(x.n), true))))) : null,
      p.admin.length ? sec(`Cartões administrativos (${p.admin.length}) — para resolver à mão`, 'Não são associados automaticamente. Use esta lista em Combustível › Administrativos (letra e associação de cada cartão).',
        table(['Cartão (escritório)', 'Final do n.º', 'Viatura (escritório)', 'Associação atual na app', { t: 'Abastec.', n: true }], p.admin.map((x) => h('tr', h('td', h('b', x.sheetCard)), td(x.last4 ? `…${x.last4}` : '—'), veh(x),
          td(x.current ? `${linkTypes[x.current.type] ?? x.current.type}${x.current.plate ? ` ${x.current.plate}` : ''}${x.current.person ? ` + ${x.current.person}` : ''}` : '—'), td(String(x.n), true))))) : null,
      p.missing.length ? sec(`Nos extratos mas não estão na folha (${p.missing.length})`, 'Cartões com abastecimentos que o escritório não tem registados: falta dizer em que viatura estão.',
        table(['Cartão', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, 'Sugestão da app'], p.missing.map((x) => h('tr', h('td', h('b', card(x.label))), td(String(x.n), true), td(num(x.litres, 0), true), td(x.app ? `${x.app.plate} (${x.app.hits} de ${x.app.of})` : '—'))))) : null,
      same.length ? sec(`Sem alteração (${same.length})`, 'Já associados à mesma viatura, cartões com a matrícula da própria viatura, linhas sem cartão ou sem viatura, e cartões sem abastecimentos nos extratos.',
        table(['Cartão', 'Viatura (escritório)', 'Situação'], same.map((x) => h('tr', h('td', h('b', card(x.label) || x.sheetCard || '—')), veh(x), h('td', { class: 'small' }, x.why)))), false) : null,
      h('div', { class: 'toolbar' }, go));
  };
  file.addEventListener('change', analyse);
  const d = dialog('Importar controlo de frota do escritório', h('div', { class: 'officeimp' },
    h('p', { class: 'small muted' }, 'Excel do escritório com a viatura, o modelo e o cartão de combustível (ex.: «CONTROLE FROTA TARJETA - 2026»). Usa a folha «ATUALIZADA» mais recente. Nada é gravado antes de confirmar; o ficheiro não fica guardado.'),
    file, out));
  d.classList.add('wide');
}

function fuelPane(pane, from, to, openRoute) {
  const key = fvKey(from, to);
  const box = h('div', h('p', { class: 'muted' }, 'A carregar o combustível…'));
  const msg = h('div', { 'aria-live': 'polite' });
  const file = h('input', { type: 'file', hidden: true, accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'aria-label': 'Ficheiro do extrato Cepsa', onchange: () => go.click() });
  const go = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const f = file.files?.[0];
    if (!f) { file.click(); return; }
    go.disabled = true; msg.replaceChildren(h('p', { class: 'muted small' }, 'A importar…'));
    try {
      const r = await api('POST', '/api/frota/combustivel/importar', { file: await fileToB64(f), name: f.name });
      msg.replaceChildren(alert('ok', `Extrato importado: ${r.added} transações novas${r.repeated ? `, ${r.repeated} já existiam (ignoradas)` : ''}${r.badRows ? `, ${r.badRows} linhas sem data/matrícula/litros` : ''}. De ${fleetWhen(new Date(r.from))} a ${fleetWhen(new Date(r.to))}.`));
      file.value = ''; fuCache = null; load();
    } catch (e) { msg.replaceChildren(alert('bad', e.message)); } finally { go.disabled = false; }
  } }, icon('upload'), ' Importar combustível');
  go.title = 'Ficheiro .xlsx exportado do portal Cepsa/Moeve. Importar de novo o mesmo extrato não duplica.';
  pane.append(file, msg, box);
  fuelPane.importBtn = go;

  const load = async (fresh = false) => {
    await null; // com cache a resposta é imediata: esperar que a secção já esteja na página
    let d, shown = false;
    // sem nada em memória: mostra logo o que ficou guardado no navegador e pede a versão nova
    if (!fresh && fuCache?.key !== key) { const c = await fvIdb.get(`fu|${key}`); if (c && box.isConnected && fuCache?.key !== key) { const nb = fuelBody(c.data, () => { fuCache = null; load(); }, openRoute); box.replaceChildren(nb); countUp(nb); shown = true; } }
    // fresh: atualização em segundo plano (cópia da Cartrack a decorrer) — a cache antiga continua a servir quem mudar de separador
    try { d = !fresh && fuCache?.key === key ? fuCache.data : await fuelFetch(from, to); fuCache = { key, data: d }; fvIdb.set(`fu|${key}`, { at: Date.now(), data: d }); }
    catch (e) { if (!shown) box.replaceChildren(alert('bad', e.message)); return; }
    if (!box.isConnected) return;
    if (shown && editing(box)) return;
    const nb = fuelBody(d, () => { fuCache = null; load(); }, openRoute);
    box.replaceChildren(nb); if (!shown && !fresh) countUp(nb);
    if (d.fills.pending && !d.fills.error) { const again = () => { if (!box.isConnected) return; if (editing(box)) { setTimeout(again, 20000); return; } load(true); }; setTimeout(again, 20000); }
  };
  load();
}

function fuelBody(d, reload, openRoute) {
  const T = d.totals, R = d.rows;
  if (!T.imported) return h('div', h('p', { class: 'muted' }, 'Ainda não há extratos importados.'), fuelPane.importBtn ?? null);
  mem.fuTab ??= 'alertas';
  const alerts = R.filter((r) => r.status === 'alerta').sort((a, b) => (a.at < b.at ? 1 : -1));
  const toLink = d.suggestions.sort((a, b) => b.of - a.of);
  const admin = d.cards.filter((c) => c.kind === 'administrativo');
  const noCt = R.filter((r) => r.status === 'sem_cartrack');
  const sensors = d.sensors ?? [];
  const tabs = [['alertas', `Alertas (${alerts.length + sensors.length + (d.officeMismatch?.length ?? 0)})`], ['associar', `Por associar (${toLink.length})`], ['cartoes', `Cartões de combustível (${d.cards.length})`], ['admin', `Administrativos (${admin.length})`], ['semcartrack', `Sem Cartrack (${noCt.length})`], ['todas', 'Todas']];
  const pane = h('div');
  const add = (...xs) => pane.append(...xs.filter((x) => x != null && x !== false));
  const plateList = h('datalist', { id: 'fu-plates' }, d.fleet.map((v) => h('option', { value: v.plate }, v.model)));
  const aliasOf = new Map(d.cards.filter((c) => c.alias).map((c) => [c.label, c.alias.replace(/[^A-Z0-9]/gi, '')]));
  // administrativos: o extrato só traz «515798002-»; mostra «515798002A» quando a letra está definida, senão «515798002 · …0433»
  const cardName = (label) => { const al = aliasOf.get(label), m = /^(\d{6,})-(\d{4})$/.exec(label); return m ? (al ? `${m[1]}${al}` : `${m[1]} · …${m[2]}`) : al ? `${label} (${al})` : label; };
  const cardCell = (r) => h('td', h('b', cardName(r.label)));
  // compacto: data por cima do cartão (a tabela cabe no ecrã sem deslizar)
  const whenCardCell = (r) => h('td', h('div', { class: 'small muted' }, fleetWhen(new Date(r.at))), h('b', cardName(r.label)));
  const vehCell = (r) => h('td', r.plate ? h('b', r.plate) : r.person ? h('b', r.person) : h('span', { class: 'muted' }, '—'),
    r.plate && r.person ? h('div', { class: 'small' }, r.person) : null,
    r.model ? h('div', { class: 'muted small' }, [r.model, r.tank ? `${num(r.tank, 0)} L` : null, r.fuelType ? FU_TYPE[r.fuelType] : null].filter(Boolean).join(' · ')) : r.linkType && r.linkType !== 'frota' ? h('div', { class: 'muted small' }, d.linkTypes[r.linkType]) : null);
  const litresCells = (r) => [h('td', { class: 'n' }, num(r.litres, 1), r.tank ? h('div', { class: `small ${r.litres > r.tank * 1.05 ? 'fvbad' : 'muted'}` }, `${Math.round((r.litres / r.tank) * 100)}% do depósito`) : null), h('td', { class: 'n' }, r.detected == null ? h('span', { class: 'muted' }, '—') : num(r.detected, 1), r.detectedAt ? h('div', { class: 'muted small' }, hhmm(r.detectedAt)) : null)];
  const routeBtn = (r) => (r.plate && r.model ? h('button', { class: 'btn sm', type: 'button', title: 'Rota da viatura nesse dia', onclick: () => openRoute(r.plate, isoDay(new Date(r.at))) }, 'Rota') : null);
  const stChip = (r) => { const [c, l] = FU_STATUS[r.status] ?? ['', r.status]; return chip(c, l); };

  // formulário de associação (cartão → viatura desde uma data)
  const linkText = (l) => [l.type !== 'nenhum' || !l.person ? `${d.linkTypes[l.type]}${l.plate ? ` ${l.plate}` : ''}` : null, l.person].filter(Boolean).join(' + ');
  const linkForm = (label, preset = {}) => {
    const isAdmin = d.cards.find((c) => c.label === label)?.kind === 'administrativo';
    const type = h('select', { 'aria-label': 'Tipo' }, Object.entries(d.linkTypes).map(([k, l]) => h('option', { value: k, selected: (preset.type ?? 'frota') === k }, l)));
    // viatura da frota: escolher da lista da Cartrack; funcionário/alugado: matrícula escrita à mão
    const inFleet = d.fleet.some((v) => v.plate === preset.plate);
    const optLbl = (v) => (v.model ? `${v.plate} · ${v.model}` : v.plate);
    const pick = h('select', { 'aria-label': 'Viatura da frota', style: 'max-width:260px' });
    const fillPick = (q = '') => {
      const k = plain(q).replace(/[\s-]/g, ''), cur = pick.value || (inFleet ? preset.plate : '');
      const list = d.fleet.filter((v) => !k || plain(optLbl(v)).replace(/[\s-]/g, '').includes(k));
      pick.replaceChildren(h('option', { value: '' }, list.length ? (k ? `${list.length} viatura(s) encontrada(s)…` : 'Escolher viatura…') : 'Nenhuma viatura encontrada'),
        ...list.map((v) => h('option', { value: v.plate, selected: v.plate === cur || (list.length === 1 && !!k) }, optLbl(v))));
    };
    fillPick();
    const find = h('input', { type: 'search', placeholder: 'Pesquisar matrícula ou modelo', 'aria-label': 'Pesquisar viatura', style: 'width:200px', oninput: (e) => fillPick(e.target.value) });
    const typed = h('input', { type: 'text', value: inFleet ? '' : preset.plate ?? '', placeholder: 'Matrícula', 'aria-label': 'Matrícula', style: 'width:130px' });
    const plate = { get value() { return type.value === 'frota' ? pick.value : typed.value; } };
    const since = h('input', { type: 'date', value: preset.since ?? isoDay(new Date()), 'aria-label': 'Desde' });
    // cartões administrativos: pessoa (lista de funcionários), além ou em vez do carro
    const people = isAdmin ? D.workers.slice().sort((x, y) => (isActiveW(y) - isActiveW(x)) || x.name.localeCompare(y.name, 'pt')) : [];
    const person = h('select', { 'aria-label': 'Pessoa', style: 'max-width:240px' });
    const fillPerson = (q = '') => {
      const k = plain(q), cur = person.value || String(preset.workerId ?? '');
      const list = people.filter((w) => !k || plain(w.name).includes(k));
      person.replaceChildren(h('option', { value: '' }, k ? `${list.length} pessoa(s)…` : 'Sem pessoa'),
        ...list.slice(0, 200).map((w) => h('option', { value: w.id, selected: String(w.id) === cur || (list.length === 1 && !!k) }, `${w.name}${isActiveW(w) ? '' : ' (inativo)'}`)));
    };
    if (isAdmin) fillPerson();
    const findP = h('input', { type: 'search', placeholder: 'Pesquisar pessoa', 'aria-label': 'Pesquisar pessoa', style: 'width:170px', oninput: (e) => fillPerson(e.target.value) });
    const out = h('span', { class: 'small', 'aria-live': 'polite' });
    const save = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      if (type.value === 'frota' && !pick.value) { out.textContent = 'Escolha a viatura.'; return; }
      save.disabled = true;
      try { await api('POST', '/api/frota/combustivel/cartao', { label, type: type.value, plate: plate.value, since: since.value, ...(isAdmin && person.value ? { worker_id: Number(person.value) } : {}) }); reload(); }
      catch (e) { out.textContent = e.message; save.disabled = false; }
    } }, 'Guardar');
    const sync = () => { pick.hidden = find.hidden = type.value !== 'frota'; typed.hidden = type.value === 'frota' || type.value === 'nenhum'; };
    type.onchange = sync; sync();
    return h('span', { class: 'fuform' }, type, find, pick, typed, isAdmin ? [h('span', { class: 'small muted' }, 'pessoa'), findP, person] : null, h('span', { class: 'small muted' }, 'desde'), since, save, out);
  };

  const linkHist = (c) => (c.links.length ? h('ul', { class: 'small fuhist' }, c.links.slice().reverse().map((l) => h('li', `desde ${dateLabel(l.since)}: ${linkText(l)} `, h('span', { class: 'muted' }, `(${l.by})`), ' ',
    h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Apagar esta associação', onclick: async () => { if (confirm(`Apagar a associação de ${cardName(c.label)} desde ${dateLabel(l.since)}?`)) { await api('POST', '/api/frota/combustivel/cartao/apagar', { id: l.id }); reload(); } } }, '✕')))) : null);

  if (mem.fuTab === 'alertas') {
    const P = d.params;
    // ℹ: o que pode significar cada alerta, o que verificar e de onde vem o valor em € (sempre do extrato; «≈» = estimativa pelo preço por litro do próprio talão)
    const INFO = {
      escritorio: { what: 'O controlo de frota do escritório tem o cartão numa viatura diferente da que a app usa.',
        causes: ['Folha do escritório desatualizada: o cartão mudou de viatura e a folha não foi corrigida.', 'Associação errada na app (feita à mão ou por uma sugestão aceite).', 'Erro de escrita na matrícula da folha.', 'Cartão partilhado entre viaturas sem registo das datas de troca.', 'Cartão a ser usado numa viatura diferente sem conhecimento do escritório.'],
        check: ['Ver com que viatura batem os abastecimentos (a coluna «A app diz» vem da associação ou da Cartrack).', 'Confirmar com quem tem o cartão e corrigir na origem: a associação na app ou a folha do escritório.'],
        value: 'Valor pago com o cartão no período, tal como vem no extrato. Não é perda: é o valor que pode estar atribuído à viatura errada.' },
      centralina: { what: `A Cartrack detetou menos de ${P.sensorPct ?? 30}% dos abastecimentos pagos com o cartão desta viatura. Por isso estes abastecimentos não geram «pago sem abastecimento».`,
        causes: ['Sensor de combustível avariado ou mal calibrado.', 'Centralina desligada ou sem alimentação (avaria, oficina ou desligada à mão).', 'Viatura sem sonda de combustível instalada ou sem esse serviço ativo na Cartrack.', 'O cartão está a abastecer outra viatura: a centralina funciona, mas esta viatura não foi abastecida.'],
        check: ['Abrir a «Rota» nos dias dos abastecimentos: se a viatura andou normalmente, a centralina está ligada.', 'Pedir à Cartrack que verifique o sensor de combustível.', 'Se a Cartrack confirmar que o sensor funciona, rever onde o cartão está a ser usado.'],
        value: 'Valor pago com o cartão desta viatura no período. Enquanto o sensor não for verificado, não se sabe quanto deste combustível entrou de facto na viatura.' },
      sem_abastecimento: { what: `O extrato diz que se pagou combustível com o cartão, mas a centralina Cartrack da viatura associada não registou nenhum abastecimento até ${P.matchH} h antes ou depois.`,
        causes: ['Cartão associado à viatura errada (na app ou na folha do escritório): o abastecimento foi feito noutra viatura.', 'Cartão trocado de viatura sem se registar a data da troca.', 'A viatura abastecida não tem rastreio Cartrack (carro de funcionário, alugado ou viatura nova ainda sem centralina).', 'Centralina avariada, desligada ou sem sinal nesse dia, ou abastecimento parcial que o sensor não apanhou.', 'Informação incorreta do escritório sobre a viatura que tem o cartão.', 'Abastecimento de bidão, gerador ou máquina de obra (se for prática autorizada).', 'Uso indevido do cartão, ou cartão perdido ou roubado: só se considera depois de excluir as causas anteriores.'],
        check: ['Abrir a «Rota» nesse dia: a viatura passou pelo posto à hora do pagamento?', 'Ver o ℹ da linha: mostra se outra viatura registou um abastecimento parecido à mesma hora, ou se esta registou um fora da janela.', 'Confirmar a associação do cartão nessa data (separador «Cartões de combustível») e o controlo do escritório.', 'Perguntar ao responsável da equipa ou ao condutor habitual.'],
        value: 'Valor pago de cada abastecimento, tal como vem no extrato (exato). É o valor por justificar enquanto não se confirmar onde entrou o combustível.' },
      litros_a_mais: { what: `Pagaram-se mais litros do que a centralina viu entrar no depósito (mais de ${P.overPct}% e mais de ${P.overMinL} L acima do detetado).`,
        causes: ['Sensor de combustível descalibrado: a diferença repete-se em quase todos os abastecimentos desta viatura.', 'Parte do combustível foi para um bidão, máquina ou outra viatura na mesma ida ao posto.', 'Duas operações do mesmo cartão em menos de 30 min contam como um só abastecimento.', 'Uso indevido: combustível pago que não entrou nesta viatura.'],
        check: ['Comparar com os outros abastecimentos da mesma viatura: se a diferença é sempre parecida, é calibração.', 'Ver o talão e perguntar se houve bidão ou segunda viatura.', 'Se o padrão se repetir, pedir à Cartrack a verificação do sensor.'],
        value: 'Estimativa (≈): litros acima do detetado × preço por litro do próprio talão (valor pago ÷ litros pagos, sem AdBlue).' },
      acima_deposito: { what: 'Pagaram-se mais litros do que o depósito da viatura leva (mais de 5% acima da capacidade indicada pela Cartrack).',
        causes: ['Capacidade do depósito errada na Cartrack (confirmar no livrete ou no manual).', 'Duas viaturas, ou viatura e bidão, abastecidas com o mesmo cartão na mesma ida ao posto.', 'Duas operações do mesmo cartão em menos de 30 min contam como um só abastecimento.', 'Uso indevido: parte do combustível não entrou nesta viatura.'],
        check: ['Confirmar a capacidade do depósito da viatura.', 'Ver o talão e a «Rota» nesse dia.'],
        value: 'Estimativa (≈): litros acima da capacidade do depósito × preço por litro do próprio talão.' },
      combustivel_errado: { what: 'Pagou-se um produto diferente do habitual da viatura (gasóleo em vez de gasolina, ou o contrário).',
        causes: ['Combustível da viatura mal configurado, ou aprendido pelos extratos com poucos dados (confirmar em «Configurações da frota»).', 'Cartão usado noutra viatura, com outro combustível.', 'Abastecimento para máquina, gerador ou bidão a gasolina.', 'Engano no posto, que pode avariar o motor: confirmar com o condutor e, se for o caso, falar com a oficina.', 'Uso indevido: combustível para uma viatura particular.'],
        check: ['Confirmar o combustível da viatura em «Configurações da frota».', 'Ver o talão e perguntar ao condutor.'],
        value: 'Valor pago no abastecimento, tal como vem no extrato. Não é necessariamente perda: é o valor a confirmar.' },
    };
    const NOTE = 'Um alerta é uma diferença entre fontes de informação, não uma prova do que aconteceu. Excluir primeiro as causas mais simples e confirmar com o responsável antes de tirar conclusões.';
    const infoBody = (i) => [h('p', i.what), h('b', 'Pode significar'), h('ul', i.causes.map((x) => h('li', x))), h('b', 'O que verificar'), h('ul', i.check.map((x) => h('li', x))),
      h('p', h('b', 'Valor em €: '), i.value), h('p', { class: 'small muted' }, NOTE)];
    const iBtn = (label, box, onOpen) => { const b = h('button', { type: 'button', class: 'fuibtn', title: 'O que pode significar', 'aria-label': `O que pode significar: ${label}`, 'aria-expanded': 'false',
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) onOpen?.(); } }, 'ℹ'); return b; };
    // secções recolhidas por motivo (abrem ao clicar), colunas alinhadas como em Alertas; ℹ no título abre a explicação; € = valor em risco ou envolvido
    const fuSec = (o, ...body) => {
      const box = h('div', { class: 'fuinfo', role: 'note', hidden: true }, infoBody(o.info));
      const det = h('details', { class: 'panel fold fvalert fvsec fusec' });
      det.append(h('summary', h('span', { class: 'fusec-t' }, h('b', o.title), ' ', iBtn(o.title, box, () => { det.open = true; })), h('span', { class: 'fvcol-n' }, chip(o.n ? 'bad' : '', String(o.n))),
        h('span', { class: 'fvcol-eur small' }, o.eur), h('span', { class: 'small muted fvcol-sub' }, o.sub)), box, ...body.filter(Boolean));
      return det;
    };
    const eurTag = (word, v, approx) => (v == null ? null : [h('span', { class: 'muted' }, `${word} `), h('b', `${approx ? '≈ ' : ''}${eur(v, 0)}`)]);
    const sumEur = (l, f) => l.reduce((s, x) => s + (f(x) ?? 0), 0);
    // linha com ℹ: a linha seguinte (escondida) tem as pistas desse caso concreto
    const withInfo = (cols, tr, lines) => {
      const more = h('tr', { class: 'fuinfo-row', hidden: true }, h('td', { colspan: cols }, h('ul', lines.filter(Boolean).map((x) => h('li', x))), h('p', { class: 'small muted' }, NOTE)));
      tr.lastChild.prepend(iBtn('este alerta', more), ' ');
      return [tr, more];
    };

    const om = d.officeMismatch ?? [];
    if (om.length) {
      const firstAt = (l) => R.filter((r) => r.label === l).map((r) => r.at.slice(0, 10)).sort()[0] ?? isoDay(new Date());
      const typeFor = (o) => (o.section === 'particulares' ? 'funcionario' : d.fleet.some((v) => v.plate.replace(/[^A-Z0-9]/gi, '') === o.plate.replace(/[^A-Z0-9]/gi, '')) ? 'frota' : 'alugado');
      const paid = (x) => R.filter((r) => r.label === x.label).reduce((s, r) => s + r.amount, 0);
      add(fuSec({ title: 'Não coincide com o escritório', n: om.length, sub: 'cartões com viatura diferente da folha do escritório', eur: eurTag('envolve', sumEur(om, paid)), info: INFO.escritorio },
        h('p', { class: 'muted small' }, `Cartões em que a viatura na app é diferente da que o escritório indica no controlo de frota${d.office ? ` (folha «${d.office.sheet}», importada em ${dateLabel(d.office.at.slice(0, 10))})` : ''}. Confirme qual está certa: associe como o escritório ou corrija a folha e volte a importar.`),
        h('div', { class: 'futbl' }, table(['Cartão', 'Escritório diz', 'A app diz', { t: 'Abastec.', n: true }, { t: '€ pago', n: true }, ''], om.flatMap((x) => withInfo(6, h('tr', h('td', h('b', cardName(x.label))),
          h('td', h('b', x.office.plate), h('div', { class: 'muted small' }, [x.office.brand, x.office.model].filter(Boolean).join(' '))),
          td(x.app.source === 'varias' ? 'o escritório tem o cartão em várias viaturas' : `${x.app.plate} (${x.app.source === 'associado' ? 'associado' : x.app.source === 'cartao' ? 'matrícula do cartão' : 'sugestão'})`), td(String(x.n), true), td(eur(paid(x)), true),
          h('td', x.app.source === 'varias' ? null : h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { e.target.disabled = true; try { await api('POST', '/api/frota/combustivel/cartao', { label: x.label, type: typeFor(x.office), plate: x.office.plate, since: firstAt(x.label) }); reload(); } catch (err) { e.target.disabled = false; e.target.textContent = err.message; } } }, `Associar a ${x.office.plate}`))),
          [`O escritório tem o cartão ${cardName(x.label)} na viatura ${x.office.plate}; a app usa ${x.app.source === 'varias' ? 'várias viaturas' : x.app.plate} (${x.app.source === 'associado' ? 'associação registada na app' : x.app.source === 'cartao' ? 'a matrícula do próprio cartão' : 'sugestão pelos abastecimentos detetados pela Cartrack'}).`,
            `${x.n} abastecimento${x.n === 1 ? '' : 's'} no período, ${eur(paid(x))} pagos (extrato).`,
            x.app.source === 'sugestao' ? 'A sugestão da app vem de abastecimentos da Cartrack à mesma hora com litros parecidos: é um bom indício de onde o cartão está a ser usado.' : null]))))));
    }
    if (sensors.length) add(fuSec({ title: 'Centralina não deteta', n: sensors.length, sub: 'viaturas em que o sensor quase não deteta abastecimentos', eur: eurTag('envolve', sumEur(sensors, (s) => s.cardEur)), info: INFO.centralina },
      h('p', { class: 'muted small' }, `Nestas viaturas a Cartrack detetou menos de ${P.sensorPct ?? 30}% dos abastecimentos pagos com o cartão. Provável sensor de combustível avariado ou mal calibrado: verificar com a Cartrack. Os abastecimentos destas viaturas não geram alertas «pago sem abastecimento» (os outros motivos continuam).`),
      h('div', { class: 'futbl' }, table(['Viatura', { t: 'Pagos com cartão', n: true }, { t: 'Litros pagos', n: true }, { t: '€ pago', n: true }, { t: 'Detetados pela Cartrack', n: true }, ''], sensors.flatMap((s) => withInfo(6, h('tr',
        h('td', h('b', s.plate), s.model ? h('div', { class: 'muted small' }, s.model) : null), td(s.card, true), td(num(s.cardL, 0), true), td(eur(s.cardEur), true), h('td', { class: 'n' }, chip('warn', String(s.detected))), h('td')),
        [`${s.card} abastecimentos pagos com o cartão desta viatura (${num(s.cardL, 0)} L, ${eur(s.cardEur)}); a Cartrack detetou ${s.detected}.`,
          s.detected === 0 ? 'Nenhum abastecimento detetado no período: mais provável centralina desligada, sem sonda de combustível ou sensor avariado; ou o cartão está noutra viatura.' : 'Alguns abastecimentos foram detetados: a centralina funciona pelo menos em parte; ver se o sensor falha só às vezes (calibração) ou se o cartão anda noutra viatura.']))))));

    // valor de cada alerta por motivo: exato (valor pago) ou ≈ (litros em excesso × preço por litro do talão)
    const ppl = (r) => (r.litres && r.fuelAmount ? r.fuelAmount / r.litres : null);
    const RISK = {
      sem_abastecimento: { word: 'em risco', v: (r) => (r.noAmount && !r.amount ? null : r.amount) },
      litros_a_mais: { word: 'em risco', approx: true, v: (r) => (ppl(r) == null || r.detected == null ? null : (r.litres - r.detected) * ppl(r)) },
      acima_deposito: { word: 'em risco', approx: true, v: (r) => (ppl(r) == null || !r.tank ? null : Math.max(0, r.litres - r.tank) * ppl(r)) },
      combustivel_errado: { word: 'envolve', v: (r) => (r.noAmount && !r.amount ? null : r.amount) },
    };
    const cardLink = (r) => { const c = d.cards.find((x) => x.label === r.label), day = r.at.slice(0, 10); let cur = null; for (const l of c?.links ?? []) if (l.since <= day) cur = l; return cur; };
    const hints = (r, k) => {
      const p = ppl(r), v = RISK[k].v(r), noAm = r.noAmount ? ' (o extrato não traz o valor de alguma linha deste abastecimento)' : '';
      if (k === 'sem_abastecimento') {
        const l = cardLink(r);
        return [r.noAmount && !r.amount ? 'O extrato não traz o valor deste abastecimento: não entra no total em risco.' : `Valor pago neste abastecimento: ${eur(r.amount)}${noAm}.`,
          l ? `Cartão ${FU_KIND[r.kind].toLowerCase()} associado a ${l.plate || l.person || d.linkTypes[l.type]} desde ${dateLabel(l.since)}: confirmar que nesse dia estava nesta viatura.` : r.kind === 'matricula' ? 'Cartão com a matrícula desta viatura: se não abasteceu esta, abasteceu outra viatura ou um bidão.' : null,
          r.other ? `A Cartrack registou ${num(r.other.litres, 1)} L na viatura ${r.other.plate} em ${fleetWhen(new Date(r.other.at))}: o cartão pode ter abastecido essa viatura.` : null,
          r.near ? `A centralina desta viatura registou ${num(r.near.litres, 1)} L em ${fleetWhen(new Date(r.near.at))}, fora da janela de ${P.matchH} h: pode ser este abastecimento com a hora desfasada.` : null,
          om.some((x) => x.label === r.label) ? `O escritório tem este cartão noutra viatura (${om.find((x) => x.label === r.label).office.plate}): ver «Não coincide com o escritório».` : null,
          !r.other && !r.near && !d.fills?.pending ? 'Nenhuma viatura com Cartrack registou um abastecimento parecido à mesma hora: pode ter sido uma viatura sem rastreio, um bidão, uma falha da centralina ou uso fora da frota.' : null];
      }
      if (k === 'litros_a_mais') return [`Pagos ${num(r.litres, 1)} L; a centralina detetou ${num(r.detected, 1)} L: ${num(r.litres - r.detected, 1)} L a mais.`,
        p == null ? `Sem valor no extrato para calcular o preço por litro.${noAm}` : `Preço por litro deste talão: ${num(p, 3)} €/L (${eur(r.fuelAmount)} ÷ ${num(r.litres, 1)} L) → ≈ ${eur(v)} em risco.`];
      if (k === 'acima_deposito') return [`Pagos ${num(r.litres, 1)} L para um depósito de ${num(r.tank, 0)} L (${Math.round((r.litres / r.tank) * 100)}%): ${num(r.litres - r.tank, 1)} L acima da capacidade.`,
        p == null ? `Sem valor no extrato para calcular o preço por litro.${noAm}` : `Preço por litro deste talão: ${num(p, 3)} €/L → ≈ ${eur(v)} em risco.`,
        r.reasons.includes('sem_abastecimento') ? 'Também sem abastecimento detetado na viatura: ver a secção «Pago sem abastecimento».' : null];
      return [`Produto pago: ${r.products.join(', ')}. Combustível da viatura: ${FU_FUEL[r.habitual]} (${r.habitualSource === 'config' ? 'configurado' : 'pelos extratos, a confirmar'}).`, r.noAmount && !r.amount ? 'O extrato não traz o valor deste abastecimento.' : `Valor pago: ${eur(r.amount)}${noAm}.`];
    };
    const alertTable = (list, k) => h('div', { class: 'futbl' }, table(['Data · cartão', 'Viatura', 'Posto · produto', { t: 'Extrato (L)', n: true }, { t: 'Cartrack (L)', n: true }, { t: '€', n: true }, 'Motivo', ''], list.flatMap((r) => {
      const v = RISK[k].v(r);
      return withInfo(8, h('tr',
        whenCardCell(r), vehCell(r), fuPlaceCell(r),
        ...litresCells(r),
        h('td', { class: 'n' }, v == null ? h('span', { class: 'muted' }, '—') : h('b', `${RISK[k].approx ? '≈ ' : ''}${eur(v)}`), RISK[k].approx && r.amount ? h('div', { class: 'small muted' }, `pago ${eur(r.amount)}`) : null),
        h('td', r.reasons.map((x) => h('div', { title: FU_REASON[x] ?? x }, chip('bad', SHORT[x] ?? FU_REASON[x] ?? x), x === 'acima_deposito' ? h('span', { class: 'small muted' }, ` depósito ${r.tank} L`) : x === 'combustivel_errado' ? h('span', { class: 'small muted' }, r.habitualSource === 'config' ? ` a viatura é a ${FU_FUEL[r.habitual]} (configurado)` : ` costuma ser ${FU_FUEL[r.habitual]} (pelos extratos; confirme em «Configurações da frota»)`) : x === 'litros_a_mais' ? h('span', { class: 'small muted' }, ` +${num(r.litres - r.detected, 1)} L`) : null))),
        h('td', routeBtn(r))), hints(r, k));
    })));
    const vehs = (list) => new Set(list.map((r) => r.plate ?? r.label)).size;
    const SUB = { sem_abastecimento: `pago com cartão, nada na Cartrack até ${P.matchH} h antes ou depois`, litros_a_mais: `mais de ${P.overPct}% e de ${P.overMinL} L acima do detetado`, acima_deposito: 'mais litros do que o depósito leva', combustivel_errado: 'produto diferente do habitual da viatura' };
    const byReason = Object.keys(FU_REASON).map((k) => [k, alerts.filter((r) => r.reasons.includes(k))]).filter(([, l]) => l.length);
    const SHORT = { sem_abastecimento: 'Pago sem abastecimento', litros_a_mais: 'Litros a mais', acima_deposito: 'Acima do depósito', combustivel_errado: 'Combustível diferente' };
    for (const [k, l] of byReason) {
      const miss = l.filter((r) => RISK[k].v(r) == null).length;
      add(fuSec({ title: SHORT[k] ?? FU_REASON[k], n: l.length, sub: `${SUB[k]} · em ${vehs(l)} viatura${vehs(l) === 1 ? '' : 's'}${miss ? ` · ${miss} sem valor no extrato` : ''}`, eur: eurTag(RISK[k].word, sumEur(l, RISK[k].v), RISK[k].approx), info: INFO[k] }, alertTable(l, k)));
    }
    add(alerts.length ? h('p', { class: 'muted small' }, `Abastecimentos do extrato comparados com os detetados pela centralina na mesma viatura (até ${P.matchH} h antes ou depois). «Litros a mais» = mais de ${P.overPct}% e mais de ${P.overMinL} L acima do detetado. Abaixo de ${P.smallL} L a centralina pode não detetar, por isso não é alerta. Valores em € do extrato; «≈» = estimativa pelo preço por litro do próprio talão. Um abastecimento com 2 motivos aparece nas 2 secções.`) : h('p', { class: 'muted' }, 'Sem alertas neste período.'));
  }
  if (mem.fuTab === 'associar') {
    // sugestões fortes: ≥ 3 abastecimentos e ≥ 80% coincidem com a centralina da mesma viatura → associar em lote, com revisão
    const strong = toLink.filter((s) => s.plate && s.hits >= 3 && s.hits / s.of >= 0.8);
    if (strong.length) add(h('div', { class: 'toolbar' },
      h('button', { class: 'btn pri sm', type: 'button', onclick: () => bulkLinkDialog(strong, reload) }, `Associar sugestões fortes (${strong.length})`),
      h('span', { class: 'small muted' }, `Cartões em que pelo menos 80% dos abastecimentos coincidem com a centralina de uma viatura (${strong.reduce((n, s) => n + s.of, 0)} abastecimentos). Revê a lista antes de confirmar.`)));
    add(h('p', { class: 'muted small' }, 'Cartões genéricos ou administrativos sem viatura associada nesta data. A sugestão vem dos abastecimentos da Cartrack à mesma hora com litros parecidos; confirme ou escolha outra. A associação vale a partir da data indicada (ao trocar o cartão de carro, registe a nova associação com a data da troca).'),
      toLink.length ? table(['Cartão', { t: 'Abastec.', n: true }, 'Sugestão', 'Associar'], toLink.map((s) => {
        const mine = R.filter((r) => r.label === s.label && r.status === 'por_associar');
        return h('tr', h('td', h('b', cardName(s.label)), h('div', { class: 'muted small' }, `${num(mine.reduce((a, r) => a + r.litres, 0), 0)} L · ${eur(mine.reduce((a, r) => a + r.amount, 0), 0)}`)),
          td(String(s.of), true),
          h('td', s.plate ? [h('b', s.plate), ' ', h('span', { class: 'muted small' }, `${s.model} · ${s.hits} de ${s.of} abastecimentos coincidem`)] : h('span', { class: 'muted small' }, 'sem coincidências na Cartrack (carro de funcionário ou alugado?)')),
          h('td', s.plate ? h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { e.target.disabled = true; try { await api('POST', '/api/frota/combustivel/cartao', { label: s.label, type: 'frota', plate: s.plate, since: s.since }); reload(); } catch (err) { e.target.disabled = false; e.target.textContent = err.message; } } }, `Associar a ${s.plate} desde ${dateLabel(s.since)}`) : null,
            h('details', { class: 'fuother' }, h('summary', { class: 'small' }, 'Outra…'), linkForm(s.label, { since: mine[0]?.at.slice(0, 10) }))));
      })) : h('p', { class: 'muted' }, 'Todos os cartões com abastecimentos neste período estão associados.'));
  }
  if (mem.fuTab === 'cartoes') {
    // pesquisa: filtra as linhas enquanto se escreve (cartão, letra, 4 últimos dígitos, tipo, matrícula ou pessoa), sem redesenhar a página
    const key = (t) => plain(t).replace(/[\s.·-]/g, '');
    const found = [];
    const cnt = h('span', { class: 'small muted', 'aria-live': 'polite' });
    const filter = () => {
      const words = plain(q.value).split(/\s+/).filter(Boolean).map(key);
      let n = 0;
      for (const [tr, more, txt] of found) { const ok = words.every((w) => txt.includes(w)); tr.hidden = !ok; if (!ok) more.hidden = true; if (ok) n++; }
      cnt.textContent = words.length ? `${n} de ${found.length} cartões` : '';
    };
    const q = h('input', { type: 'search', value: mem.fuCardQ ?? '', placeholder: 'Pesquisar cartão, matrícula ou pessoa', 'aria-label': 'Pesquisar cartões de combustível', style: 'width:min(320px,100%)',
      oninput: () => { mem.fuCardQ = q.value; remember(); filter(); } });
    add(h('div', { class: 'toolbar' }, q, cnt));
    add(h('p', { class: 'muted small' }, 'Cartões com matrícula ficam associados ao próprio carro. Genéricos e administrativos: associação por data (histórico). «Alterar» acrescenta uma nova associação a partir da data escolhida; as anteriores continuam a valer para o passado.'),
      table(['Cartão', 'Tipo', 'Associação atual', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }, { t: 'Alertas', n: true }, ''], d.cards.map((c) => {
        const more = h('tr', { class: 'fvmore', hidden: true }, h('td', { colspan: 8 },
          [c.kind === 'matricula' ? h('p', { class: 'small muted' }, 'Cartão com a matrícula do carro: sem associação, conta para esse carro. Associe só se for usado noutra viatura (ex.: carro de funcionário).') : null, linkForm(c.label),
            linkHist(c)]));
        const tr = h('tr', h('td', h('b', cardName(c.label))), td(FU_KIND[c.kind]),
          h('td', c.kind === 'matricula' && !c.current ? h('span', { class: 'muted' }, 'o próprio carro') : c.current ? [h('b', c.current.plate || c.current.person || d.linkTypes[c.current.type]), c.current.plate && c.current.person ? h('span', ` + ${c.current.person}`) : null, ' ', h('span', { class: 'muted small' }, `${c.current.plate ? d.linkTypes[c.current.type] + ' · ' : ''}desde ${dateLabel(c.current.since)}`)] : chip('warn', 'por associar')),
          td(String(c.n), true), td(num(c.litres, 0), true), td(eur(c.amount, 0), true), h('td', { class: 'n' }, c.alerts ? chip('bad', String(c.alerts)) : '0'),
          h('td', h('button', { class: 'btn sm', type: 'button', onclick: () => { more.hidden = !more.hidden; } }, 'Alterar')));
        found.push([tr, more, key([c.label, cardName(c.label), c.alias, FU_KIND[c.kind], c.current?.plate, c.current?.person, c.current && d.linkTypes[c.current.type], ...c.links.flatMap((l) => [l.plate, l.person])].filter(Boolean).join(' '))]);
        return [tr, more];
      }).flat()));
    filter();
  }
  if (mem.fuTab === 'admin') {
    const rows = R.filter((r) => r.kind === 'administrativo');
    const end4 = (c) => /^\d{6,}-(\d{4})$/.exec(c.label)?.[1] ?? '';
    // editor de um cartão: letra + associação (carro e/ou pessoa) + histórico de associações
    const editor = (c) => {
      const inp = h('input', { type: 'text', value: c.alias ?? '', maxlength: 12, placeholder: 'A, B, C…', 'aria-label': `Letra do cartão terminado em ${end4(c)}`, style: 'width:80px;text-transform:uppercase' });
      const out = h('span', { class: 'small', 'aria-live': 'polite' });
      const save = h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await api('POST', '/api/frota/combustivel/cartao/nome', { label: c.label, alias: inp.value }); reload(); } catch (e) { out.textContent = e.message; out.className = 'small bad-t'; } } }, 'Guardar letra');
      return h('div', { class: 'fuadm-edit' },
        h('div', { class: 'fuform' }, h('span', { class: 'small muted' }, 'Letra'), inp, save, out),
        h('div', h('div', { class: 'small muted' }, c.current ? 'Mudar a associação a partir de uma data:' : 'Associar a um carro, a uma pessoa ou aos dois:'),
          linkForm(c.label, c.current ? { type: c.current.type, plate: c.current.plate, workerId: c.current.workerId } : { type: 'nenhum', since: rows.filter((r) => r.label === c.label).map((r) => r.at.slice(0, 10)).sort()[0] })),
        linkHist(c));
    };
    const officeOf = (c) => (d.officeByLabel?.[c.label] ? h('div', { class: 'small' }, 'Escritório: ', h('b', d.officeByLabel[c.label].plate), ` ${[d.officeByLabel[c.label].brand, d.officeByLabel[c.label].model].filter(Boolean).join(' ')}`) : null);
    const totals = (c) => h('span', { class: 'small muted' }, `${c.n} abast. · ${num(c.litres, 0)} L · ${eur(c.amount, 0)}`);
    const pending = admin.filter((c) => !c.alias || !c.current), done = admin.filter((c) => c.alias && c.current);
    const rowsDone = done.map((c) => {
      const more = h('tr', { class: 'fvmore', hidden: true }, h('td', { colspan: 6 }, editor(c)));
      return [h('tr', h('td', h('b', cardName(c.label)), h('div', { class: 'muted small' }, `…${end4(c)}`)),
        h('td', linkText(c.current), h('div', { class: 'muted small' }, `desde ${dateLabel(c.current.since)}`), officeOf(c)),
        td(String(c.n), true), td(num(c.litres, 0), true), td(eur(c.amount, 0), true),
        h('td', h('button', { class: 'btn sm', type: 'button', 'aria-expanded': 'false', onclick: (ev) => { more.hidden = !more.hidden; ev.target.setAttribute('aria-expanded', String(!more.hidden)); ev.target.textContent = more.hidden ? 'Editar' : 'Fechar'; } }, 'Editar'))), more];
    }).flat();
    const byMonth = new Map();
    for (const r of rows) { const k = `${r.label}|${r.at.slice(0, 7)}`; const e = byMonth.get(k) ?? { label: r.label, month: r.at.slice(0, 7), n: 0, l: 0, eur: 0 }; e.n++; e.l += r.litres; e.eur += r.amount; byMonth.set(k, e); }
    const byPerson = new Map();
    for (const r of rows.filter((x) => x.person)) { const k = `${r.person}|${r.at.slice(0, 7)}`; const e = byPerson.get(k) ?? { person: r.person, month: r.at.slice(0, 7), n: 0, l: 0, eur: 0, cards: new Set() }; e.n++; e.l += r.litres; e.eur += r.amount; e.cards.add(cardName(r.label)); byPerson.set(k, e); }
    const fold = (title, body) => h('details', { class: 'panel fold' }, h('summary', title), body);
    add(h('p', { class: 'muted small' }, 'O extrato da Cepsa só traz «515798002-», sem a letra: cada cartão distingue-se pelos 4 últimos dígitos. Defina uma vez a letra e a associação (carro, pessoa ou os dois); depois fica guardado e pode ser alterado em «Editar». Com carro, os abastecimentos são cruzados com a Cartrack.'),
      admin.length ? null : h('p', { class: 'muted' }, 'Ainda não apareceram cartões administrativos nos extratos importados.'),
      pending.length ? h('div', { class: 'panel fuadm-pending' }, h('h3', `Por definir (${pending.length})`),
        pending.map((c) => h('div', { class: 'fuadm-card' }, h('div', h('b', cardName(c.label)), ' ', chip('warn', [!c.alias ? 'sem letra' : null, !c.current ? 'sem associação' : null].filter(Boolean).join(' · ')), ' ', totals(c), officeOf(c)), editor(c)))) : null,
      done.length ? table(['Cartão', 'Associação', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }, ''], rowsDone) : null,
      byPerson.size ? fold(`Por pessoa (${new Set([...byPerson.values()].map((e) => e.person)).size})`, table(['Pessoa', 'Mês', 'Cartões', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }],
        [...byPerson.values()].sort((x, y) => x.person.localeCompare(y.person, 'pt') || y.month.localeCompare(x.month)).map((e) => h('tr', h('td', h('b', e.person)), td(monthLabel(e.month)), td([...e.cards].join(', ')), td(String(e.n), true), td(num(e.l, 0), true), td(eur(e.eur, 0), true))))) : null,
      byMonth.size ? fold('Por mês', table(['Cartão', 'Mês', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }], [...byMonth.values()].sort((x, y) => x.label.localeCompare(y.label) || y.month.localeCompare(x.month)).map((e) => h('tr', h('td', h('b', cardName(e.label))), td(monthLabel(e.month)), td(String(e.n), true), td(num(e.l, 0), true), td(eur(e.eur, 0), true))))) : null,
      rows.length ? fold(`Transações (${rows.length})`, fuTable(rows, whenCardCell, vehCell, litresCells, stChip, routeBtn)) : null);
  }
  if (mem.fuTab === 'semcartrack') {
    const g = new Map();
    for (const r of noCt) { const k = `${r.label}|${r.plate}`; const e = g.get(k) ?? { r, n: 0, l: 0, eur: 0 }; e.n++; e.l += r.litres; e.eur += r.amount; g.set(k, e); }
    add(h('p', { class: 'muted small' }, 'Abastecimentos em carros sem centralina Cartrack (carros de funcionário, alugados, ou matrículas que não estão na Cartrack): não há com que comparar, mostram-se os totais.'),
      g.size ? table(['Cartão', 'Viatura', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }], [...g.values()].sort((a, b) => b.eur - a.eur).map((e) => h('tr', cardCell(e.r), vehCell(e.r), td(String(e.n), true), td(num(e.l, 0), true), td(eur(e.eur, 0), true)))) : h('p', { class: 'muted' }, 'Nenhum neste período.'));
  }
  if (mem.fuTab === 'todas') {
    const byVeh = mem.fuView === 'viatura';
    add(h('div', { class: 'toolbar' }, seg([['lista', 'Lista'], ['viatura', 'Por viatura']], byVeh ? 'viatura' : 'lista', (k) => { mem.fuView = k; remember(); render(); })));
    const sorted = R.slice().sort((a, b) => (a.at < b.at ? 1 : -1));
    if (!byVeh) add(fuTable(sorted, whenCardCell, vehCell, litresCells, stChip, routeBtn));
    else {
      // uma linha por viatura (ou pessoa / cartão sem viatura); ao clicar abre os abastecimentos logo por baixo
      const g = new Map();
      for (const r of sorted) {
        const k = r.plate ? `p:${r.plate}` : r.person ? `w:${r.person}` : `c:${r.label}`;
        const e = g.get(k) ?? { k, r, rows: [], l: 0, eur: 0, al: 0, ok: 0 };
        e.rows.push(r); e.l += r.litres; e.eur += r.amount; if (r.status === 'alerta') e.al++; if (r.status === 'ok') e.ok++; g.set(k, e);
      }
      const open = mem.fuOpen ?? (mem.fuOpen = []);
      const list = [...g.values()].sort((a, b) => b.al - a.al || b.eur - a.eur);
      const trs = [];
      for (const e of list) {
        const isOpen = open.includes(e.k);
        const name = e.r.plate ? e.r.plate : e.r.person ? e.r.person : `${cardName(e.r.label)} (sem viatura)`;
        const sub = e.r.plate ? [e.r.model, e.r.person].filter(Boolean).join(' · ') : e.r.person ? 'sem viatura' : FU_KIND[e.r.kind];
        const more = h('tr', { class: 'fvmore', hidden: !isOpen }, h('td', { colspan: 7 }, isOpen ? fuTable(e.rows, whenCardCell, vehCell, litresCells, stChip, routeBtn) : null));
        const row = h('tr', { class: 'link', tabindex: 0, 'aria-expanded': String(isOpen), onclick: () => {
          const i = open.indexOf(e.k); if (i >= 0) open.splice(i, 1); else open.push(e.k); remember();
          const now = open.includes(e.k); row.setAttribute('aria-expanded', String(now)); row.querySelector('.caret').textContent = now ? '▾' : '▸';
          more.hidden = !now; if (now && !more.firstChild.firstChild) more.firstChild.append(fuTable(e.rows, whenCardCell, vehCell, litresCells, stChip, routeBtn));
        }, onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); row.click(); } } },
          h('td', h('span', { class: 'caret' }, isOpen ? '▾' : '▸'), ' ', h('b', name), sub ? h('div', { class: 'muted small' }, sub) : null),
          td(String(e.rows.length), true), td(num(e.l, 0), true), td(eur(e.eur, 0), true),
          h('td', e.al ? chip('bad', `${e.al} alerta${e.al > 1 ? 's' : ''}`) : h('span', { class: 'muted small' }, '—')),
          h('td', { class: 'small muted' }, e.ok ? `${e.ok} conferem` : ''), h('td'));
        trs.push(row, more);
      }
      add(h('p', { class: 'muted small' }, `${list.length} viaturas, pessoas ou cartões sem viatura. Clique numa linha para ver os abastecimentos.`),
        table(['Viatura', { t: 'Abastec.', n: true }, { t: 'Litros', n: true }, { t: '€', n: true }, 'Alertas', 'Cartrack', ''], trs));
    }
  }

  const pct = T.checkable ? Math.round((T.ok / T.checkable) * 100) : null;
  const fb = null; // falta de extrato: aviso «Falta informação» no topo da página
  // um só botão «Ações» em vez de três espalhados
  const fuActions = h('details', { class: 'menu' },
    h('summary', { class: 'btn', 'aria-haspopup': 'menu' }, 'Ações', h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
    h('div', { class: 'menu-pop', role: 'menu' },
      h('button', { type: 'button', onclick: () => fuelPdfReport(d, R, cardName) }, icon('download'), h('span', h('b', 'Exportar PDF'), h('small', 'Viaturas que não coincidem com o escritório e cartões sem viatura'))),
      fuelPane.importBtn ? h('button', { type: 'button', onclick: () => fuelPane.importBtn.click() }, icon('upload'), h('span', h('b', 'Importar combustível'), h('small', 'Extrato .xlsx da Cepsa/Moeve; importar de novo não duplica'))) : null,
      isMaster() ? h('button', { type: 'button', onclick: () => officeImportDialog(d.linkTypes, () => { fuCache = null; render(); }) }, icon('upload'), h('span', h('b', 'Importar controlo de frota'), h('small', 'Excel do escritório: viatura e cartão de combustível (só master)'))) : null));
  fuActions.addEventListener('click', (e) => { if (e.target.closest('.menu-pop button')) fuActions.open = false; });
  return h('div', plateList, fb,
    d.fills.pending ? alert('info', `A copiar da Cartrack os abastecimentos detetados pela centralina para este período: faltam ${d.fills.pending} dia(s) (cerca de 1 min por dia). Até lá, alguns abastecimentos aparecem como «pago sem abastecimento»; atualiza sozinho.`) : null,
    h('div', { class: 'fvstrip' },
      h('span', h('b', String(T.groups)), ' abastecimentos'), h('span', h('b', num(T.litres, 0)), ' L'), h('span', h('b', eur(T.amount, 0))),
      h('span', { title: `${T.ok} de ${T.checkable} verificáveis` }, h('b', pct == null ? '—' : `${pct}%`), ' conferem com a Cartrack'),
      h('a', { href: '#', class: T.alerts ? 'bad' : '', onclick: (e) => { e.preventDefault(); mem.fuTab = 'alertas'; remember(); render(); } }, h('b', String(T.alerts)), ' alertas'),
      h('a', { href: '#', class: T.toLink ? 'bad' : '', onclick: (e) => { e.preventDefault(); mem.fuTab = 'associar'; remember(); render(); } }, h('b', String(T.toLink)), ' cartões de combustível por associar'),
      h('span', { class: 'fvgrow' }), fuActions),
    h('div', { class: 'toolbar' }, seg(tabs, mem.fuTab, (k) => { mem.fuTab = k; remember(); render(); })),
    pane);
}
/** Associar em lote as sugestões fortes (cartão genérico → viatura da frota, desde o primeiro abastecimento que coincide). */
function bulkLinkDialog(list, reload) {
  const rows = list.map((s) => ({ s, cb: h('input', { type: 'checkbox', checked: true, 'aria-label': `Associar ${s.label} a ${s.plate}` }) }));
  const out = h('div', { 'aria-live': 'polite' });
  const count = h('span');
  const upd = () => { count.textContent = `Associar ${rows.filter((r) => r.cb.checked).length} cartões`; };
  for (const r of rows) r.cb.onchange = upd;
  const go = h('button', { class: 'btn pri', type: 'button', onclick: async () => {
    const sel = rows.filter((r) => r.cb.checked);
    if (!sel.length) return;
    go.disabled = true; let ok = 0; const bad = [];
    for (const { s } of sel) {
      out.replaceChildren(h('p', { class: 'small muted' }, `A associar ${ok + bad.length + 1} de ${sel.length}…`));
      try { await api('POST', '/api/frota/combustivel/cartao', { label: s.label, type: 'frota', plate: s.plate, since: s.since }); ok++; } catch (e) { bad.push(`${s.label}: ${e.message}`); }
    }
    dlg.close();
    flash = { kind: bad.length ? 'warn' : 'ok', text: `${ok} cartões associados.${bad.length ? ` Falharam ${bad.length}: ${bad.join('; ')}` : ' Os abastecimentos destes cartões passam a ser conferidos com a centralina.'}`, at: Date.now() };
    fuCache = null; reload(); render();
  } }, count);
  upd();
  const dlg = dialog('Associar sugestões fortes', h('div',
    h('p', { class: 'small muted' }, 'Cada cartão fica associado à viatura sugerida a partir da data do primeiro abastecimento que coincide. Desmarque os que não concordar; pode sempre alterar depois em «Cartões» (fica no histórico). Dois cartões na mesma viatura pode ser troca de cartão a meio do mês ou um cartão a abastecer outro carro.'),
    table(['', 'Cartão', 'Viatura', { t: 'Coincidem', n: true }, 'Desde'], rows.map(({ s, cb }) => h('tr', h('td', cb), h('td', h('b', s.label)), h('td', h('b', s.plate), h('div', { class: 'muted small' }, s.model || ''),
      (() => { const o = list.filter((y) => y.plate === s.plate && y.label !== s.label).map((y) => y.label); return o.length ? chip('warn', `mesma viatura que ${o.join(', ')} — verificar`) : null; })()),
      td(`${s.hits} de ${s.of}`, true), td(dateLabel(s.since))))),
    out, h('div', { class: 'toolbar' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'))));
}
/** Posto por cima do produto (coluna única, compacta). */
const fuPlaceCell = (r) => h('td', { class: 'small fuplace' }, h('div', r.place || '—'), h('div', { class: 'muted' }, r.products.join(' + ')));
function fuTable(rows, whenCardCell, vehCell, litresCells, stChip, routeBtn) {
  return h('div', { class: 'futbl' }, table(['Data · cartão', 'Viatura', 'Posto · produto', { t: 'Extrato (L)', n: true }, { t: 'Cartrack (L)', n: true }, { t: '€', n: true }, 'Estado', ''], rows.map((r) => h('tr',
    whenCardCell(r), vehCell(r), fuPlaceCell(r),
    ...litresCells(r), td(eur(r.amount, 2), true), h('td', stChip(r)), h('td', routeBtn(r))))));
}

// ---------- Quilometragem (separador do Rastreio) e Configurações da frota (regras «X km em N dias») ----------
let kmCache = null; // { at, data }
/** Contador no separador «Quilometragem» (viaturas com alerta por tratar). */
const kmTabCount = () => fvBadges();
const ruleLabel = (r) => `${num(r.km, 0)} km em ${r.days} dias`;

/** Janela «Configurações da frota»: regras de alerta de quilometragem (master e gestores). */
/** Histórico da frota: quem mudou o quê e quando (só master). Filtros próprios, independentes do período do topo. */
function fvHistorico(pane) {
  const f = mem.fvLog ?? (mem.fvLog = { q: '', user: '', kind: '', from: '', to: '' });
  const q = h('input', { type: 'search', value: f.q, placeholder: 'Matrícula, cartão ou texto…', 'aria-label': 'Pesquisar no histórico', style: 'min-width:220px' });
  const user = h('select', { 'aria-label': 'Utilizador' }, h('option', { value: '' }, 'Todos os utilizadores'));
  const kind = h('select', { 'aria-label': 'Tipo' }, h('option', { value: '' }, 'Todos os tipos'));
  const from = h('input', { type: 'date', value: f.from, 'aria-label': 'Desde' }), to = h('input', { type: 'date', value: f.to, 'aria-label': 'Até' });
  const out = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  let seq = 0, timer;
  const load = async () => {
    Object.assign(f, { q: q.value.trim(), user: user.value, kind: kind.value, from: from.value, to: to.value }); remember();
    const my = ++seq, qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    let d; try { d = await api('GET', `/api/frota/historico?${qs}`); } catch (e) { out.replaceChildren(alert('bad', e.message)); return; }
    if (my !== seq) return;
    if (user.options.length === 1) for (const x of d.users) user.append(h('option', { value: x, selected: x === f.user }, x));
    if (kind.options.length === 1) for (const [k, l] of Object.entries(d.kinds)) kind.append(h('option', { value: k, selected: k === f.kind }, l));
    const rebuilt = d.rows.some((r) => r.rebuilt);
    out.replaceChildren(
      d.rows.length ? table(['Quando', 'Utilizador', 'Tipo', 'Viatura / cartão', 'O que mudou'], d.rows.map((r) => h('tr',
        td(`${new Date(r.at).toLocaleDateString('pt-PT')} ${new Date(r.at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}`), td(r.user_name || '—'), td(d.kinds[r.kind] ?? r.kind),
        h('td', r.plate ? h('b', r.plate) : null, r.card ? h('div', { class: 'muted small' }, r.card.replace(/^(\d{6,})-(\d{4})$/, '$1 · …$2')) : null, !r.plate && !r.card ? '—' : null),
        h('td', { style: 'white-space:normal;min-width:280px' }, r.summary, r.rebuilt ? h('div', { class: 'muted small' }, 'reconstruído (anterior ao histórico)') : null))))
        : h('p', { class: 'muted' }, 'Nada no histórico com estes filtros.'),
      d.rows.length >= 500 ? h('p', { class: 'muted small' }, 'Mostram-se as 500 alterações mais recentes. Use os filtros para ver mais antigas.') : null,
      rebuilt ? h('p', { class: 'muted small' }, 'As linhas «reconstruído» vêm do que já estava guardado antes de existir o histórico: mostram o último estado conhecido, com a data e o utilizador dessa altura.') : null);
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  for (const x of [user, kind, from, to]) x.addEventListener('change', load);
  pane.append(h('p', { class: 'muted small' }, 'Alterações feitas no rastreio de viaturas: cartões e letras, combustível das viaturas, regras e alertas de quilometragem, configuração de alertas e extratos importados. Só o master vê esta página.'),
    h('div', { class: 'toolbar' }, q, user, kind, h('label', { class: 'small' }, 'De ', from), h('label', { class: 'small' }, 'até ', to)), out);
  load();
}

function fleetSettingsBody(onChange) {
  const list = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  const draw = async () => {
    let d;
    try { d = await api('GET', '/api/frota/km/regras'); } catch (e) { list.replaceChildren(alert('bad', e.message)); return; }
    const row = (r) => {
      const km = h('input', { type: 'number', min: 100, step: 100, value: r?.km ?? 5000, 'aria-label': 'Km', style: 'width:110px' });
      const days = h('input', { type: 'number', min: 1, max: 92, value: r?.days ?? 30, 'aria-label': 'Dias', style: 'width:80px' });
      const on = h('input', { type: 'checkbox', checked: r ? !!r.active : true, 'aria-label': 'Ativa' });
      const out = h('span', { class: 'small' });
      const save = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        try { await api('POST', '/api/frota/km/regras', { id: r?.id, km: km.value, days: days.value, active: on.checked }); kmCache = null; onChange?.(); draw(); }
        catch (e) { out.textContent = e.message; }
      } }, r ? 'Guardar' : 'Adicionar');
      return h('div', { class: 'kmrule' }, h('span', 'Alertar quando uma viatura fizer mais de'), km, h('span', 'km em'), days, h('span', 'dias'),
        h('label', { class: 'small' }, on, ' ativa'), save,
        r ? h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Apagar regra', onclick: async () => { if (confirm(`Apagar a regra «${ruleLabel(r)}»?`)) { await api('POST', '/api/frota/km/regras/apagar', { id: r.id }); kmCache = null; onChange?.(); draw(); } } }, '✕') : null, out);
    };
    list.replaceChildren(
      h('p', { class: 'muted small' }, 'A contagem é sempre dos últimos N dias (janela móvel), com os km das viagens da Cartrack. Exemplo: «5 000 km em 30 dias» e «10 000 km em 60 dias» (dois meses seguidos acima de 5 000 km/mês). Depois de um alerta ser marcado como tratado, a contagem dessa regra para essa viatura recomeça nessa data.'),
      ...d.rules.map(row), h('h3', 'Nova regra'), row(null));
  };
  draw();
  return h('div', { class: 'kmset' }, h('section', { class: 'fvset' }, h('h2', 'Alertas'), alertCatalogSection(onChange)), h('section', { class: 'fvset' }, h('h2', 'Regras de quilometragem'), list), h('section', { class: 'fvset' }, h('h2', 'Combustível de cada viatura'), fuelTypesSection(onChange)));
}

/** Combustível de cada viatura (a Cartrack não o indica): usado no alerta «combustível errado». Pré-preenchido com a sugestão dos extratos. */
function fuelTypesSection(onChange) {
  const box = h('div', h('p', { class: 'muted' }, 'A carregar as viaturas…'));
  const draw = async () => {
    let d;
    try { d = await api('GET', '/api/frota/combustivel/tipos'); } catch (e) { box.replaceChildren(alert('bad', e.message)); return; }
    const opts = (cur) => [h('option', { value: '' }, '— por definir —'), ...Object.entries(d.types).map(([k, l]) => h('option', { value: k, selected: cur === k }, l))];
    const pending = d.vehicles.filter((v) => !v.fuel && v.suggestion);
    const out = h('span', { class: 'small', 'aria-live': 'polite' });
    const save = async (items) => { try { await api('POST', '/api/frota/combustivel/tipos', { items }); fuCache = null; onChange?.(); draw(); } catch (e) { out.textContent = e.message; } };
    const rows = d.vehicles.map((v) => {
      const sel = h('select', { 'aria-label': `Combustível de ${v.plate}`, onchange: (e) => save([{ plate: v.plate, fuel: e.target.value }]) }, opts(v.fuel));
      return h('tr', { 'data-q': plain(`${v.plate} ${v.model}`).replace(/[\s-]/g, '') },
        h('td', h('b', v.plate), h('div', { class: 'muted small' }, [v.model, v.tank ? `depósito ${num(v.tank, 0)} L` : null].filter(Boolean).join(' · '))),
        h('td', sel),
        h('td', { class: 'small' }, v.fuel ? h('span', { class: 'muted' }, `por ${v.by ?? '—'}`) : v.suggestion ? h('span', chip('warn', `sugestão: ${FU_TYPE[v.suggestion]}`), h('span', { class: 'muted' }, ` (${v.fills} abastec.)`), ' ', h('button', { class: 'btn sm', type: 'button', onclick: () => save([{ plate: v.plate, fuel: v.suggestion }]) }, 'Confirmar')) : h('span', { class: 'muted' }, 'sem abastecimentos nos extratos')));
    });
    const tbl = table(['Viatura', 'Combustível', 'Sugestão dos extratos'], rows);
    const find = h('input', { type: 'search', placeholder: 'Pesquisar matrícula ou modelo', 'aria-label': 'Pesquisar viatura', style: 'width:240px', oninput: (e) => { const k = plain(e.target.value).replace(/[\s-]/g, ''); for (const r of rows) r.hidden = !!k && !r.dataset.q.includes(k); } });
    box.replaceChildren(
      h('p', { class: 'muted small' }, 'A Cartrack não indica o combustível. Com ele definido, o alerta «combustível errado» compara com o combustível real da viatura (sem ele, usa o habitual dos extratos). Elétrico: qualquer abastecimento de combustível é alerta.'),
      h('div', { class: 'toolbar' }, find, pending.length ? h('button', { class: 'btn sm', type: 'button', onclick: () => { if (confirm(`Confirmar as ${pending.length} sugestões de uma vez?\n\nA sugestão é o combustível mais pago com o cartão da viatura. Se um cartão estiver a abastecer outro carro, a sugestão fica errada (ex.: uma carrinha a gasóleo com sugestão «Gasolina»). Verifique primeiro as que não batem com o modelo.`)) save(pending.map((v) => ({ plate: v.plate, fuel: v.suggestion }))); } }, `Confirmar as ${pending.length} sugestões`) : null,
        h('span', { class: 'small muted' }, `${d.vehicles.filter((v) => v.fuel).length} de ${d.vehicles.length} definidas`), out),
      tbl);
  };
  draw();
  return box;
}

function kmPane(pane, openRoute) {
  const box = h('div', h('p', { class: 'muted' }, 'A carregar a quilometragem…'));
  pane.append(box);
  const load = async (force = false) => {
    await null; // idem: com cache, esperar que a secção já esteja na página
    let d;
    try { d = !force && kmCache && Date.now() - kmCache.at < 60e3 ? kmCache.data : await api('GET', '/api/frota/km'); kmCache = { at: Date.now(), data: d }; }
    catch (e) { box.replaceChildren(alert('bad', e.message)); return; }
    if (!box.isConnected) return;
    kmTabCount(d);
    if (d.tripsPending) { box.replaceChildren(alert('info', `A copiar da Cartrack as viagens dos últimos dias: faltam ${d.tripsPending} dia(s). Continua sozinho…`)); kmCache = null; setTimeout(() => box.isConnected && load(true), 500); return; }
    const rules = d.rules.filter((r) => r.active);
    const handle = (a, cell) => {
      const note = h('input', { type: 'text', placeholder: 'O que foi feito (ex.: trocada para a obra de Gijón)', 'aria-label': 'Nota', style: 'min-width:260px' });
      const out = h('span', { class: 'small' });
      cell.replaceChildren(h('span', { class: 'fuform' }, note, h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        try { await api('POST', '/api/frota/km/tratar', { plate: a.plate, rules: a.rules, note: note.value }); load(true); } catch (e) { out.textContent = e.message; }
      } }, 'Marcar como tratado'), out));
      note.focus();
    };
    box.replaceChildren(
      h('div', { class: 'toolbar' }, h('a', { class: 'btn sm ghost', href: '#/rastreioviaturas/configuracoes' }, icon('gear'), ' Editar regras'),
        h('span', { class: 'small muted' }, rules.length ? `Regras ativas: ${rules.map(ruleLabel).join(' · ')} — contam sempre os últimos dias até hoje (não mudam com o período escolhido no topo)` : 'Ainda não há regras: abra «Configurações da frota» para criar (ex.: 5 000 km em 30 dias).')),
      h('h3', `Viaturas acima do limite (${d.alerts.length})`),
      d.alerts.length ? table(['Viatura', 'Regra', { t: 'Km na janela', n: true }, { t: 'Km/dia', n: true }, 'Desde', 'Tratar'], d.alerts.map((a) => {
        const cell = h('td', h('button', { class: 'btn sm', type: 'button', onclick: () => handle(a, cell) }, 'Tratar…'), ' ', h('button', { class: 'btn sm ghost', type: 'button', onclick: () => openRoute(a.plate) }, 'Rota'));
        return h('tr', h('td', h('b', a.plate), h('div', { class: 'muted small' }, a.model || '—')), h('td', ruleLabel({ km: a.limit, days: a.days }), a.rules.length > 1 ? h('div', { class: 'muted small' }, 'também: ' + a.rules.slice(1).map((x) => `${num(x.km, 0)} km / ${x.days} dias (limite ${num(x.limit, 0)})`).join(' · ')) : null),
          h('td', { class: 'n' }, chip('bad', `${num(a.km, 0)} km`), h('div', { class: 'muted small' }, `${Math.round((a.km / a.limit) * 100)}% do limite`)),
          td(num(a.perDay, 0), true), td(a.resetByHandling ? `${dateLabel(a.since.slice(0, 10))} (tratado)` : `últimos ${a.days} dias`), cell);
      })) : h('p', { class: 'muted' }, rules.length ? 'Nenhuma viatura acima dos limites.' : '—'),
      h('details', { class: 'panel fold', open: !d.alerts.length }, h('summary', 'Km por viatura'),
        table(['Viatura', { t: 'Últimos 30 dias', n: true }, ...rules.map((r) => ({ t: ruleLabel(r), n: true }))], d.vehicles.map((v) => h('tr',
          h('td', h('b', v.plate), ' ', v.kind === 'van' ? chip('s', 'carrinha') : null, h('div', { class: 'muted small' }, v.model || '—')), td(num(v.km30, 0), true),
          ...rules.map((r) => h('td', { class: `n${v.windows[r.id] > r.km ? ' fvbad' : v.windows[r.id] > r.km * 0.8 ? ' fvwarn' : ''}` }, num(v.windows[r.id] ?? 0, 0))))))),
      d.handled.length ? h('details', { class: 'panel fold' }, h('summary', `Alertas tratados (${d.handled.length})`),
        table(['Data', 'Viatura', 'Regra', { t: 'Km', n: true }, 'O que foi feito', 'Por'], d.handled.map((x) => { const r = d.rules.find((y) => y.id === x.rule); return h('tr',
          td(fleetWhen(new Date(x.at))), h('td', h('b', x.plate)), td(r ? ruleLabel(r) : 'regra apagada'), td(x.km == null ? '—' : num(x.km, 0), true), td(x.note), td(x.by)); }))) : null);
  };
  load();
}

/** Rota de uma viatura: dia / semana / período, mapa com o percurso e lista das viagens. */
function fleetRoute(box, v, day, from, to) {
  const st = { mode: 'dia', day: day ?? (v.lastMove ? isoDay(new Date(Math.min(+new Date(v.lastMove), +to - 1))) : isoDay(new Date())), from: isoDay(from), to: isoDay(new Date(+to - 1)) };
  const mapEl = h('div', { class: 'map fvmap' });
  const info = h('div', { class: 'small muted', 'aria-live': 'polite' });
  const list = h('div');
  const bar = h('div', { class: 'toolbar' });
  let m = null, layer = null;
  const range = () => {
    if (st.mode === 'dia') return [dayStart(st.day), new Date(+dayStart(st.day) + 864e5)];
    if (st.mode === 'semana') { const d = dayStart(st.day), wd = (d.getDay() + 6) % 7; const a = new Date(+d - wd * 864e5); return [a, new Date(+a + 7 * 864e5)]; }
    return [dayStart(st.from), new Date(+dayStart(st.to) + 864e5)];
  };
  const drawBar = () => bar.replaceChildren(
    seg([['dia', 'Dia'], ['semana', 'Semana'], ['periodo', 'Período']], st.mode, (k) => { st.mode = k; drawBar(); load(); }),
    st.mode === 'periodo'
      ? h('span', { class: 'fvdates' }, h('input', { type: 'date', value: st.from, max: isoDay(new Date()), 'aria-label': 'De', onchange: (e) => { st.from = e.target.value; load(); } }), ' até ',
        h('input', { type: 'date', value: st.to, max: isoDay(new Date()), 'aria-label': 'Até', onchange: (e) => { st.to = e.target.value; load(); } }))
      : h('span', { class: 'fvdates' },
        h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Anterior', onclick: () => { st.day = isoDay(new Date(+dayStart(st.day) - (st.mode === 'semana' ? 7 : 1) * 864e5)); drawBar(); load(); } }, '‹'),
        h('input', { type: 'date', value: st.day, max: isoDay(new Date()), 'aria-label': st.mode === 'semana' ? 'Um dia da semana' : 'Dia', onchange: (e) => { st.day = e.target.value; load(); } }),
        h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Seguinte', onclick: () => { st.day = isoDay(new Date(Math.min(Date.now(), +dayStart(st.day) + (st.mode === 'semana' ? 7 : 1) * 864e5))); drawBar(); load(); } }, '›')));
  let seq = 0;
  const load = async () => {
    const [a, b] = range(), my = ++seq;
    if (+b - +a > 31 * 864e5) { info.textContent = 'Escolha no máximo 31 dias.'; return; }
    info.textContent = 'A carregar a rota da Cartrack…';
    let r;
    try { r = await api('GET', `/api/frota/rota?plate=${encodeURIComponent(v.plate)}&from=${encodeURIComponent(a.toISOString())}&to=${encodeURIComponent(new Date(Math.min(+b, Date.now())).toISOString())}`); }
    catch (e) { if (my === seq) info.textContent = e.message; return; }
    if (my !== seq || !box.isConnected) return;
    drawRoute(r);
  };
  const drawRoute = (r) => {
    if (layer) layer.remove();
    layer = L.featureGroup().addTo(m);
    const P = r.points;
    // uma linha por viagem (pontos entre o início e o fim), para não ligar o fim de uma ao início da seguinte com uma reta
    const tripLines = new Map(); // índice da viagem → linha
    r.trips.forEach((t, i) => { const s = P.filter((p) => p[3] >= t.start && p[3] <= (t.end ?? t.start)).map((p) => [p[0], p[1]]); if (s.length > 1) tripLines.set(i, L.polyline(s, { color: '#2563eb', weight: 4, opacity: 0.85 }).addTo(layer)); });
    if (!tripLines.size && P.length > 1) L.polyline(P.map((p) => [p[0], p[1]]), { color: '#2563eb', weight: 4, opacity: 0.85 }).addTo(layer);
    // acima do limite da estrada: troços a vermelho por cima da linha azul (passar o rato mostra a velocidade máxima do troço)
    const over = P.filter((p) => p[4]);
    let run = [];
    const flush = () => { if (run.length) { const top = run.reduce((x, p) => (p[2] > x[2] ? p : x), run[0]); const pts = run.length > 1 ? run.map((p) => [p[0], p[1]]) : [[run[0][0], run[0][1]], [run[0][0], run[0][1]]];
      L.polyline(pts, { color: '#dc2626', weight: 6, opacity: 0.9 }).bindTooltip(`${top[2]} km/h${top[5] ? ` (limite ${top[5]})` : ''} · ${fleetWhen(new Date(top[3]))}`, { sticky: true }).addTo(layer); } run = []; };
    P.forEach((p, i) => { if (p[4]) { if (!run.length && i > 0 && !P[i - 1][4]) run.push(P[i - 1]); run.push(p); } else flush(); });
    flush();
    const overShare = P.length ? Math.round((over.length / P.length) * 100) : 0;
    if (P.length) {
      L.circleMarker([P[0][0], P[0][1]], { radius: 7, color: '#fff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 }).bindTooltip(`Início · ${fleetWhen(new Date(P[0][3]))}`).addTo(layer);
      const z = P.at(-1); L.circleMarker([z[0], z[1]], { radius: 7, color: '#fff', weight: 2, fillColor: '#111827', fillOpacity: 1 }).bindTooltip(`Fim · ${fleetWhen(new Date(z[3]))}`).addTo(layer);
      m.fitBounds(layer.getBounds().pad(0.1), { maxZoom: 15 });
    }
    const T = r.trips, km = T.reduce((s, t) => s + t.km, 0), mx = Math.max(0, ...T.map((t) => t.max ?? 0));
    const drv = T.reduce((s, t) => s + Math.max(0, t.secs - t.idle), 0) / 3600;
    const nc = T.filter((t) => !t.driver).length;
    info.textContent = T.length ? `${T.length} viagens${nc ? ` (${nc} sem motorista identificado)` : ''} · ${num(km, 0)} km · velocidade média ${drv > 0.05 ? Math.round(km / drv) : '—'} km/h · pico ${mx || '—'} km/h · ${over.length ? `${overShare}% do percurso acima do limite (a vermelho)` : 'sem excessos registados'}` : 'Sem viagens neste período.';
    const dur = (s) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)} h ` : ''}${Math.round((s % 3600) / 60)} min`;
    list.replaceChildren(T.length ? table(['Início', 'Fim', 'Duração', { t: 'Km', n: true }, { t: 'Pico', n: true }, 'Motorista', 'De → Para'],
      T.map((t, i) => h('tr', { class: 'link', title: 'Mostrar esta viagem no mapa', onclick: () => { const pl = tripLines.get(i); if (pl) { m.fitBounds(pl.getBounds().pad(0.2)); tripLines.forEach((x) => x.setStyle({ color: x === pl ? '#f59e0b' : '#2563eb' })); pl.bringToFront(); } } },
        td(fleetWhen(new Date(t.start))), td(t.end ? new Date(t.end).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—'), td(dur(t.secs)),
        td(num(t.km, 1), true), h('td', { class: `n${t.max >= 140 ? ' fvbad' : t.max >= 120 ? ' fvwarn' : ''}` }, t.max == null ? '—' : `${t.max} km/h`),
        h('td', t.driver ? t.driver : chip('bad', 'sem motorista')),
        h('td', { class: 'small' }, `${t.from || '—'} → ${t.to || '—'}`)))) : null);
  };
  box.replaceChildren(h('section', { class: 'panel fvsec fvroute' },
    h('div', { class: 'head' }, h('div', h('h2', `Rota · ${v.plate}`), h('div', { class: 'muted small' }, [v.model, v.colour].filter(Boolean).join(' · '))),
      h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Fechar rota', onclick: () => { if (m) { m.remove(); maps = maps.filter((x) => x !== m); } box.replaceChildren(); } }, '✕')),
    bar, info, mapEl, list));
  drawBar();
  if (m) m.remove();
  m = makeMap(mapEl, [41.9, -4.5], 6);
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  load();
}
const TABS = [['ocupantes', 'Ocupantes'], ['custos', 'Custos'], ['dados', 'Dados'], ['patrimonio', 'Património'], ['investimentos', 'Investimentos'], ['carencias', 'Carências'], ['historico', 'Histórico']];
function viewHouse(id) {
  const x = house(id);
  if (!x) return h('div', alert('bad', 'Alojamento inexistente ou fora da sua delegação.'), h('a', { href: '#/' }, '← Voltar'));
  if (isDir()) return viewHouseDir(x);
  const s = stats(x), occ = occupantsNow(x.id), url = mapUrl(x);
  const tabs = TABS.filter(([k]) => k !== 'historico' || !noAudit());
  const tab = tabs.some(([k]) => k === mem.tab) ? mem.tab : 'ocupantes';
  const body = { ocupantes: tabOccupants, custos: tabCosts, dados: tabData, patrimonio: tabAssets, investimentos: tabInvest, carencias: tabGraces, historico: tabHistory }[tab](x, s, occ);
  // vindo de um alerta: abre o formulário de edição ou desce até ao mapa / aos ocupantes
  if (goAlert?.id === x.id) {
    const g = goAlert.go; goAlert = null;
    mounts.push(() => setTimeout(() => {
      if (g === 'editar' && !RO()) { openHouseForm(x); return; }
      document.querySelector(g === 'mapa' ? '.map.mini' : '.tabs')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60));
  }
  return h('div',
    h('a', { href: `#/d/${x.delegation}`, class: 'back' }, icon('back'), delLabel(x.delegation)),
    h('div', { class: 'head' },
      h('div', h('h1', x.name), h('div', { class: 'sub' }, statusChip(x), h('span', [x.code, x.building ? `Edifício ${x.building}` : null, x.region, delLabel(x.delegation)].filter(Boolean).join(' · ')))),
      h('div', { class: 'acts' },
        url ? h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, icon('pin'), 'Ver no mapa', icon('ext')) : null,
        (() => { const n = (D.maintOpen ?? []).filter((i) => i.house_id === x.id).length;
          return n ? h('a', { class: 'btn', href: '#/manutencao', onclick: () => { mem.mtQ = x.name; mem.mtSt = 'abertas'; mem.mtTab = 'pend'; remember(); } }, icon('tool'), `${n} pendência${n > 1 ? 's' : ''}`) : null; })(),
        canEditH(x) ? h('a', { class: 'btn', href: `#/vistoria/${x.id}` }, icon('check'), 'Vistoria') : null,
        W(h('button', { class: 'btn', onclick: () => openHouseForm(x), title: '' }, icon('edit'), 'Editar')))),
    deductBanner(x),
    ...houseAlerts(x).map((a) => alert(a.level === 'bad' ? 'bad' : 'warn', a.text + '.')),
    h('div', { class: 'kpis' },
      kpi(h('span', icon('bed'), 'Ocupação'), h('span', num(s.used), s.cap != null ? h('small', ` / ${s.cap}`) : null), x.rooms != null ? `${x.rooms} quartos` : null, '', occBar(s.used, s.cap)),
      kpi('Camas livres', s.free ?? '—', s.free !== null && s.free < 0 ? 'acima da lotação' : null, s.free !== null && s.free < 0 ? 'bad' : ''),
      kpi('Custo mensal', eur(s.cost, 0), monthLabel(thisMonth())),
      kpi('Custo por pessoa', eur(s.perPerson, 0), 'custo ÷ alojados hoje', 'main')),
    locationBlock(x),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => { mem.tab = k; remember(); render(); } }, l))),
    body);
}
/** Número para o WhatsApp: só algarismos com indicativo; sem indicativo, o do país da delegação (Porto 351, resto 34). */
function waNumber(phone, delegation) {
  let d = String(phone ?? '').split('/')[0].trim();
  const plus = d.startsWith('+') || d.startsWith('00');
  d = d.replace(/\D/g, '').replace(/^00/, '');
  if (!d) return null;
  if (!plus && d.length === 9) d = (delegation === 'porto' ? '351' : '34') + d;
  return d.length >= 8 ? d : null;
}
const weekStart = () => { const t = new Date(); const k = (t.getDay() + 6) % 7; t.setDate(t.getDate() - k); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };
/** Último pedido de lista de um alojamento e o seu estado nesta semana. */
function checkinState(x) {
  const c = (D.checkins ?? []).filter((k) => k.house_id === x.id && k.status !== 'arquivado').sort((a, b) => b.id - a.id)[0];
  const ws = weekStart();
  if (c?.status === 'respondido') return { key: 'responder', c, text: `Resposta por aplicar (${dateLabel(c.answered_at.slice(0, 10))})` };
  if (c && (c.applied_at ?? c.answered_at ?? '') >= ws && c.status === 'aplicado') return { key: 'ok', c, text: `Lista desta semana aplicada (${dateLabel(c.applied_at.slice(0, 10))})` };
  if (c && c.status === 'aberto' && c.created_at.slice(0, 10) >= ws && c.expires_at > new Date().toISOString()) return { key: 'enviado', c, text: c.sent_at ? `Pedido enviado a ${dateLabel(c.sent_at.slice(0, 10))}, à espera de resposta` : 'Pedido criado, por enviar' };
  return { key: 'pedir', c, text: 'Lista desta semana por pedir' };
}
function personRow(x, s, st, rooms) {
  const w = worker(st.worker_id), resp = x.responsible_id === st.worker_id;
  return h('div', { class: `person${resp ? ' resp' : ''}` }, h('div', { class: 'avatar' }, initials(w?.name ?? '?')),
    h('div', { class: 'info' }, h('b', w?.name ?? '—', resp ? h('span', { class: 'chip s-ok badge' }, '★ Responsável') : null),
      h('span', [w?.profession, `desde ${dateLabel(st.start_date)}`, st.entry_reason, w?.company].filter(Boolean).join(' · ')),
      h('span', { class: 'small' }, w?.phone ? telLink(w.phone) : h('span', { class: 'chip warn' }, 'Sem telefone'), w?.language ? h('span', { class: 'muted' }, ` · ${w.language === 'pt' ? 'português' : 'espanhol'}`) : null)),
    h('span', { class: 'muted small' }, s.perPerson != null ? `${eur(s.perPerson, 0)}/mês` : ''),
    W(h('span', { class: 'inl' },
      resp ? null : h('button', { class: 'btn sm ghost', title: 'Nomear responsável deste alojamento', onclick: () => act(() => api('PUT', `/api/houses/${x.id}/responsible`, { worker_id: st.worker_id }), `${w?.name} é agora o responsável.`) }, '★'),
      rooms.length ? h('button', { class: 'btn sm', onclick: () => openMoveRoom(st, x) }, 'Quarto') : null,
      h('button', { class: 'btn sm', onclick: () => openLeave(st, 'saida') }, 'Saída'), h('button', { class: 'btn sm', onclick: () => openLeave(st, 'transferir') }, 'Transferir'))));
}
/** Responsável primeiro; depois por nome. */
const byResp = (x) => (a, b) => (b.worker_id === x.responsible_id) - (a.worker_id === x.responsible_id) || workerName(a.worker_id).localeCompare(workerName(b.worker_id));
/** Barra do responsável e da lista semanal. */
function responsibleBar(x, occ) {
  const r = x.responsible_id ? worker(x.responsible_id) : null, cs = checkinState(x);
  return h('div', { class: 'respbar' },
    h('div', h('b', r ? `Responsável: ${r.name}` : 'Sem responsável'), h('span', { class: 'muted small' }, r ? ` · ${r.phone || 'sem telefone'} · ${cs.text}` : ' · nomeie um dos ocupantes com ★ — é quem confirma a lista toda a semana')),
    W(r && occ.length ? h('button', { class: `btn ${cs.key === 'pedir' ? 'pri' : ''}`, onclick: () => openCheckin(x) }, icon('list'), 'Pedir lista (WhatsApp)') : null));
}
function tabOccupants(x, s, occ) {
  occ = [...occ].sort(byResp(x));
  const rooms = roomsOf(x.id);
  const review = checkinReview(x);
  const head = h('div', { class: 'head' }, h('h2', `Alojados hoje · ${occ.length}${s.cap != null ? `/${s.cap}` : ''}${rooms.length ? ` · ${rooms.length} quartos` : ''}`), W(h('button', { class: 'btn pri', onclick: () => openEnter(x) }, icon('enter'), 'Dar entrada')));
  if (rooms.length) {
    const none = occ.filter((st) => !st.room_id || !rooms.some((r) => r.id === st.room_id));
    return h('div', review, h('section', { class: 'panel' }, head, occ.length ? responsibleBar(x, occ) : null,
      h('div', { class: 'roomgrid' }, rooms.map((r) => {
        const inRoom = occ.filter((st) => st.room_id === r.id), free = r.beds - inRoom.length;
        const st = free < 0 ? 'over' : free === 0 ? (r.beds ? 'full' : 'off') : 'ok';
        return h('div', { class: `room s-${st}` },
          h('div', { class: 'rh' }, h('b', r.name), h('span', { class: `chip s-${st}` }, `${inRoom.length}/${r.beds}${free > 0 ? ` · ${free} livre${free === 1 ? '' : 's'}` : free < 0 ? ` · ${-free} a mais` : ' · completo'}`)),
          inRoom.length ? h('div', { class: 'people' }, inRoom.map((o) => personRow(x, s, o, rooms))) : h('p', { class: 'muted small' }, r.beds ? 'Vazio' : 'Sem camas'));
      })),
      none.length ? h('div', { class: 'room s-unknown' }, h('div', { class: 'rh' }, h('b', 'Sem quarto atribuído'), chip('warn', String(none.length))),
        h('div', { class: 'people' }, none.map((o) => personRow(x, s, o, rooms)))) : null));
  }
  return h('div', review, h('section', { class: 'panel' }, head,
    occ.length ? [responsibleBar(x, occ), h('div', { class: 'people' }, occ.map((st) => personRow(x, s, st, rooms)))]
      : occUnknown(x) ? h('div', alert('warn', 'Ocupação por registar: este alojamento nunca teve entradas registadas, por isso não se sabe se está vazio.'),
          RO() ? null : h('div', { class: 'sp' }, h('button', { class: 'btn', onclick: () => confirm(`Confirma que «${x.name}» está vazio hoje?`) && act(() => api('POST', `/api/houses/${x.id}/confirm-empty`, {}), 'Confirmado: alojamento vazio.') }, 'Confirmar que está vazio'),
            h('span', { class: 'muted small' }, ' ou dê entrada a quem lá está.')))
      : h('p', { class: 'muted' }, 'Ninguém alojado.')));
}
/** Mensagem do pedido de lista (no idioma do responsável; «bom dia» até às 12h, depois «boa tarde»). */
function checkinMessage(x, r, url) {
  const am = new Date().getHours() < 12, first = (r.name || '').split(' ')[0];
  const nm = first ? first.charAt(0) + first.slice(1).toLowerCase() : '';
  return r.language === 'pt'
    ? `${am ? 'Bom dia' : 'Boa tarde'}${nm ? `, ${nm}` : ''}. Clica no link e confirma quem está contigo no alojamento «${x.name}»:\n${url}\n\nSe o link não abrir, guarda o meu contacto ou copia o link e cola no navegador.`
    : `${am ? 'Buenos días' : 'Buenas tardes'}${nm ? `, ${nm}` : ''}. Haz clic en el enlace y confirma quién está contigo en el alojamiento «${x.name}»:\n${url}\n\nSi el enlace no se abre, guarda mi contacto o copia el enlace y pégalo en el navegador.`;
}
/** Pedir a lista ao responsável: cria um link único (7 dias) e abre o WhatsApp com a mensagem escrita. */
async function openCheckin(x) {
  const r = worker(x.responsible_id);
  const box = msgBox();
  const d = dialog(`Pedir lista · ${x.name}`, h('p', { class: 'muted' }, 'A preparar o link…'));
  let c;
  try { c = await api('POST', `/api/houses/${x.id}/checkin`, {}); } catch (e) { d.querySelector('.db').replaceChildren(alert('bad', e.message)); return; }
  const text = h('textarea', { rows: 6, 'aria-label': 'Mensagem' }); text.value = checkinMessage(x, r, c.url);
  const num = waNumber(r.phone, x.delegation);
  const wa = () => `https://wa.me/${num}?text=${encodeURIComponent(text.value)}`;
  const sent = () => api('POST', `/api/checkins/${c.id}/sent`, {}).then(reload).then(() => render()).catch(() => {});
  d.querySelector('.db').replaceChildren(h('div', { class: 'form' },
    h('p', { class: 'help full' }, `Para ${r.name}${r.phone ? ` (${r.phone})` : ''} · ${r.language === 'pt' ? 'português' : 'espanhol'}${r.language ? '' : ' (idioma por definir: espanhol)'}. O link é só deste alojamento e vale 7 dias; a resposta aparece na ficha para aplicar.`),
    num ? null : h('div', { class: 'full' }, alert('warn', 'O responsável não tem telefone válido: copie a mensagem e envie por outro meio, ou acrescente o telefone na ficha do funcionário.')),
    h('label', { class: 'f full' }, 'Mensagem (pode alterar)', text),
    box,
    h('div', { class: 'acts' },
      h('button', { type: 'button', class: 'btn', onclick: async (e) => { try { await navigator.clipboard.writeText(text.value); e.target.textContent = 'Copiada'; sent(); } catch { box.replaceChildren(alert('bad', 'Não foi possível copiar: selecione o texto e copie à mão.')); } } }, 'Copiar mensagem'),
      num ? h('a', { class: 'btn pri', href: wa(), target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.currentTarget.href = wa(); sent(); } }, 'Abrir WhatsApp') : h('span'))));
}
/** Alojamentos a quem pedir a lista: ocupados, com responsável; por omissão só os que ainda não têm pedido esta semana. */
function checkinTargets(del, resend = false) {
  return D.houses.filter((x) => x.active && (!del || x.delegation === del) && x.responsible_id && occupantsNow(x.id).length)
    .filter((x) => { const k = checkinState(x).key; return k === 'pedir' || (resend && k === 'enviado'); })
    .sort((a, b) => a.delegation.localeCompare(b.delegation) || a.name.localeCompare(b.name, 'pt', { numeric: true }));
}
/**
 * «Pedir a todos»: fila em sequência. Cria todos os links no início (o WhatsApp tem de abrir logo no clique,
 * senão o navegador bloqueia) e depois: «Abrir WhatsApp e seguinte» → o utilizador carrega em Enviar no WhatsApp → volta e continua.
 */
function openCheckinQueue(del = null) {
  const d = dialog(`Pedir listas aos responsáveis${del ? ` · ${delLabel(del)}` : ''}`, h('div'));
  d.classList.add('wide');
  const body = d.querySelector('.db');
  let resend = false;
  const noResp = D.houses.filter((x) => x.active && (!del || x.delegation === del) && !x.responsible_id && occupantsNow(x.id).length);
  const intro = () => {
    const list = checkinTargets(del, resend);
    const noPhone = list.filter((x) => !waNumber(worker(x.responsible_id)?.phone, x.delegation));
    body.replaceChildren(h('div', { class: 'form' },
      h('p', { class: 'help full' }, `Vai pedir a lista a ${list.length} responsáve${list.length === 1 ? 'l' : 'is'}. Para cada um: carregue em «Abrir WhatsApp e seguinte», envie a mensagem no WhatsApp e volte aqui — a fila avança sozinha. Cada link é só desse alojamento e vale 7 dias.`),
      h('label', { class: 'chk full' }, h('input', { type: 'checkbox', checked: resend, onchange: (e) => { resend = e.target.checked; intro(); } }), 'Incluir também quem já recebeu esta semana e ainda não respondeu (reenviar)'),
      noPhone.length ? h('div', { class: 'full' }, alert('warn', `${noPhone.length} sem telefone válido: ficam no fim, com «Copiar mensagem».`)) : null,
      noResp.length ? h('div', { class: 'full' }, alert('info', `${noResp.length} alojamento${noResp.length === 1 ? '' : 's'} ocupado${noResp.length === 1 ? '' : 's'} sem responsável (não entram): nomeie-o com ★ na ficha.`)) : null,
      list.length ? h('ul', { class: 'qlist full' }, list.map((x) => { const r = worker(x.responsible_id);
        return h('li', h('b', x.name), h('span', { class: 'muted small' }, `${delLabel(x.delegation)} · ${r.name} · ${r.phone || 'sem telefone'} · ${r.language === 'pt' ? 'PT' : 'ES'}`)); }))
        : h('p', { class: 'muted full' }, 'Não há pedidos por fazer esta semana. 🎉'),
      h('div', { class: 'acts' }, h('span'), list.length ? h('button', { class: 'btn pri', onclick: () => start(list) }, `Começar (${list.length})`) : null)));
  };
  const start = async (list) => {
    body.replaceChildren(h('p', { class: 'muted' }, `A preparar ${list.length} links…`));
    let res;
    try { res = await api('POST', '/api/checkins/bulk', { house_ids: list.map((x) => x.id) }); } catch (e) { body.replaceChildren(alert('bad', e.message)); return; }
    const items = res.items.map((it) => { const x = house(it.house_id), r = worker(x?.responsible_id);
      return { ...it, x, r, num: r ? waNumber(r.phone, x.delegation) : null, msg: r && it.url ? checkinMessage(x, r, it.url) : '', state: it.error ? 'erro' : 'pendente' }; });
    items.sort((a, b) => (!a.num) - (!b.num)); // os sem telefone no fim
    let i = 0;
    const markSent = (it) => { it.state = 'enviado'; api('POST', `/api/checkins/${it.id}/sent`, {}).catch(() => {}); };
    const nextIdx = () => items.findIndex((it) => it.state === 'pendente');
    const step = () => {
      i = nextIdx();
      const done = items.filter((it) => it.state === 'enviado').length, total = items.length;
      const bar = h('div', { class: 'bar qbar' }, h('span', { style: `width:${Math.round((items.filter((it) => it.state !== 'pendente').length / total) * 100)}%` }));
      const listEl = h('ul', { class: 'qlist' }, items.map((it, k) => h('li', { class: `q-${it.state}${k === i ? ' cur' : ''}` },
        h('span', { class: 'qs' }, it.state === 'enviado' ? '✓' : it.state === 'saltado' ? '–' : it.state === 'erro' ? '!' : k === i ? '›' : '·'),
        h('b', it.x?.name ?? '?'), h('span', { class: 'muted small' }, it.error ?? `${it.r?.name ?? ''}${it.num ? '' : ' · sem telefone'}`))));
      if (i < 0) {
        body.replaceChildren(h('div', { class: 'form' }, h('div', { class: 'full' }, alert('ok', `Feito: ${done} pedido${done === 1 ? '' : 's'} enviado${done === 1 ? '' : 's'}${items.some((it) => it.state === 'saltado') ? `, ${items.filter((it) => it.state === 'saltado').length} saltado(s)` : ''}. As respostas aparecem no painel em «Listas semanais».`)), h('div', { class: 'full' }, listEl),
          h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', onclick: () => d.close() }, 'Fechar'))));
        return;
      }
      const it = items[i];
      const text = h('textarea', { rows: 5, 'aria-label': 'Mensagem' }); text.value = it.msg;
      const waHref = () => `https://wa.me/${it.num}?text=${encodeURIComponent(text.value)}`;
      body.replaceChildren(h('div', { class: 'qwrap' },
        h('div', { class: 'qmain' },
          h('div', { class: 'qhead' }, h('b', `${i + 1} de ${total}`), h('span', { class: 'muted small' }, `${done} enviado${done === 1 ? '' : 's'}`)), bar,
          h('h3', it.x.name), h('p', { class: 'help' }, `${it.r.name} · ${it.r.phone || 'sem telefone'} · ${it.r.language === 'pt' ? 'português' : 'espanhol'}`),
          h('label', { class: 'f' }, 'Mensagem (pode alterar)', text),
          h('div', { class: 'acts' },
            h('button', { class: 'btn ghost', onclick: () => { it.state = 'saltado'; step(); } }, 'Saltar'),
            h('span', { class: 'inl' },
              h('button', { class: 'btn', onclick: async (e) => { try { await navigator.clipboard.writeText(text.value); e.target.textContent = 'Copiada'; if (!it.num) { markSent(it); setTimeout(step, 400); } } catch { e.target.textContent = 'Copie à mão'; } } }, it.num ? 'Copiar' : 'Copiar e seguinte'),
              it.num ? h('a', { class: 'btn pri', href: waHref(), target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.currentTarget.href = waHref(); markSent(it); setTimeout(step, 300); } }, 'Abrir WhatsApp e seguinte') : null))),
        h('div', { class: 'qside' }, listEl)));
    };
    d.addEventListener('close', () => { reload().then(render).catch(() => {}); });
    step();
  };
  intro();
}
/** Resposta do responsável por aplicar: saídas propostas e pessoas novas (só funcionários que já existem entram). */
function checkinReview(x) {
  const cs = checkinState(x);
  if (cs.key !== 'responder' || RO()) return null;
  return reviewCard(x, cs.c);
}
/** Pedidos com resposta por aplicar (no âmbito do utilizador). */
const pendingReviews = () => (D.checkins ?? []).filter((c) => c.status === 'respondido' && house(c.house_id)).sort((a, b) => a.answered_at.localeCompare(b.answered_at));
/** Cartão de revisão de uma resposta do responsável: o funcionário só informa — nada muda até alguém aplicar aqui. */
function reviewCard(x, c, showHouse = false) {
  const ans = JSON.parse(c.answer || '{}');
  const box = msgBox();
  const occ = occupantsNow(x.id);
  // candidatos: todos os funcionários que não estão já neste alojamento (os que estão noutro pedem transferência)
  const freeW = activeWorkers().filter((w) => currentStay(w.id)?.house_id !== x.id).sort((a, b) => a.name.localeCompare(b.name));
  const where = (w) => { const st = currentStay(w.id); return st ? { st, h: house(st.house_id) } : null; };
  const applyBtn = h('button', { class: 'btn pri' }, 'Aplicar decisões');
  const state = { exits: new Map(), entries: new Map() }; // decisão por item
  const refresh = () => {
    const pendingN = [...state.entries.values()].filter((e) => !e.kind || (e.kind === 'assoc' && (!e.worker_id || (e.elsewhere && !e.transfer)))).length;
    applyBtn.disabled = pendingN > 0;
    applyBtn.textContent = pendingN ? `Decida ${pendingN} pessoa${pendingN === 1 ? '' : 's'} nova${pendingN === 1 ? '' : 's'}` : 'Aplicar decisões';
  };
  // saídas informadas: aceitar ou recusar
  const exitRows = (ans.left ?? []).filter((id) => occ.some((st) => st.worker_id === id)).map((id) => {
    state.exits.set(id, true);
    return h('div', { class: 'decide' }, h('span', h('b', workerName(id)), h('span', { class: 'muted small' }, ' · o responsável diz que já não está')),
      (() => { // aceitar ou recusar a saída (botões que mudam de estado sem redesenhar a página)
        const yes = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Dar saída'), no = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Recusar');
        const set = (v) => { state.exits.set(id, v); yes.setAttribute('aria-pressed', String(v)); no.setAttribute('aria-pressed', String(!v)); };
        yes.addEventListener('click', () => set(true)); no.addEventListener('click', () => set(false));
        return h('div', { class: 'seg', role: 'group', 'aria-label': `Saída de ${workerName(id)}` }, yes, no);
      })());
  });
  // pessoas novas: associar a um funcionário, criar, ou recusar (obrigatório)
  const entryRows = (ans.new_names ?? []).map((n) => {
    const k = fold(n).replace(/\s+/g, ' ').trim(), toks = k.split(' ');
    const sugg = freeW.filter((w) => fold(w.name) === k || toks.every((t) => fold(w.name).split(' ').some((p) => p.startsWith(t)))).slice(0, 5);
    const e = { kind: sugg.length === 1 ? 'assoc' : null, worker_id: sugg.length === 1 ? sugg[0].id : null, transfer: false, elsewhere: null };
    if (e.worker_id) e.elsewhere = where(worker(e.worker_id));
    state.entries.set(n, e);
    const picker = workerPicker({ list: freeW, where, value: sugg.length === 1 ? sugg[0].name : '', label: `Funcionário para «${n}»`,
      onpick: (w) => { e.worker_id = w?.id ?? null; e.kind = 'assoc'; e.elsewhere = w ? where(w) : null; e.transfer = false; sync(); } });
    const search = picker.input;
    search.addEventListener('focus', () => { if (e.kind !== 'assoc') { e.kind = 'assoc'; sync(); } }); // clicar na caixa escolhe «Associar a»
    const radios = [['assoc', 'Associar a'], ['create', `Criar funcionário «${n.toUpperCase()}»`], ['reject', 'Recusar']].map(([kk, label]) =>
      h('label', { class: 'chk' }, h('input', { type: 'radio', name: `d-${c.id}-${n}`, checked: e.kind === kk, onchange: () => { e.kind = kk; sync(); } }), label));
    const hint = h('span', { class: 'small' });
    const sync = () => {
      search.classList.toggle('off', e.kind !== 'assoc');
      radios.forEach((r, i) => { r.querySelector('input').checked = e.kind === ['assoc', 'create', 'reject'][i]; });
      hint.replaceChildren(e.kind === 'assoc' ? (!e.worker_id ? h('span', { class: 'warn-t' }, 'escolha um funcionário da lista')
        : e.elsewhere ? h('div', { class: `xfer${e.transfer ? ' ok' : ''}` },
          h('span', e.transfer ? '✓ ' : '', h('b', worker(e.worker_id).name), ` está no alojamento «${e.elsewhere.h?.name ?? '?'}» (desde ${dateLabel(e.elsewhere.st.start_date)}). `,
            e.transfer ? `Será transferido para «${x.name}» hoje.` : `Deseja transferi-lo para «${x.name}»?`),
          e.transfer ? h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { e.transfer = false; sync(); } }, 'Anular')
            : h('span', { class: 'inl' }, h('button', { type: 'button', class: 'btn sm pri', onclick: () => { e.transfer = true; sync(); } }, 'Sim, transferir'),
              h('button', { type: 'button', class: 'btn sm', onclick: () => { e.worker_id = null; e.elsewhere = null; search.value = ''; sync(); search.focus(); } }, 'Não, escolher outro')))
        : h('span', { class: 'ok-t' }, '✓ funcionário escolhido (sem alojamento)')) : e.kind === 'create' ? h('span', { class: 'muted' }, 'fica pendente de completar (telefone, profissão…)') : e.kind === 'reject' ? h('span', { class: 'muted' }, 'não entra; fica registado como recusado') : h('span', { class: 'warn-t' }, 'por decidir'));
      refresh();
    };
    const row = h('div', { class: 'decide newp' },
      h('div', h('b', `«${n}»`), h('span', { class: 'muted small' }, ' · pessoa nova indicada pelo responsável'), sugg.length > 1 ? h('span', { class: 'muted small' }, ` · parecidos: ${sugg.map((w) => w.name).join(', ')}`) : null),
      h('div', { class: 'opts' }, h('span', { class: 'inl' }, radios[0], picker.el), radios[1], radios[2]), hint);
    sync();
    return row;
  });
  refresh();
  applyBtn.addEventListener('click', () => {
    const exits = [...state.exits].filter(([, v]) => v).map(([k]) => k);
    const entries = [...state.entries].map(([name, e]) => (e.kind === 'assoc' ? { name, worker_id: e.worker_id, transfer: !!e.transfer } : e.kind === 'create' ? { name, create: true } : { name, reject: true }));
    // segunda confirmação para as transferências
    const xfers = [...state.entries.values()].filter((e) => e.kind === 'assoc' && e.transfer && e.elsewhere);
    if (xfers.length && !confirm(`Confirma ${xfers.length === 1 ? 'a transferência' : 'as transferências'}?\n\n${xfers.map((e) => `• ${worker(e.worker_id).name} será transferido de «${e.elsewhere.h?.name}» para «${x.name}» hoje (${dateLabel(today())}).`).join('\n')}`)) return;
    act(() => api('POST', `/api/checkins/${c.id}/apply`, { exits, entries }), (r) => {
      const text = `Decidido em «${x.name}»: ${r.exits} saída(s), ${r.entries} entrada(s)${r.rejected ? `, ${r.rejected} recusado(s)` : ''}.`;
      undoBar = { id: r.id ?? c.id, house: x.name, text, until: Date.now() + (r.undoMinutes ?? 15) * 60000 - 30000 };
      return null; // a mensagem fica na barra com «Desfazer»
    }, box);
  });
  const r = x.responsible_id ? worker(x.responsible_id) : null;
  return h('section', { class: 'panel review' },
    h('h2', showHouse ? [houseLink(x), h('span', { class: 'muted small' }, ` · ${delLabel(x.delegation)}`)] : `Lista enviada pelo responsável · ${dateLabel(c.answered_at.slice(0, 10))}`),
    showHouse ? h('p', { class: 'muted small' }, `Informado por ${r?.name ?? 'responsável'} a ${dateLabel(c.answered_at.slice(0, 10))} às ${c.answered_at.slice(11, 16)} (UTC)`) : null,
    h('p', { class: 'help' }, `${(ans.present ?? []).length} confirmados${(ans.left ?? []).length ? `, ${ans.left.length} já não estão` : ''}${(ans.new_names ?? []).length ? `, ${ans.new_names.length} novos` : ''}.${ans.note ? ` Comentário: «${ans.note}»` : ''} O responsável só informa: nada muda até decidir aqui.`),
    exitRows.length || entryRows.length ? h('div', { class: 'reviewlist' }, exitRows, entryRows) : h('p', { class: 'muted' }, 'Sem alterações: a lista está igual.'),
    box,
    h('div', { class: 'acts' },
      h('button', { class: 'btn', onclick: () => confirm('Recusar esta lista inteira? Nada muda e fica registado como recusado.') && act(() => api('POST', `/api/checkins/${c.id}/apply`, { archive: true }), 'Lista recusada (registada no histórico).', box) }, 'Recusar tudo'),
      exitRows.length || entryRows.length ? applyBtn : h('button', { class: 'btn pri', onclick: () => act(() => api('POST', `/api/checkins/${c.id}/apply`, { exits: [], entries: [] }), 'Lista confirmada sem alterações.', box) }, 'Confirmar (sem alterações)')));
}
function tabCosts(x) {
  const months = Array.from({ length: 7 }, (_, i) => addMonths(thisMonth(), 1 - i));
  const rows = months.map((m) => { const mc = monthCost(x, m);
    return h('tr', { class: m === thisMonth() ? 'cur' : '' }, td(monthLabel(m)), td(mc?.grace ? [eur(mc.rent), ' ', h('span', { class: 'muted small', title: `Renda ${eur(mc.rentContract)} − carência ${eur(mc.grace)}` }, 'carência')] : eur(mc?.rent), true),
      td(mc ? [eur(mc.expenses), ' ', h('span', { class: 'muted small' }, mc.adjusted ? 'real' : 'fixo')] : '—', true), td(eur(mc?.total), true),
      h('td', { class: 'acts' }, mc?.adjusted && !RO() ? h('button', { class: 'btn sm dng', title: mc.adj.note || '', onclick: () => confirm(`Apagar o valor real de ${monthLabel(m)}? Volta ao valor fixo.`) && act(() => api('DELETE', `/api/adjustments/${mc.adj.id}`), 'Valor real apagado.') }, 'Repor fixo') : null)); });
  const box = h('div');
  const f = h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); act(() => api('PUT', '/api/adjustments', { house_id: x.id, ...Object.fromEntries(new FormData(f)) }), 'Despesas do mês guardadas.', box); } },
    field('Mês', h('input', { name: 'month', type: 'month', value: thisMonth(), required: true })),
    field('Despesas reais (€)', h('input', { name: 'value', inputmode: 'decimal', required: true })),
    field('Nota', h('input', { name: 'note', maxlength: 120, placeholder: 'ex.: luz mais alta' })),
    box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn', type: 'submit' }, 'Guardar')));
  return h('div', { class: 'cols' },
    h('section', { class: 'panel' }, h('h2', 'Custos por mês'), h('p', { class: 'help' }, 'Aluguer + despesas. As despesas são o valor fixo, a não ser que lance o valor real do mês.'),
      table(['Mês', { t: 'Aluguer', n: true }, { t: 'Despesas', n: true }, { t: 'Total', n: true }, ''], rows)),
    RO() ? null : h('section', { class: 'panel' }, h('h2', 'Mês diferente do habitual?'), h('p', { class: 'help' }, `Despesas fixas: ${eur(x.fixed_expenses)}. Lance o valor real e substitui o fixo só nesse mês.`), f));
}
/** Mini-mapa da casa (sempre visível) com «Editar localização». Mudar um pino existente pede o código ao coordenador. */
function locationBlock(x) {
  const el = h('div', { class: 'map mini' });
  const info = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const acts = h('div', { class: 'acts' });
  const msg = h('div');
  const SRC = { manual: 'colocado à mão', link: 'do link do Google Maps', auto: 'encontrado pela morada' };
  const setInfo = () => { info.textContent = x.lat != null ? `Pino ${SRC[x.geo_source] ?? ''}.${x.geo_review ? ' Por confirmar: verifique se está no sítio certo.' : ''}` : geoFailed.get(x.id) ?? 'Sem localização definida.'; };
  let m = null, marker = null, editing = false, draft = null;
  const place = (ll) => { if (marker) marker.setLatLng(ll); else marker = L.marker(ll, { icon: pinIcon(x), title: x.name }).addTo(m); };
  const view = () => {
    editing = false; draft = null; msg.replaceChildren(); setInfo();
    if (marker) { marker.dragging?.disable(); if (x.lat != null) marker.setLatLng([x.lat, x.lng]); else { marker.remove(); marker = null; } }
    if (RO()) { acts.replaceChildren(); return; }
    acts.replaceChildren(
      x.lat != null && x.geo_review ? h('button', { class: 'btn sm pri', title: 'O pino está no sítio certo (não pede código)', onclick: () => act(() => api('PUT', `/api/houses/${x.id}/position`, { lat: x.lat, lng: x.lng }), 'Localização confirmada.', msg) }, 'Confirmar localização') : null,
      h('button', { class: 'btn sm', onclick: edit }, icon('pin'), x.lat != null ? 'Editar localização' : 'Definir localização'));
  };
  const edit = () => {
    editing = true;
    const hadPin = x.lat != null, needCode = false;
    info.textContent = 'Arraste o pino ou clique no mapa no sítio certo.';
    if (marker) { marker.dragging.enable(); marker.on('dragend', () => { draft = marker.getLatLng(); }); }
    const code = needCode ? h('input', { type: 'password', autocomplete: 'off', placeholder: 'Código do gestor', 'aria-label': 'Código de autorização do gestor', class: 'code-in' }) : null;
    acts.replaceChildren(
      x.address ? h('button', { class: 'btn sm', onclick: async (e) => {
        e.target.disabled = true; info.textContent = 'A procurar a morada…';
        try { const g = await api('POST', `/api/houses/${x.id}/geocode?preview=1`); draft = { lat: g.lat, lng: g.lng }; place(draft); marker.dragging.enable(); m.setView(draft, 16); info.textContent = 'Encontrada. Confirme e guarde.'; }
        catch (err) { info.textContent = err.message; }
        e.target.disabled = false;
      } }, icon('search'), 'Procurar pela morada') : null,
      needCode ? h('span', { class: 'inl' }, icon('lock'), code) : null,
      h('button', { class: 'btn sm ghost', onclick: view }, 'Cancelar'),
      h('button', { class: 'btn sm pri', onclick: async () => {
        const ll = marker ? marker.getLatLng() : draft; // posição atual do pino (clique, procura ou arrasto)
        if (!ll) { msg.replaceChildren(alert('bad', 'Clique no mapa para colocar o pino.')); return; }
        if (needCode && !code.value) { msg.replaceChildren(alert('bad', 'Para mudar a localização escreva o código de autorização do gestor.')); return; }
        await act(() => api('PUT', `/api/houses/${x.id}/position`, { lat: +(+ll.lat).toFixed(6), lng: +(+ll.lng).toFixed(6), auth_code: code?.value ?? '' }), 'Localização guardada.', msg);
      } }, 'Guardar localização'));
  };
  mounts.push(() => {
    if (!window.L) { el.replaceChildren(alert('bad', 'Não foi possível carregar o mapa.')); return; }
    m = makeMap(el, x.lat != null ? [x.lat, x.lng] : DEL_CENTER[x.delegation], x.lat != null ? 16 : 9);
    if (x.lat != null) place([x.lat, x.lng]);
    m.on('click', (e) => { if (!editing) return; draft = e.latlng; place(e.latlng); marker.dragging.enable(); });
    view();
    if (x.lat == null && x.address && !x.geo_source && !geoFailed.has(x.id)) {
      info.textContent = 'A procurar a morada no mapa…';
      geocodeMissing([x], (y) => { place([y.lat, y.lng]); m.setView([y.lat, y.lng], 16); view(); }, () => {}, () => maps.includes(m)).then(() => { if (!editing) view(); });
    }
  });
  return h('section', { class: 'panel loc' }, el, h('div', { class: 'locbar' }, h('span', icon('pin'), ' ', x.address || 'Sem morada'), info, acts), msg);
}
function roomsPanel(x) {
  const rooms = roomsOf(x.id);
  const needCode = false;
  const box = msgBox();
  const code = () => box.parentElement?.querySelector('[name=room_code]')?.value ?? '';
  const send = async (fn, ok) => { if (needCode && !code()) { box.replaceChildren(alert('bad', 'Alterar quartos muda a lotação: escreva o código de autorização do gestor.')); return; } await act(fn, ok, box); };
  const one = h('form', { class: 'inl wrap', onsubmit: (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(one)); send(() => api('PUT', '/api/rooms', { house_id: x.id, name: b.name, beds: Number(b.beds), auth_code: code() }), `Quarto «${b.name}» criado.`); } },
    h('input', { name: 'name', required: true, maxlength: 60, placeholder: 'Nome (ex.: Habitación 1)', 'aria-label': 'Nome do quarto' }),
    h('input', { name: 'beds', type: 'number', min: 0, max: 50, required: true, value: 2, class: 'num-in', 'aria-label': 'Camas' }), h('span', { class: 'muted small' }, 'camas'),
    h('button', { class: 'btn sm', type: 'submit' }, icon('plus'), 'Quarto'));
  const many = h('form', { class: 'inl wrap', onsubmit: (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(many)); send(() => api('POST', '/api/rooms/bulk', { house_id: x.id, prefix: b.prefix, from: Number(b.from), to: Number(b.to), beds: Number(b.beds), auth_code: code() }), (r) => `${r.created} quartos criados.`); } },
    h('input', { name: 'prefix', value: 'Habitación', maxlength: 40, 'aria-label': 'Prefixo' }),
    h('input', { name: 'from', type: 'number', min: 0, value: 1, class: 'num-in', 'aria-label': 'Do número' }), h('span', { class: 'muted small' }, 'a'),
    h('input', { name: 'to', type: 'number', min: 0, value: 10, class: 'num-in', 'aria-label': 'Até ao número' }),
    h('input', { name: 'beds', type: 'number', min: 0, max: 50, value: 2, class: 'num-in', 'aria-label': 'Camas por quarto' }), h('span', { class: 'muted small' }, 'camas cada'),
    h('button', { class: 'btn sm', type: 'submit' }, 'Criar vários'));
  return h('section', { class: 'panel' }, h('h2', `Quartos${rooms.length ? ` · ${rooms.length} · ${rooms.reduce((a, r) => a + r.beds, 0)} camas` : ''}`),
    h('p', { class: 'help' }, rooms.length ? 'A lotação do alojamento é a soma das camas dos quartos.' : 'Sem quartos: a lotação é a do formulário. Com quartos, passa a ser a soma das camas e cada ocupante pode ficar num quarto.'),
    rooms.length ? table(['Quarto', { t: 'Camas', n: true }, { t: 'Ocupadas', n: true }, ''], rooms.map((r) => h('tr',
      h('td', h('b', r.name)), td(String(r.beds), true), td(String(roomUsed(r.id)), true),
      h('td', { class: 'acts' }, W(h('span', { class: 'inl' },
        h('button', { class: 'btn sm', onclick: () => { const v = prompt(`Camas de «${r.name}»:`, r.beds); if (v !== null) send(() => api('PUT', '/api/rooms', { id: r.id, house_id: x.id, name: r.name, beds: Number(v), auth_code: code() }), 'Quarto alterado.'); } }, 'Camas'),
        h('button', { class: 'btn sm dng', onclick: () => confirm(`Apagar «${r.name}»?`) && send(() => api('POST', `/api/rooms/${r.id}/delete`, { auth_code: code() }), 'Quarto apagado.') }, 'Apagar'))))))) : null,
    W(h('div', { class: 'roomforms' }, one, many,
      needCode ? h('label', { class: 'inl' }, icon('lock'), h('input', { name: 'room_code', type: 'password', autocomplete: 'off', placeholder: 'Código do gestor', class: 'code-in', 'aria-label': 'Código de autorização do gestor' })) : null,
      box)));
}
function tabData(x) {
  const c = contractInfo(x);
  return h('div', tabDataMain(x, c), roomsPanel(x));
}
function tabDataMain(x, c) {
  return h('section', { class: 'panel' }, h('h2', 'Dados do alojamento'),
    h('dl', { class: 'facts' },
      h('dt', 'Morada'), h('dd', x.address || '—'),
      h('dt', 'Região'), h('dd', x.region || '—'),
      h('dt', 'Proprietário'), h('dd', x.owner_name || '—'),
      h('dt', 'Contrato'), h('dd', { class: c.level ? `${c.level}-t` : '' }, x.contract_start ? `${dateLabel(x.contract_start)} → ` : '', c.text),
      h('dt', 'Caução'), h('dd', depositInfo(x)),
      x.code ? [h('dt', 'Código'), h('dd', x.code)] : null,
      x.building ? [h('dt', 'Edifício'), h('dd', x.building, ...floorsOf(x).filter((y) => y.id !== x.id).flatMap((y, i) => [i ? ', ' : ' · outros andares: ', h('a', { href: `#/casa/${y.id}` }, y.name)]))] : null,
      h('dt', 'Aluguer'), h('dd', eur(x.rent), x.rent_due_day ? h('span', { class: 'muted' }, ` · vence a dia ${x.rent_due_day}`) : null), h('dt', 'Despesas fixas'), h('dd', eur(x.fixed_expenses)),
      h('dt', 'Lotação'), h('dd', `${x.capacity ?? '—'} camas${x.rooms != null ? ` · ${x.rooms} quartos` : ''}${roomsOf(x.id).length ? ' (soma dos quartos)' : ''}`),
      x.notes ? [h('dt', 'Notas'), h('dd', x.notes)] : null,
      h('dt', 'Contrato (ficheiro)'), h('dd', contractLinks(x))),
    W(h('div', { class: 'sp inl wrap' }, h('button', { class: 'btn', onclick: () => openHouseForm(x) }, icon('edit'), 'Editar dados'), attachContractBtn(x))));
}
/** Ficheiros do contrato: o mais recente primeiro; os anteriores ficam («nada se apaga»). */
function contractLinks(x) {
  const fs = (D.files ?? []).filter((f) => f.house_id === x.id);
  if (!fs.length) return h('span', { class: 'muted' }, 'sem ficheiro');
  const link = (f) => h('a', { href: `/api/ficheiros/${f.id}`, target: '_blank', rel: 'noopener' }, f.name);
  return h('span', link(fs[0]), h('span', { class: 'muted small' }, ` · ${dateLabel(f0date(fs[0]))}${fs[0].user_name ? ` · ${fs[0].user_name}` : ''}`),
    fs.length > 1 ? h('details', { class: 'fold' }, h('summary', h('span', { class: 'small' }, `Versões anteriores (${fs.length - 1})`)), h('ul', fs.slice(1).map((f) => h('li', link(f), h('span', { class: 'muted small' }, ` · ${dateLabel(f0date(f))}`))))) : null);
}
const f0date = (f) => String(f.at).slice(0, 10);
function attachContractBtn(x) {
  const input = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, onchange: async () => {
    const file = input.files[0]; input.value = ''; if (!file) return;
    await act(async () => api('POST', `/api/houses/${x.id}/contrato`, await prepContract(file)), 'Contrato anexado.');
    render();
  } });
  return h('span', h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, icon('enter'), (D.files ?? []).some((f) => f.house_id === x.id) ? 'Substituir contrato' : 'Anexar contrato'), input);
}
function tabHistory(x) {
  const history = D.stays.filter((st) => st.house_id === x.id);
  const box = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  if (!noAudit()) mounts.push(async () => box.replaceChildren(await auditTable({ house: x.id })));
  return h('div',
    h('section', { class: 'panel' }, h('h2', 'Entradas e saídas'),
      history.length ? table(['Funcionário', 'Entrada', 'Motivo', 'Saída', 'Motivo', ''], history.map((st) => h('tr', { class: isCurrent(st) ? '' : 'off' },
        td(workerName(st.worker_id)), td(dateLabel(st.start_date)), td(st.entry_reason), td(dateLabel(st.end_date)), td(st.exit_reason || '—'),
        h('td', { class: 'acts' }, W(h('button', { class: 'btn sm ghost', onclick: () => openStayEdit(st) }, 'Corrigir')))))) : h('p', { class: 'muted' }, 'Sem registos.')),
    noAudit() ? null : h('section', { class: 'panel' }, h('h2', 'Edições'), box));
}

// ---------- correções informadas pelos responsáveis ----------
function viewCorrections() {
  if (RO()) return alert('bad', 'O seu perfil só permite visualizar.');
  const pend = pendingReviews();
  const done = (D.checkins ?? []).filter((c) => ['aplicado', 'arquivado'].includes(c.status) && c.applied_at && house(c.house_id)).sort((a, b) => b.applied_at.localeCompare(a.applied_at)).slice(0, 40);
  return h('div',
    h('div', { class: 'head' }, h('div', h('h1', 'Correções'), h('div', { class: 'sub' }, 'O que os responsáveis informaram (quem entrou e quem saiu). Nada muda até alguém aplicar aqui.'))),
    pend.length ? pend.map((c) => reviewCard(house(c.house_id), c, true))
      : h('section', { class: 'panel' }, h('p', { class: 'muted' }, 'Não há correções por aplicar. Quando um responsável enviar a lista, aparece aqui.')),
    done.length ? h('details', { class: 'panel fold' }, h('summary', h('span', 'Tratadas recentemente ', chip('', String(done.length)))),
      table(['Alojamento', 'Resposta', 'Tratada', 'Por', 'Resultado'], done.map((c) => { const a = JSON.parse(c.answer || '{}');
        return h('tr', h('td', houseLink(house(c.house_id))), td(c.answered_at ? dateLabel(c.answered_at.slice(0, 10)) : '—'), td(dateLabel(c.applied_at.slice(0, 10))), td(c.applied_by || '—'),
          h('td', (() => { const dd = c.decision ? JSON.parse(c.decision) : null;
            if (!dd) return c.status === 'arquivado' ? 'Arquivada sem alterações' : `${(a.left ?? []).length} saída(s) / ${(a.new_names ?? []).length} novo(s) informados`;
            const L = (t, l, cls) => (l.length ? h('div', { class: `small ${cls}` }, `${t}: ${l.join(', ')}`) : null);
            return [L('Saídas aceites', dd.exits, ''), L('Entradas aceites', dd.entries, ''), L('Saídas recusadas', dd.exits_rejected, 'bad-t'), L('Novos recusados', dd.entries_rejected.map((n) => `«${n}»`), 'bad-t'),
              !dd.exits.length && !dd.entries.length && !dd.exits_rejected.length && !dd.entries_rejected.length ? 'Sem alterações' : null]; })())); }))) : null);
}

// ---------- funcionários ----------
/** Responsáveis: um alojamento (com ocupantes) por linha. Nomear, substituir (só por quem lá está) ou retirar. */
function responsiblesTable() {
  const hs = D.houses.filter((x) => x.active && occupantsNow(x.id).length
    && (!mem.wdel || x.delegation === mem.wdel))
    .sort((a, b) => (!!a.responsible_id - !!b.responsible_id) || a.delegation.localeCompare(b.delegation) || a.name.localeCompare(b.name, 'pt'));
  if (!hs.length) return h('p', { class: 'muted' }, 'Nenhum alojamento com ocupantes nesta delegação.');
  const rows = hs.map((x) => {
    const r = x.responsible_id ? worker(x.responsible_id) : null, cs = checkinState(x), occ = occupantsNow(x.id);
    return h('tr', { 'data-q': `${x.name} ${x.code ?? ''} ${r?.name ?? ''} ${r?.phone ?? ''}`.toLowerCase() },
      h('td', houseLink(x), x.code ? h('div', { class: 'muted small' }, x.code) : null),
      td(delLabel(x.delegation)),
      h('td', r ? h('div', h('b', `★ ${r.name}`)) : h('span', { class: 'chip bad' }, 'Sem responsável'),
        h('div', { class: 'muted small' }, r ? (telLink(r.phone) ?? h('span', { class: 'chip warn' }, 'Sem telefone')) : null, r ? ' · ' : null, `${occ.length} ocupante${occ.length === 1 ? '' : 's'}`)),
      h('td', { class: 'small' }, r ? cs.text : '—'),
      h('td', W(h('span', { class: 'inl' },
        h('button', { class: `btn sm${r ? '' : ' pri'}`, onclick: () => openPickResponsible(x) }, r ? 'Substituir' : 'Nomear'),
        r ? h('button', { class: 'btn sm ghost', onclick: () => { if (confirm(`Retirar «${r.name}» de responsável de «${x.name}»? O alojamento fica sem responsável (sem lista semanal até nomear outro).`)) act(() => api('PUT', `/api/houses/${x.id}/responsible`, { worker_id: null }), `«${x.name}» ficou sem responsável.`); } }, 'Retirar') : null))));
  });
  return h('div', table(['Alojamento', 'Delegação', 'Responsável', 'Lista semanal', ''], rows));
}
/** Escolher o responsável entre quem está hoje no MESMO alojamento. */
function openPickResponsible(x) {
  const cur = x.responsible_id ? worker(x.responsible_id) : null;
  const occ = occupantsNow(x.id).map((s) => worker(s.worker_id)).filter((w) => w && w.id !== x.responsible_id).sort((a, b) => a.name.localeCompare(b.name));
  const box = msgBox();
  const d = dialog(cur ? 'Substituir responsável' : 'Nomear responsável', h('div'));
  if (!occ.length) { d.querySelector('.db').replaceChildren(alert('warn', `Não há outros ocupantes em «${x.name}» para escolher.`)); return; }
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); const wid = Number(new FormData(f).get('worker_id')); const w = worker(wid);
    if (await act(() => api('PUT', `/api/houses/${x.id}/responsible`, { worker_id: wid }), `${w.name} é agora o responsável de «${x.name}».`, box)) d.close();
  } },
  h('p', { class: 'help full' }, cur ? `Atual: ${cur.name}. Só pode escolher quem está hoje em «${x.name}».` : `Só pode escolher quem está hoje em «${x.name}». É quem confirma a lista toda a semana.`),
  h('div', { class: 'full tpick' }, occ.map((w, i) => h('label', { class: 'topt' },
    h('input', { type: 'radio', name: 'worker_id', value: w.id, required: true, checked: i === 0 && occ.length === 1 }),
    h('span', { class: 'tn' }, h('b', w.name), w.profession ? h('span', { class: 'muted small' }, w.profession) : null),
    h('span', { class: `tag${w.phone ? '' : ' bad-t'}` }, w.phone || 'sem telefone')))),
  box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, cur ? 'Substituir' : 'Nomear')));
  d.querySelector('.db').replaceChildren(f);
}
function viewWorkers() {
  // filtros: delegação ('' todas · 'pendente' · chave), profissão, só sem alojamento
  const profs = [...new Set(D.workers.map((w) => w.profession).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'));
  if (mem.wprof && !profs.includes(mem.wprof)) mem.wprof = '';
  const dels = [...new Set(D.workers.map((w) => w.delegation ?? 'pendente'))];
  if (mem.wdel && !dels.includes(mem.wdel)) mem.wdel = '';
  const HF = { sem: (w) => ['sem', 'rever'].includes(housingOf(w)), rever: (w) => housingOf(w) === 'rever', proprio: (w) => housingOf(w) === 'proprio' };
  if (mem.wfree === true) mem.wfree = 'sem';
  const inact = D.workers.filter((w) => !isActiveW(w)).length;
  if (mem.wfree === 'inativos' && !inact) mem.wfree = '';
  const base = mem.wfree === 'inativos' ? D.workers.filter((w) => !isActiveW(w)) : activeWorkers();
  const list = base.filter((w) => (!mem.wfree || mem.wfree === 'inativos' || HF[mem.wfree]?.(w) !== false)
    && (!mem.wdel || (mem.wdel === 'pendente' ? w.delegation == null : w.delegation === mem.wdel))
    && (!mem.wprof || w.profession === mem.wprof));
  const tbody = list.map((w) => { const st = currentStay(w.id), x = st && house(st.house_id);
    return h('tr', { class: 'link', 'data-q': `${w.name} ${w.company} ${w.profession} ${w.phone}`.toLowerCase(), onclick: (e) => { if (e.target.closest('a') || RO()) return; openWorker(w); } },
      h('td', h('div', { class: 'person', style: 'padding:0;border:0' }, h('div', { class: 'avatar' }, initials(w.name)), h('b', w.name), isActiveW(w) ? null : h('span', { class: 'chip' }, 'Inativo'))),
      td(w.profession || '—'), h('td', telLink(w.phone) ?? '—'),
      h('td', w.delegation == null ? h('span', { class: 'chip warn' }, 'Pendente') : delLabel(w.delegation)),
      h('td', x ? houseLink(x) : w.own_housing ? h('span', { class: 'chip s-ok' }, 'Alojamento próprio') : w.delegation == null ? h('span', { class: 'chip warn' }, 'Por rever') : h('span', { class: 'chip' }, 'sem alojamento')), td(st ? dateLabel(st.start_date) : '—')); });
  const content = mem.wfree === 'resp' ? responsiblesTable()
    : h('div', list.length ? table(['Nome', 'Profissão', 'Telefone', 'Delegação', 'Alojamento atual', 'Desde'], tbody) : h('p', { class: 'muted' }, 'Nenhum funcionário com estes filtros.'));
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const applySearch = () => {
    const q = (mem.wq ?? '').trim().toLowerCase(); let n = 0;
    content.querySelectorAll('[data-q]').forEach((el) => { el.hidden = !!q && !el.dataset.q.includes(q); if (!el.hidden) n++; });
    count.textContent = mem.wfree === 'resp' ? `${n} alojamento${n === 1 ? '' : 's'}` : `${n} de ${base.length}`;
  };
  mounts.push(applySearch);
  const sel = (key, opts, label) => h('select', { 'aria-label': label, onchange: (e) => { mem[key] = e.target.value; remember(); render(); } }, opts.map(([v, l]) => h('option', { value: v, selected: (mem[key] ?? '') === v }, l)));
  const pend = activeWorkers().filter((w) => w.delegation == null).length, A = activeWorkers();
  return h('div',
    h('div', { class: 'head' }, h('div', h('h1', 'Funcionários'), h('div', { class: 'sub' }, `${A.length} ativos · ${A.filter((w) => housingOf(w) === 'alojado').length} alojados · ${A.filter((w) => housingOf(w) === 'proprio').length} com alojamento próprio · ${A.filter((w) => ['sem', 'rever'].includes(housingOf(w))).length} sem alojamento${pend ? ` · ${pend} pendentes` : ''}${inact ? ` · ${inact} inativo${inact === 1 ? '' : 's'}` : ''}`)),
      W(h('button', { class: 'btn pri', onclick: () => openWorker(null) }, icon('plus'), 'Novo funcionário'))),
    h('div', { class: 'toolbar' },
      h('div', { class: 'grow' }, icon('search'), h('input', { type: 'search', value: mem.wq ?? '', placeholder: 'Procurar nome, profissão ou telefone', 'aria-label': 'Procurar', oninput: (e) => { mem.wq = e.target.value; remember(); applySearch(); } })),
      sel('wdel', [['', 'Todas as delegações'], ...D.delegations.filter(([k]) => dels.includes(k)).map(([k, l]) => [k, l]), ...(dels.includes('pendente') ? [['pendente', 'Pendentes (sem delegação)']] : [])], 'Delegação'),
      profs.length && mem.wfree !== 'resp' ? sel('wprof', [['', 'Todas as profissões'], ...profs.map((p) => [p, p])], 'Profissão') : null,
      seg([['', 'Todos'], ['sem', 'Sem alojamento'], ['proprio', 'Alojamento próprio'], ['rever', `Por rever (${toReview().length})`], ['resp', '★ Responsáveis'], ...(inact ? [['inativos', `Inativos (${inact})`]] : [])], mem.wfree || '', (v) => { mem.wfree = v; remember(); render(); }), count),
    ['rever', 'resp'].includes(mem.wfree) ? null : reviewAlert(),
    content);
}

// ---------- Excel: importar e exportar ----------
const ACTION = { create: ['ok', 'Nova'], fill: ['s-unknown', 'Preenche vazios'], same: ['', 'Sem alterações'], error: ['bad', 'Erro'], doubt: ['warn', 'Possível duplicado'] };
/** Importar Excel para UMA delegação (janela aberta a partir das ações da delegação). */
function openExcelImport(del) {
  const d = dialog(`Importar Excel · ${delLabel(del)}`, h('div'));
  d.classList.add('wide');
  const out = h('div');
  let file = null, fileName = '';
  const fileIn = h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'aria-label': 'Ficheiro Excel', onchange: async (e) => {
    const f0 = e.target.files[0]; if (!f0) return;
    if (!/\.xlsx$/i.test(f0.name)) { out.replaceChildren(alert('bad', 'Escolha um ficheiro .xlsx (Excel). Descarregue o modelo e use-o como base.')); return; }
    if (f0.size > 3.5 * 1024 * 1024) { out.replaceChildren(alert('bad', 'Ficheiro demasiado grande (máx. 3,5 MB).')); return; }
    fileName = f0.name;
    file = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f0); });
    await preview();
  } });
  const preview = async () => {
    out.replaceChildren(h('p', { class: 'muted' }, 'A verificar o ficheiro…'));
    let P;
    try { P = await api('POST', '/api/excel/previsualizar', { file, delegation: del }); }
    catch (err) { if (err.status === 401) { user = null; render(); return; } out.replaceChildren(alert('bad', err.message)); return; }
    out.replaceChildren(previewView(P));
  };
  const sheetBlock = (title, rows, counts, missing) => {
    if (missing) return h('section', { class: 'panel' }, h('h2', title), h('p', { class: 'muted' }, 'Folha não incluída no ficheiro.'));
    const shown = rows.filter((r) => r.action !== 'same');
    return h('section', { class: 'panel' },
      h('div', { class: 'head' }, h('h2', `${title} · ${rows.length} linhas`),
        h('div', { class: 'inl' }, ...Object.entries(counts).filter(([, n]) => n).map(([k, n]) => chip(ACTION[k][0], `${n} ${ACTION[k][1].toLowerCase()}`)))),
      shown.length ? table(['Linha', 'Nome', 'Resultado', 'Detalhes'], shown.map((r) => h('tr', { class: r.action === 'error' ? 'err' : '' },
        td(String(r.line), true), h('td', h('b', r.name || '—')), h('td', chip(ACTION[r.action][0], ACTION[r.action][1])),
        h('td', h('ul', { class: 'issues' },
          ...r.errors.map((t) => h('li', { class: 'bad-t' }, t)),
          ...(r.fillText ?? []).map((t) => h('li', `Preenche ${t}`)),
          ...r.warnings.map((t) => h('li', { class: 'warn-t' }, t)),
          r.action === 'create' ? h('li', { class: 'muted' }, 'Será criado.') : null)))))
        : h('p', { class: 'muted' }, rows.length ? 'Todas as linhas já estão iguais na aplicação.' : 'Sem linhas.'));
  };
  const previewView = (P) => {
    if (P.fatal.length) return h('div', alert('bad', h('div', h('b', 'O ficheiro não está no formato do modelo:'), h('ul', P.fatal.map((t) => h('li', t))))),
      h('p', { class: 'help' }, 'Descarregue o modelo (ou exporte os dados) e use-o como base, sem mudar os nomes das folhas nem das colunas.'));
    const ok = P.counts.houses.create + P.counts.houses.fill + P.counts.workers.create + P.counts.workers.fill;
    const bad = P.counts.houses.error + P.counts.workers.error + P.counts.workers.doubt;
    const code = false ? h('input', { type: 'password', autocomplete: 'off', placeholder: 'Código do gestor', 'aria-label': 'Código de autorização do gestor', class: 'code-in' }) : null;
    const res = h('div');
    return h('div',
      h('p', { class: 'help' }, `Ficheiro: ${fileName}. Nada foi gravado ainda.`),
      P.warnings.length ? alert('warn', h('div', h('b', 'Avisos sobre o formato:'), h('ul', P.warnings.map((t) => h('li', t))))) : null,
      sheetBlock('Alojamentos', P.houses, P.counts.houses, P.missing.houses),
      sheetBlock('Funcionários', P.workers, P.counts.workers, P.missing.workers),
      h('section', { class: 'panel' },
        bad ? alert('warn', `${bad} linha${bad === 1 ? '' : 's'} com erro ou possível duplicado fica${bad === 1 ? '' : 'm'} de fora. Corrija no Excel e volte a importar.`) : null,
        false ? h('p', { class: 'help' }, icon('lock'), ' Preencher alojamentos que já existem pede o código de autorização do gestor: ', code) : null,
        h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: preview }, 'Verificar de novo'),
          h('button', { class: 'btn pri', disabled: !ok, onclick: async (e) => {
            if (false) { res.replaceChildren(alert('bad', 'Escreva o código de autorização do gestor.')); return; }
            e.target.disabled = true;
            try {
              const r = await api('POST', '/api/excel/importar', { file, delegation: del, auth_code: code?.value ?? '' });
              await reload();
              flash = { kind: 'ok', text: `Importado: ${r.done.houses.create} alojamentos novos, ${r.done.houses.fill} alojamentos completados, ${r.done.workers.create} funcionários novos, ${r.done.workers.fill} completados.${r.skipped.houses + r.skipped.workers ? ` ${r.skipped.houses + r.skipped.workers} linhas ficaram de fora.` : ''}`, at: Date.now() };
              file = null; d.close(); render();
            } catch (err) { e.target.disabled = false; if (err.status === 401) { user = null; render(); return; } res.replaceChildren(alert('bad', err.message)); }
          } }, ok ? `Importar ${ok} linha${ok === 1 ? '' : 's'}` : 'Nada para importar')), res));
  };
  d.querySelector('.db').replaceChildren(h('div',
    h('p', { class: 'help' }, `Ficheiro só com dados de ${delLabel(del)}: linhas de outra delegação dão erro; delegação em branco = ${delLabel(del)}. Primeiro aparece uma pré-visualização com os erros e avisos por linha; só grava quando carregar em «Importar». O que já existe: só se preenchem campos vazios.`),
    h('div', { class: 'acts' }, h('a', { class: 'btn sm', href: `/api/excel/exportar?delegacao=${del}`, download: '' }, 'Descarregar os dados atuais (para completar)'), h('a', { class: 'btn sm ghost', href: '/api/excel/modelo', download: '' }, 'Modelo vazio')),
    h('p', fileIn), out));
}

// ---------- histórico de edições ----------
async function auditTable(params = {}) {
  try {
    const rows = await api('GET', `/api/audit?${new URLSearchParams(params)}`);
    if (!rows.length) return h('p', { class: 'muted' }, 'Sem registos.');
    return table(['Quando', 'Quem', 'O quê', ''], rows.map((r) => {
      const ch = r.changes ? JSON.parse(r.changes) : null;
      const detail = ch && r.action === 'update' ? h('details', h('summary', { class: 'small' }, 'alterações'), h('ul', { class: 'small' }, Object.entries(ch).map(([k, [a, b]]) => h('li', `${k}: ${a ?? '—'} → ${b ?? '—'}`)))) : null;
      return h('tr', td(new Date(r.at).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })), td(r.user_name), h('td', { class: 'wrap' }, r.summary), h('td', detail));
    }));
  } catch (e) { return alert('bad', e.message); }
}
function viewAudit() {
  const tab = noAudit() ? 'confirmacoes' : mem.histTab === 'confirmacoes' ? 'confirmacoes' : 'edicoes';
  const box = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  mounts.push(async () => { try { box.replaceChildren(tab === 'edicoes' ? await auditTable() : confirmTable(await api('GET', '/api/checkins/historico'))); } catch (e) { box.replaceChildren(alert('bad', e.message)); } });
  return h('div', h('div', { class: 'head' }, h('div', h('h1', 'Histórico'), h('div', { class: 'sub' }, tab === 'edicoes' ? 'Todas as alterações: quem fez, quando e o que mudou (últimas 300).' : 'Listas semanais respondidas pelos responsáveis e o que foi decidido.'))),
    noAudit() ? null : h('div', { class: 'tabs', role: 'tablist' }, [['edicoes', 'Edições'], ['confirmacoes', 'Confirmações']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => { mem.histTab = k; remember(); render(); } }, l))),
    box);
}
const CONF_ST = { respondido: ['warn', 'Por decidir'], aplicado: ['s-ok', 'Aplicada'], arquivado: ['', 'Recusada / sem alterações'] };
/** Tabela das confirmações dos responsáveis, com filtro por delegação e por estado. */
function confirmTable(rows) {
  const f = { del: mem.confDel ?? '', st: mem.confSt ?? '' };
  const list = rows.filter((r) => (!f.del || r.delegation === f.del) && (!f.st || r.status === f.st));
  const sel = (key, opts, label) => h('select', { 'aria-label': label, onchange: (e) => { mem[key] = e.target.value; remember(); render(); } }, opts.map(([v, l]) => h('option', { value: v, selected: (mem[key] ?? '') === v }, l)));
  const dels = D.delegations.filter(([k]) => rows.some((r) => r.delegation === k));
  const summary = (r) => {
    const a = JSON.parse(r.answer || '{}'), d = r.decision;
    const told = [`${(a.present ?? []).length} confirmados`, (a.left ?? []).length ? `${a.left.length} saíram` : null, (a.new_names ?? []).length ? `${a.new_names.length} novos` : null].filter(Boolean).join(', ');
    const did = d ? [d.exits?.length ? `saídas: ${d.exits.join(', ')}` : null, d.entries?.length ? `entradas: ${d.entries.join(', ')}` : null,
      d.exits_rejected?.length || d.entries_rejected?.length ? `recusados: ${[...(d.exits_rejected ?? []), ...(d.entries_rejected ?? [])].join(', ')}` : null].filter(Boolean).join(' · ') : '';
    return h('span', h('span', told), a.note ? h('span', { class: 'muted' }, ` · «${a.note}»`) : null, did ? h('div', { class: 'small muted' }, did) : null);
  };
  return h('div',
    h('div', { class: 'toolbar' }, dels.length > 1 ? sel('confDel', [['', 'Todas as delegações'], ...dels], 'Delegação') : null,
      sel('confSt', [['', 'Todos os estados'], ...Object.entries(CONF_ST).map(([k, [, l]]) => [k, l])], 'Estado')),
    list.length ? table(['Respondida', 'Alojamento', 'Estado', 'Decidido por', 'O que disse / o que mudou'], list.map((r) => {
      const x = house(r.house_id), [cls, l] = CONF_ST[r.status] ?? ['', r.status];
      return h('tr', td(`${dateLabel(r.answered_at.slice(0, 10))} ${r.answered_at.slice(11, 16)}`), h('td', x ? houseLink(x) : r.house, h('div', { class: 'small muted' }, delLabel(r.delegation))),
        h('td', chip(cls, l)), td(r.applied_by ? `${r.applied_by}${r.applied_at ? ` · ${dateLabel(r.applied_at.slice(0, 10))}` : ''}` : '—'), h('td', { class: 'wrap' }, summary(r)));
    })) : h('p', { class: 'muted' }, 'Sem confirmações com estes filtros.'));
}

// ---------- definições (gestor) ----------
function viewSettings() {
  return h('div', h('div', { class: 'head' }, h('div', h('h1', 'Definições'))),
    h('section', { class: 'panel' }, h('p', { class: 'muted' }, 'Não há definições a alterar. O código de autorização do gestor foi retirado: coordenadores e administrativos alteram sem código, e o histórico regista quem fez cada alteração.')));
}

// ---------- palavra-passe nova (obrigatória depois de uma temporária) ----------
function viewNewPassword() {
  const msg = h('div', { class: 'msg' });
  const f = h('form', { class: 'panel login', onsubmit: async (e) => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (b.password !== b.password2) { msg.replaceChildren(alert('bad', 'As duas palavras-passe novas não são iguais.')); return; }
    try {
      await api('POST', '/api/auth/password', { current: b.current, password: b.password });
      user.mustChange = false; await reload();
      flash = { kind: 'ok', text: 'Palavra-passe guardada. Bem-vindo(a)!', at: Date.now() };
      location.hash = '#/'; render();
    } catch (err) { msg.replaceChildren(alert('bad', err.message)); }
  } },
  h('h1', 'Escolha a sua palavra-passe'),
  h('p', { class: 'help' }, `Olá, ${user.name}. Entrou com uma palavra-passe temporária: escolha agora a sua (pelo menos 10 caracteres).`),
  field('Palavra-passe temporária', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
  field('Nova palavra-passe', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
  field('Repetir a nova palavra-passe', h('input', { name: 'password2', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
  msg,
  h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await api('POST', '/api/auth/logout', {}).catch(() => {}); fvIdb.clear(); user = null; session.csrf = null; render(); } }, 'Sair'), h('button', { class: 'btn pri', type: 'submit' }, 'Guardar')));
  return f;
}

// ---------- utilizadores (só master) ----------
function viewUsers() {
  if (!isMaster()) return alert('bad', 'Só o master gere os utilizadores.');
  const box = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  const load = async () => {
    let list;
    try { list = await api('GET', '/api/users'); } catch (e) { box.replaceChildren(alert('bad', e.message)); return; }
    box.replaceChildren(table(['Nome', 'Email', 'Perfil', 'Estado', ''], list.map((x) => h('tr', { class: x.active ? '' : 'off' },
      h('td', h('b', x.name)), td(x.email), td(roleText(x)),
      h('td', x.active ? (x.must_change ? chip('warn', 'Por ativar (palavra-passe temporária)') : chip('s-ok', 'Ativo')) : chip('', 'Desativado')),
      h('td', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => openUser(x, load) }, icon('edit'), 'Editar'))))));
  };
  mounts.push(load);
  return h('div',
    h('div', { class: 'head' }, h('div', h('h1', 'Utilizadores'), h('div', { class: 'sub' }, 'Quem entra na aplicação e o que pode fazer')),
      h('button', { class: 'btn pri', onclick: () => openUser(null, load) }, icon('plus'), 'Novo utilizador')),
    h('section', { class: 'panel' }, h('dl', { class: 'facts' },
      h('dt', 'Master'), h('dd', 'Tudo o que o gestor faz; é o único que cria, altera, desativa e repõe a palavra-passe dos utilizadores.'),
      h('dt', 'Gestor'), h('dd', 'Tudo, em todas as delegações. Vê o histórico.'),
      h('dt', 'Coordenador'), h('dd', 'Vê e altera só a sua delegação. Não vê o histórico.'),
      h('dt', 'Administrativo'), h('dd', 'Vê e altera todas as delegações ou só uma. Pode exportar Excel e ver telefones. Não vê o histórico.'))),
    h('section', { class: 'panel' }, box));
}
/** Mostra (uma única vez) a palavra-passe temporária para enviar à pessoa. */
function showTemp(d, name, email, temp, title) {
  d.querySelector('.db').replaceChildren(h('div', { class: 'form' },
    alert('ok', `${title}: «${name}».`),
    h('div', { class: 'full' }, h('p', `Envie a ${name} o email (${email}) e esta palavra-passe temporária — só aparece agora. No próximo login terá de escolher a sua:`),
      h('p', { class: 'temp-pw' }, h('code', temp), ' ', h('button', { type: 'button', class: 'btn sm', onclick: (ev) => { navigator.clipboard?.writeText(`Email: ${email}\nPalavra-passe temporária: ${temp}`); ev.target.textContent = 'Copiado'; } }, 'Copiar email e palavra-passe'))),
    h('div', { class: 'acts' }, h('span'), h('button', { type: 'button', class: 'btn pri', onclick: () => d.close() }, 'Fechar'))));
}
/** Mudar a própria palavra-passe (qualquer perfil). */
function openOwnPassword() {
  const box = msgBox();
  const d = dialog('Mudar palavra-passe', h('div'));
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (b.password !== b.password2) { box.replaceChildren(alert('bad', 'As duas palavras-passe novas não são iguais.')); return; }
    try { await api('POST', '/api/auth/password', { current: b.current, password: b.password }); d.close(); flash = { kind: 'ok', text: 'Palavra-passe alterada. As outras sessões abertas foram terminadas.', at: Date.now() }; render(); }
    catch (err) { box.replaceChildren(alert('bad', err.message)); }
  } },
  field('Palavra-passe atual', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
  field('Nova palavra-passe', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true }), 'Pelo menos 10 caracteres.'),
  field('Repetir a nova', h('input', { name: 'password2', type: 'password', autocomplete: 'new-password', minlength: 10, required: true })),
  box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, 'Guardar')));
  d.querySelector('.db').replaceChildren(f);
}
function openUser(x, done) {
  const box = msgBox();
  const d = dialog(x ? `Editar «${x.name}»` : 'Novo utilizador', h('div'));
  const role = h('select', { name: 'role', required: true, onchange: () => syncDel(false) }, Object.entries(ROLE_LABEL).filter(([k]) => k !== 'master' || isMaster() || x?.role === 'master').map(([k, l]) => h('option', { value: k, selected: (x?.role ?? 'coordenador') === k }, l)));
  const del = h('select', { name: 'delegation' });
  const delHelp = h('span', { class: 'help' });
  const syncDel = (initial) => {
    // ao mudar de perfil: administrativo começa em «Todas»; coordenador mantém a escolhida (ou a primeira)
    const r = role.value, all = ['gestor', 'diretor', 'master'].includes(r), cur = initial ? (x?.delegation ?? '') : r === 'administrativo' ? '' : del.value;
    del.replaceChildren(...(r === 'administrativo' ? [h('option', { value: '' }, 'Todas as delegações')] : all ? [h('option', { value: '' }, `Todas (${ROLE_LABEL[r].toLowerCase()})`)] : []),
      ...(all ? [] : D.delegations.map(([k, l]) => h('option', { value: k, selected: cur === k }, l))));
    del.disabled = all;
    delHelp.textContent = r === 'coordenador' ? 'Obrigatória: vê e altera só esta delegação.' : r === 'administrativo' ? 'Vê e altera todas as delegações ou só uma.'
      : r === 'diretor' ? 'Só consulta, todas as delegações: Visão do Diretor. Dos funcionários vê só nome, profissão, entrada e quarto (sem telefones).' : 'O gestor vê sempre todas.';
  };
  syncDel(true);
  const self = x && x.email === user.email;
  const f = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    const body = { name: b.name, email: b.email, role: b.role || x?.role, delegation: b.delegation || null, ...(x ? { active: f.querySelector('[name=active]').checked ? 1 : 0 } : {}) };
    try {
      const r = x ? await api('PUT', `/api/users/${x.id}`, body) : await api('POST', '/api/users', body);
      await done();
      if (x) { d.close(); return; }
      showTemp(d, b.name, b.email, r.tempPassword, 'Utilizador criado');
    } catch (err) { box.replaceChildren(alert('bad', err.message)); }
  } },
  field('Nome *', h('input', { name: 'name', value: x?.name ?? '', required: true, maxlength: 120 })),
  field('Email *', h('input', { name: 'email', type: 'email', value: x?.email ?? '', required: true, maxlength: 120, autocomplete: 'off' }), 'É o nome de utilizador para entrar.'),
  field('Perfil *', role),
  h('label', { class: 'f' }, 'Delegação', del, delHelp),
  x ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'active', checked: !!x.active, disabled: self }), 'Ativo (pode entrar)') : null,
  x ? h('p', { class: 'help full' }, self ? 'Não pode desativar nem mudar o perfil da sua própria conta.' : 'Desativar em vez de apagar: o histórico mantém o nome. Mudar o perfil, a delegação ou desativar termina as sessões abertas desta pessoa.') : h('p', { class: 'help full' }, 'É gerada uma palavra-passe temporária, que a pessoa muda no primeiro login.'),
  box, h('div', { class: 'acts' },
    x && !self ? h('button', { type: 'button', class: 'btn', onclick: async () => {
      if (!confirm(`Repor a palavra-passe de «${x.name}»? É gerada uma temporária nova; a pessoa escolhe a sua no próximo login e as sessões abertas terminam.`)) return;
      try { const r = await api('POST', `/api/users/${x.id}/reset`, {}); await done(); showTemp(d, x.name, x.email, r.tempPassword, r.inactive ? 'Palavra-passe reposta — ATENÇÃO: a conta está desativada; abra «Editar» e marque «Ativo» para poder entrar' : 'Palavra-passe reposta'); }
      catch (err) { box.replaceChildren(alert('bad', err.message)); }
    } }, icon('lock'), 'Repor palavra-passe') : h('span'),
    h('button', { class: 'btn pri', type: 'submit' }, x ? 'Guardar' : 'Criar utilizador')));
  if (self) role.disabled = true;
  d.querySelector('.db').replaceChildren(f);
}

// ---------- património, investimentos e carências (separadores da ficha) ----------
// Gestor, administrativo e coordenador (na sua delegação) registam, corrigem, transferem, abatem e anulam (sem código desde 11/12/2026).
const canEditH = (x) => !RO() && (isWide() || user.delegation === x.delegation);
const histList = (hist) => (hist?.length ? h('ul', { class: 'hist' }, hist.map((r) => h('li', `${dateLabel(r.at.slice(0, 10))} · ${r.text} · ${r.by}`))) : null);
const codeField = () => null; // o código do gestor deixou de existir
/** Janela com formulário que grava na API; fecha ao gravar. */
function apiForm(title, fields, submit, okText, label = 'Guardar') {
  const box = msgBox();
  const f = h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(f)); if (await act(() => submit(b), okText, box)) d.close(); } },
    ...fields, box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, label)));
  const d = dialog(title, f);
  return d;
}
const ASSET_COLS = ['Artigo', 'Categoria', { t: 'Qtd.', n: true }, 'Aquisição', { t: 'Valor unit.', n: true }, { t: 'Total', n: true }, 'Estado', 'Observações', ''];
function tabAssets(x) {
  const ed = canEditH(x), all = (D.assets ?? []).filter((a) => a.house_id === x.id), act0 = all.filter((a) => a.status === 'ativo'), gone = all.filter((a) => a.status !== 'ativo');
  const row = (a) => h('tr', { class: a.status !== 'ativo' ? 'off' : '' },
    h('td', { class: 'wrap' }, h('b', a.name), a.owner === 'proprietario' ? h('span', { class: 'tag2 own' }, 'do proprietário') : null, histList(a.hist)),
    td(a.category), td(a.qty, true), td(a.acquired ? dateLabel(a.acquired) : '—'),
    td(a.owner === 'fonsat' ? (a.unit_value == null ? h('span', { class: 'warn-t' }, 'por preencher') : eur(a.unit_value)) : '—', true),
    td(a.owner === 'fonsat' && a.unit_value != null ? eur(a.qty * a.unit_value, 0) : '—', true), td(a.condition), h('td', { class: 'wrap' }, a.notes || '—'),
    h('td', { class: 'acts' }, a.status === 'ativo' && ed ? h('span', { class: 'inl' },
      h('button', { class: 'btn sm', onclick: () => openTransferAsset(x, a) }, 'Transferir'),
      h('button', { class: 'btn sm', onclick: () => openAsset(x, a) }, 'Corrigir'),
      a.owner === 'fonsat' ? h('button', { class: 'btn sm dng', onclick: () => openWriteOff(x, a) }, 'Abater') : null) : a.status !== 'ativo' ? chip('', a.status === 'abatido' ? 'Abatido' : 'Transferido') : null));
  return h('div',
    h('section', { class: 'panel' }, h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', `Património · ${eur(assetValue(x), 0)} (Fonsat)`),
      ed ? h('button', { class: 'btn pri sm', onclick: () => openAsset(x) }, icon('plus'), 'Novo artigo') : RO() ? chip('', icon('lock'), 'Só consulta') : null),
      h('p', { class: 'help' }, 'Valor = quantidade × valor de aquisição unitário, sem depreciação. Os artigos do proprietário ficam registados mas não contam no valor.'),
      act0.length ? table(ASSET_COLS, [...act0.filter((a) => a.owner === 'fonsat'), ...act0.filter((a) => a.owner !== 'fonsat')].map(row)) : h('p', { class: 'muted' }, 'Sem património registado.')),
    gone.length ? h('details', { class: 'panel fold' }, h('summary', h('span', `Abatidos e transferidos (${gone.length})`)), table(ASSET_COLS, gone.map(row))) : null);
}
function openAsset(x, a = null) {
  const C = D.catalog;
  apiForm(a ? `Corrigir «${a.name}»` : 'Novo artigo', [
    field('Nome *', h('input', { name: 'name', required: true, maxlength: 120, value: a?.name ?? '', placeholder: 'ex.: Cama individual' })),
    field('Categoria', h('select', { name: 'category' }, C.assetCats.map((c) => h('option', { value: c, selected: a?.category === c }, c)))),
    field('Quantidade *', h('input', { name: 'qty', type: 'number', min: 1, required: true, value: a?.qty ?? 1 })),
    field('Data de aquisição', h('input', { name: 'acquired', type: 'date', value: a?.acquired ?? '', max: today() })),
    field('Valor de aquisição unitário (€)', h('input', { name: 'unit_value', inputmode: 'decimal', value: a?.unit_value != null ? String(a.unit_value).replace('.', ',') : '' }), 'Deixe vazio se não souber: fica «por preencher».'),
    field('Estado de conservação', h('select', { name: 'condition' }, C.conditions.map((c) => h('option', { value: c, selected: (a?.condition ?? 'Novo') === c }, c)))),
    field('Pertence a', h('select', { name: 'owner' }, h('option', { value: 'fonsat', selected: a?.owner !== 'proprietario' }, 'Fonsat'), h('option', { value: 'proprietario', selected: a?.owner === 'proprietario' }, 'Proprietário do alojamento'))),
    field('Observações', h('input', { name: 'notes', maxlength: 200, value: a?.notes ?? '' })),
    a ? codeField() : null,
  ], (b) => api('PUT', '/api/assets', { ...(a ? { id: a.id } : { house_id: x.id }), ...b }), a ? 'Artigo corrigido.' : 'Artigo registado.');
}
function openTransferAsset(x, a) {
  const dests = D.houses.filter((y) => y.active && y.id !== x.id && canEditH(y)).sort((p, q) => p.name.localeCompare(q.name, 'pt', { numeric: true }));
  if (!dests.length) { window.alert('Não há outro alojamento ativo para onde transferir.'); return; }
  apiForm(`Transferir «${a.name}»`, [
    field('Quantidade', h('input', { name: 'qty', type: 'number', min: 1, max: a.qty, value: a.qty, required: true }), `Tem ${a.qty}. Pode transferir só parte.`),
    field('Para o alojamento', h('select', { name: 'to_house_id', required: true }, dests.map((y) => h('option', { value: y.id }, [y.name, y.region].filter(Boolean).join(' · '))))),
    field('Data', h('input', { name: 'date', type: 'date', value: today(), required: true })),
    field('Motivo', h('input', { name: 'reason', maxlength: 160, placeholder: 'ex.: alojamento fechado' })),
    codeField(),
  ], (b) => api('POST', `/api/assets/${a.id}/transfer`, b), 'Transferência registada.', 'Transferir');
}
function openWriteOff(x, a) {
  apiForm(`Abater «${a.name}»`, [
    field('Quantidade', h('input', { name: 'qty', type: 'number', min: 1, max: a.qty, value: 1, required: true })),
    field('Data', h('input', { name: 'date', type: 'date', value: today(), required: true })),
    h('label', { class: 'f full' }, 'Motivo *', h('input', { name: 'reason', required: true, maxlength: 160, placeholder: 'ex.: avariado, partido, deitado fora' })),
    codeField(),
  ], (b) => api('POST', `/api/assets/${a.id}/writeoff`, b), 'Abate registado (fica no histórico e sai do valor do património).', 'Registar abate');
}
function tabInvest(x) {
  const ed = canEditH(x), list = investmentsOf(x.id), I = invSummary(x), gs = gracesOf(x.id);
  const byCat = D.catalog.invCats.map((c) => [c, list.filter((v) => !v.void && v.category === c).reduce((a, v) => a + v.value, 0)]).filter(([, v]) => v);
  return h('section', { class: 'panel' }, h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', `Investimentos · ${eur(I.gross, 0)} bruto`),
    ed ? h('button', { class: 'btn pri sm', onclick: () => openInvest(x) }, icon('plus'), 'Registar investimento') : RO() ? chip('', icon('lock'), 'Só consulta') : null),
    h('p', { class: 'help' }, 'Obras e serviços que ficam no alojamento. Não entram no custo mensal nem no custo por pessoa. Equipamentos e mobiliário registam-se em «Património» (sem duplicar valores).'),
    h('div', { class: 'hsum' }, h('div', h('span', 'Bruto'), h('b', eur(I.gross, 0))), h('div', h('span', 'Compensado por carências'), h('b', I.comp ? `− ${eur(I.comp, 0)}` : '—')), h('div', h('span', 'Líquido Fonsat'), h('b', eur(I.net, 0)))),
    byCat.length ? h('div', { class: 'legend' }, byCat.map(([c, v]) => h('span', h('b', eur(v, 0)), ` ${c}`))) : null,
    list.length ? table(['Data', 'Descrição', 'Categoria', { t: 'Bruto', n: true }, { t: 'Carência', n: true }, { t: 'Líquido', n: true }, 'Observações', ''], list.map((v) => {
      const c = Math.min(v.value, gs.filter((g) => g.investment_id === v.id).reduce((a, g) => a + graceTotal(x, g), 0));
      return h('tr', { class: v.void ? 'void' : '' }, td(dateLabel(v.date)), h('td', { class: 'wrap' }, h('b', v.description), histList(v.hist)), td(v.category), td(eur(v.value), true), td(c ? `− ${eur(c, 0)}` : '—', true), td(eur(v.value - c), true), h('td', { class: 'wrap' }, v.notes || '—'),
        h('td', { class: 'acts' }, v.void ? chip('', 'Anulado') : ed ? h('span', { class: 'inl' }, h('button', { class: 'btn sm', onclick: () => openInvest(x, v) }, isGestor() ? null : icon('lock'), 'Corrigir'),
          h('button', { class: 'btn sm dng', onclick: () => openVoid('investments', v.id, `Anular «${v.description}»`) }, 'Anular')) : null)); })) : h('p', { class: 'muted' }, 'Sem investimentos registados.'));
}
function openInvest(x, v = null) {
  apiForm(v ? 'Corrigir investimento' : 'Registar investimento', [
    field('Data *', h('input', { type: 'date', name: 'date', value: v?.date ?? today(), required: true })),
    field('Categoria', h('select', { name: 'category' }, D.catalog.invCats.map((c) => h('option', { value: c, selected: v?.category === c }, c)))),
    h('label', { class: 'f full' }, 'Descrição *', h('input', { name: 'description', required: true, maxlength: 120, value: v?.description ?? '' })),
    field('Valor (€) *', h('input', { name: 'value', inputmode: 'decimal', required: true, value: v ? String(v.value).replace('.', ',') : '' })),
    field('Observações', h('input', { name: 'notes', maxlength: 200, value: v?.notes ?? '', placeholder: 'ex.: n.º da fatura, fornecedor' })),
    v ? codeField() : null,
  ], (b) => api('PUT', '/api/investments', { ...(v ? { id: v.id } : { house_id: x.id }), ...b }), v ? 'Investimento corrigido.' : 'Investimento registado.');
}
function openVoid(kind, id, title) {
  apiForm(title, [h('label', { class: 'f full' }, 'Motivo da anulação *', h('input', { name: 'reason', required: true, maxlength: 160 })), h('p', { class: 'help full' }, 'Não se apaga: fica no histórico como anulado e deixa de contar.'), codeField()],
    (b) => api('POST', `/api/${kind}/${id}/void`, b), kind === 'investments' ? 'Investimento anulado (fica no histórico).' : 'Carência anulada (fica no histórico).', 'Anular');
}
function tabGraces(x) {
  const ed = canEditH(x), I = invSummary(x), cur = today();
  const all = (D.graces ?? []).filter((g) => g.house_id === x.id), invs = investmentsOf(x.id);
  const invName = (g) => (g.inv_pending ? h('span', { class: 'warn-t' }, 'Obra ainda não registada') : g.investment_id ? invs.find((v) => v.id === g.investment_id)?.description ?? '—' : h('span', { class: 'muted' }, 'Sem obra (desconto)'));
  return h('div',
    h('section', { class: 'panel' }, h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', 'Períodos de carência'),
      ed ? h('button', { class: 'btn pri sm', onclick: () => openGrace(x) }, icon('plus'), 'Registar carência') : RO() ? chip('', icon('lock'), 'Só consulta') : null),
      h('p', { class: 'help' }, 'Ligada a uma obra: compensa o investimento (investimento líquido) e não baixa o custo mensal. Sem obra: é um desconto e baixa o custo mensal desses meses. Assim a compensação nunca conta duas vezes. A carência não mexe no património.'),
      all.length ? table(['Período', 'Tipo', { t: 'Dispensado/mês', n: true }, { t: 'Total previsto', n: true }, { t: 'Até hoje', n: true }, 'Motivo', 'Associada a', ''], all.map((g) => h('tr', { class: g.void ? 'void' : '' },
        td(`${dateLabel(g.start_date)} – ${dateLabel(g.end_date)}`), td(g.type === 'total' ? 'Total' : 'Parcial'), td(g.type === 'total' ? 'renda toda' : eur(g.amount), true),
        td(eur(graceTotal(x, g), 0), true), td(eur(graceTotal(x, g, cur), 0), true),
        h('td', { class: 'wrap' }, g.reason, histList(g.hist)), h('td', { class: 'wrap' }, invName(g)),
        h('td', { class: 'acts' }, g.void ? chip('', 'Anulada') : ed ? h('span', { class: 'inl' }, h('button', { class: 'btn sm', onclick: () => openGrace(x, g) }, isGestor() ? null : icon('lock'), 'Corrigir'),
          h('button', { class: 'btn sm dng', onclick: () => openVoid('graces', g.id, 'Anular carência') }, 'Anular')) : null)))) : h('p', { class: 'muted' }, 'Sem carências registadas.')),
    h('section', { class: 'panel' }, h('h2', 'Investimento e compensação'),
      h('div', { class: 'hsum' }, h('div', h('span', 'Investimento bruto'), h('b', eur(I.gross, 0))), h('div', h('span', 'Compensado por carências'), h('b', I.comp ? `− ${eur(I.comp, 0)}` : '—')), h('div', h('span', 'Investimento líquido Fonsat'), h('b', eur(I.net, 0)))),
      I.free ? h('p', { class: 'help sp' }, `Carências sem obra: ${eur(I.free, 0)} (já descontadas no custo mensal).`) : null,
      I.pending ? alert('warn', `${eur(I.pending, 0)} de carência por obras ainda sem o investimento registado: registe a obra em «Investimentos» e associe-a.`) : null,
      I.excess ? alert('warn', `A carência excede o valor da obra em ${eur(I.excess, 0)}: o investimento líquido fica em 0 e o excesso não se conta.`) : null));
}
function openGrace(x, g = null) {
  const invs = investmentsOf(x.id).filter((v) => !v.void);
  const type = h('select', { name: 'type', onchange: () => { amount.disabled = type.value === 'total'; } }, h('option', { value: 'total', selected: g?.type !== 'parcial' }, 'Total (não paga renda)'), h('option', { value: 'parcial', selected: g?.type === 'parcial' }, 'Parcial'));
  const amount = h('input', { name: 'amount', inputmode: 'decimal', value: g?.amount != null ? String(g.amount).replace('.', ',') : '', disabled: g?.type !== 'parcial' });
  apiForm(g ? 'Corrigir carência' : 'Registar carência', [
    field('Início *', h('input', { type: 'date', name: 'start_date', value: g?.start_date ?? today(), required: true })),
    field('Fim *', h('input', { type: 'date', name: 'end_date', value: g?.end_date ?? '', required: true })),
    field('Tipo', type),
    field('Valor dispensado por mês (€)', amount, `Renda atual: ${eur(x.rent)}. Nos meses incompletos conta proporcionalmente aos dias.`),
    h('label', { class: 'f full' }, 'Motivo *', h('input', { name: 'reason', required: true, maxlength: 160, value: g?.reason ?? '', placeholder: 'ex.: compensação pelas obras da cozinha' })),
    h('label', { class: 'f full' }, 'Associada a investimento / obra', h('select', { name: 'investment_id' }, h('option', { value: '' }, 'Não: é um desconto (baixa o custo mensal)'),
      invs.map((v) => h('option', { value: v.id, selected: g?.investment_id === v.id }, `${v.description} · ${eur(v.value, 0)} (${dateLabel(v.date)})`)),
      h('option', { value: 'pendente', selected: !!g?.inv_pending }, 'Obra ainda não registada (fica por confirmar)'))),
    g ? codeField() : null,
  ], (b) => {
    const overlap = gracesOf(x.id).find((q) => q.id !== g?.id && q.start_date <= b.end_date && b.start_date <= q.end_date);
    if (overlap && !confirm(`Já há uma carência neste período (${dateLabel(overlap.start_date)} – ${dateLabel(overlap.end_date)}). Registar mesmo assim?`)) return Promise.reject(Object.assign(new Error('Cancelado: nada foi gravado.'), { status: 0 }));
    return api('PUT', '/api/graces', { ...(g ? { id: g.id } : { house_id: x.id }), ...b });
  }, g ? 'Carência corrigida.' : 'Carência registada.');
}

// ---------- Visão do Diretor (só consulta) ----------
// Camadas delegação › região › alojamento (árvore ou cartões), entradas e saídas, histórico de 12 meses.
// Custo por pessoa = custo ÷ pessoas alojadas, ponderado nos totais (só alojamentos com custo e com pessoas).
const DIRS = () => D.dir ?? { cost_limit: null, low_occ: 50, history: [] };
/** Ecrã de telemóvel (a Visão do Diretor fica compacta). Ao atravessar o limite, redesenha. */
const PHONE_MQ = matchMedia('(max-width:560px)');
const PHONE = () => PHONE_MQ.matches;
PHONE_MQ.addEventListener('change', () => { if (user && D) render(); });
const LIMIT = () => DIRS().cost_limit;
const LOWP = () => pct(DIRS().low_occ);
const daysIn = (m) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
const monthEnd = (m) => `${m}-${pad(daysIn(m))}`;
/** Dia que conta em cada mês: hoje no mês corrente, o último dia nos meses passados. */
const refDay = (m) => (m === thisMonth() ? today() : monthEnd(m));
let stayIdx = { D: null, m: new Map() };
const staysOfHouse = (id) => {
  if (stayIdx.D !== D) { stayIdx = { D, m: new Map() }; for (const s of D.stays) { if (!stayIdx.m.has(s.house_id)) stayIdx.m.set(s.house_id, []); stayIdx.m.get(s.house_id).push(s); } }
  return stayIdx.m.get(id) ?? [];
};
const REG = (x) => x.region || 'Sem região';
/** Números de um alojamento num mês. used = null quando a ocupação é desconhecida. */
function fin(x, m = thisMonth()) {
  const started = !x.contract_start || x.contract_start <= monthEnd(m);
  const mc = started ? monthCost(x, m) : null, cost = mc?.total ?? null;
  const used = occUnknown(x) ? null : staysOfHouse(x.id).filter((s) => isCurrent(s, refDay(m))).length;
  const cap = x.capacity ?? null, lim = LIMIT();
  const perPerson = cost != null && used ? cost / used : null;
  let state = 'green', why = 'Dentro do limite';
  if (!x.active) [state, why] = ['grey', 'Inativo'];
  else if (cost == null) [state, why] = ['grey', 'Sem renda nem despesas registadas'];
  else if (used == null) [state, why] = ['grey', 'Ocupação por confirmar'];
  else if (used === 0) [state, why] = ['empty', 'Vazio com custo'];
  else if (lim == null) [state, why] = ['none', 'Sem limite definido'];
  else if (perPerson > lim) [state, why] = ['red', 'Acima do limite'];
  return { cost, used, cap, perPerson, perBed: cost != null && cap ? cost / cap : null, state, why, noRent: x.rent == null && cost != null, lowOcc: cap && used != null ? used / cap < DIRS().low_occ / 100 : false };
}
function agg(list, m = thisMonth()) {
  const F = list.filter((x) => x.active).map((x) => [x, fin(x, m)]);
  const sum = (f) => F.reduce((a, [, s]) => a + (f(s) ?? 0), 0);
  const withPP = F.filter(([, s]) => s.cost != null && s.used);
  const ppCost = withPP.reduce((a, [, s]) => a + s.cost, 0), ppPeople = withPP.reduce((a, [, s]) => a + s.used, 0);
  const empty = F.filter(([, s]) => s.state === 'empty');
  return { n: F.length, cost: sum((s) => s.cost), people: sum((s) => s.used),
    cap: sum((s) => (s.used != null ? s.cap : null)), usedKnownCap: sum((s) => (s.cap != null ? s.used : null)),
    free: sum((s) => (s.cap != null && s.used != null ? Math.max(s.cap - s.used, 0) : null)),
    over: sum((s) => (s.cap != null && s.used != null ? Math.max(s.used - s.cap, 0) : null)),
    perPerson: ppPeople ? ppCost / ppPeople : null, ppBase: withPP.length, ppOf: F.filter(([, s]) => s.used == null || s.used > 0).length,
    empty: empty.length, emptyCost: empty.reduce((a, [, s]) => a + (s.cost ?? 0), 0) };
}
/** Investimento (bruto, compensado, líquido), descontos sem obra e património de uma lista de alojamentos (ativos e inativos). */
function invAgg(list) {
  const I = list.map(invSummary), s = (k) => I.reduce((a, q) => a + q[k], 0);
  return { inv: s('gross'), comp: s('comp'), net: s('net'), graceFree: s('free'), assets: list.reduce((a, x) => a + assetValue(x), 0) };
}
const stOf = (A) => (A.perPerson == null ? 'grey' : LIMIT() == null ? 'none' : A.perPerson > LIMIT() ? 'red' : 'green');
/** Entradas e saídas do mês e o que mexeram no custo por pessoa face ao mês anterior (mesma base do custo ponderado). */
function moves(list, m = thisMonth()) {
  const pm = addMonths(m, -1);
  let inn = 0, out = 0, C0 = 0, C1 = 0, P0 = 0, P1 = 0;
  for (const x of list.filter((q) => q.active)) {
    for (const s of staysOfHouse(x.id)) { if (s.start_date.startsWith(m)) inn++; if (s.end_date?.startsWith(m)) out++; }
    const a = fin(x, pm), b = fin(x, m);
    if (a.cost != null && b.cost != null && a.used && b.used) { C0 += a.cost; C1 += b.cost; P0 += a.used; P1 += b.used; }
  }
  if (!P0 || !P1) return { inn, out, d: null };
  // efeito das pessoas (custo do mês anterior ÷ pessoas de agora) + efeito da variação dos custos
  return { inn, out, d: C1 / P1 - C0 / P0, ePeople: C0 / P1 - C0 / P0, eCost: (C1 - C0) / P1 };
}
/** Dados que a equipa ainda está a completar (neutro: para o Diretor não são alertas). */
function pendingData(x) {
  if (!x.active) return [];
  const I = invSummary(x), nv = assetUnknown(x);
  return [x.rent == null ? 'renda por preencher' : null, x.capacity == null ? 'lotação por preencher' : null, occUnknown(x) ? 'ocupação por confirmar' : null,
    nv ? `${nv} artigo${nv === 1 ? '' : 's'} do património sem valor de compra` : null,
    I.pending ? `carência por obras (${eur(I.pending, 0)}) sem a obra registada` : null,
    I.excess ? `carência excede o valor da obra em ${eur(I.excess, 0)}` : null].filter(Boolean);
}
const sgn = (v) => (v > 0.5 ? '+' : v < -0.5 ? '−' : '');
const deltaEl = (M) => (M.d == null ? h('span', { class: 'muted' }, '—')
  : h('span', { class: `dlt ${M.d > 0.5 ? 'up' : M.d < -0.5 ? 'down' : ''}`, title: M.ePeople == null ? null : `${sgn(M.ePeople)}${eur(Math.abs(M.ePeople), 0)} pelas entradas e saídas · ${sgn(M.eCost)}${eur(Math.abs(M.eCost), 0)} pela variação dos custos` },
    M.d > 0.5 ? '▲ ' : M.d < -0.5 ? '▼ ' : '', `${sgn(M.d)}${eur(Math.abs(M.d), 0)}`));
const movesEl = (M) => h('span', { class: 'mv' }, h('span', { title: 'Entradas' }, `+${M.inn}`), h('span', { class: 'muted' }, ' / '), h('span', { title: 'Saídas' }, `−${M.out}`));
const occEl = (used, cap) => (cap && used != null ? h('span', { class: 'occ' }, h('span', { class: 'bar' }, h('span', { style: `width:${Math.min(100, (used / cap) * 100)}%`, class: used / cap < DIRS().low_occ / 100 ? 'lo' : '' })), pct((used / cap) * 100)) : h('span', { class: 'muted' }, '—'));
const ppChip = (st, v, emptyTxt = false) => chip(`c-${st}`, h('span', { class: `dot c-${st}` }), emptyTxt ? 'Vazio' : eur(v, 0));
const noRentMark = (s) => (s.noRent ? h('span', { class: 'inc', title: 'Sem renda registada: o custo só inclui as despesas' }, 'sem renda') : null);
const ppSub = (A) => (A.ppBase < A.ppOf ? `ponderado · ${A.ppBase} de ${A.ppOf} alojamentos ocupados com custo` : 'ponderado · custo ÷ pessoas alojadas');

const DRILL = { open: new Set(), d: '', r: '', hist: '' };
const groupsOf = (d, r) => {
  const act = D.houses.filter((x) => x.active);
  if (!d) return D.delegations.map(([k, l]) => ({ key: k, label: l, list: D.houses.filter((x) => x.delegation === k), kind: 'd' }));
  if (!r) return [...new Set(act.filter((x) => x.delegation === d).map(REG))].sort((a, b) => a.localeCompare(b, 'pt'))
    .map((reg) => ({ key: reg, label: reg, list: act.filter((x) => x.delegation === d && REG(x) === reg), kind: 'r', d }));
  return act.filter((x) => x.delegation === d && REG(x) === r).sort((a, b) => a.name.localeCompare(b.name, 'pt', { numeric: true })).map((x) => ({ key: x.id, label: x.name, list: [x], kind: 'h', x }));
};
function treeView() {
  const row = (g, depth) => {
    const A = agg(g.list), M = moves(g.list), id = g.kind === 'd' ? `d:${g.key}` : `r:${g.d}|${g.key}`;
    const isH = g.kind === 'h', s = isH ? fin(g.x) : null, open = !isH && DRILL.open.has(id), st = isH ? s.state : stOf(A);
    const toggle = () => { if (open) DRILL.open.delete(id); else DRILL.open.add(id); render(); };
    const name = isH ? h('a', { href: `#/casa/${g.x.id}`, onclick: (e) => e.stopPropagation() }, g.label) : h('b', g.label);
    const sub = isH ? (s.state === 'empty' ? 'vazio' : s.used == null ? 'ocupação por confirmar' : null) : `${A.n} alojamento${A.n === 1 ? '' : 's'}`;
    const out = [h('tr', { class: `lv${depth}${isH ? '' : ' link'}`, onclick: isH ? () => { location.hash = `#/casa/${g.x.id}`; } : toggle, 'aria-expanded': isH ? null : String(open) },
      h('td', { class: 'nm' }, h('span', { class: 'tw-i' }, isH ? h('span', { class: `dot c-${st}`, title: s.why }) : h('span', { class: `car${open ? ' o' : ''}` }, '▸')), h('span', { class: 'nmt' }, name, sub ? h('small', sub) : null)),
      td(isH ? (s.used == null ? '?' : `${s.used}${s.cap != null ? `/${s.cap}` : ''}`) : num(A.people), true),
      td(isH ? (s.cap != null && s.used != null ? Math.max(0, s.cap - s.used) : '—') : num(A.free), true),
      h('td', { class: 'n c-occ' }, isH ? occEl(s.used, s.cap) : occEl(A.usedKnownCap, A.cap)),
      h('td', { class: 'n' }, eur(isH ? s.cost : A.cost || null, 0), isH ? noRentMark(s) : null),
      h('td', { class: 'n' }, isH ? ppChip(st, s.perPerson, s.state === 'empty') : ppChip(st, A.perPerson)),
      h('td', { class: 'n c-mv' }, movesEl(M)),
      h('td', { class: 'n' }, deltaEl(M)))];
    if (open) for (const c of groupsOf(g.kind === 'd' ? g.key : g.d, g.kind === 'r' ? g.key : '')) out.push(...row(c, depth + 1));
    return out;
  };
  const T = agg(D.houses), TM = moves(D.houses);
  return h('div', { class: 'tw tree' }, h('table',
    h('colgroup', h('col', { class: 'c-nm' }), h('col'), h('col'), h('col', { class: 'c-occ' }), h('col'), h('col'), h('col', { class: 'c-mv' }), h('col')),
    h('thead', h('tr', h('th', 'Delegação · região · alojamento'), h('th', { class: 'n' }, 'Pessoas'), h('th', { class: 'n' }, 'Livres'), h('th', { class: 'n c-occ' }, 'Ocupação'), h('th', { class: 'n' }, 'Custo/mês'), h('th', { class: 'n' }, '€/pessoa'), h('th', { class: 'n c-mv', title: 'Entradas / saídas este mês' }, 'Entr./saídas'), h('th', { class: 'n', title: 'Variação do custo por pessoa face ao mês anterior' }, 'Δ €/pessoa'))),
    h('tbody', groupsOf('', '').flatMap((g) => row(g, 0)),
      h('tr', { class: 'tot' }, h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('b', 'Total')), td(num(T.people), true), td(num(T.free), true), h('td', { class: 'n c-occ' }, occEl(T.usedKnownCap, T.cap)), td(eur(T.cost, 0), true), h('td', { class: 'n' }, ppChip(stOf(T), T.perPerson)), h('td', { class: 'n c-mv' }, movesEl(TM)), h('td', { class: 'n' }, deltaEl(TM))))));
}
function cardsView() {
  const { d, r } = DRILL;
  const crumbs = [['', '', 'Todas as delegações'], ...(d ? [[d, '', delLabel(d)]] : []), ...(r ? [[d, r, r]] : [])];
  return h('div',
    h('nav', { class: 'crumbs', 'aria-label': 'Nível' }, crumbs.map(([cd, cr, l], i) => (i === crumbs.length - 1 ? h('b', l) : [h('a', { href: '#/', onclick: (e) => { e.preventDefault(); DRILL.d = cd; DRILL.r = cr; render(); } }, l), h('span', { class: 'muted' }, ' › ')]))),
    h('div', { class: 'grid' }, groupsOf(d, r).map((g) => {
      const A = agg(g.list), isH = g.kind === 'h', s = isH ? fin(g.x) : null, st = isH ? s.state : stOf(A);
      const go = (e) => { if (isH) return; e.preventDefault(); if (g.kind === 'd') DRILL.d = g.key; else DRILL.r = g.key; render(); };
      const usedTxt = isH ? (s.used == null ? 'por confirmar' : s.used === 0 ? 'vazio' : num(s.used)) : num(A.people);
      return h('a', { class: `card dcard c-${st}`, href: isH ? `#/casa/${g.x.id}` : '#/', onclick: go },
        h('div', { class: 't' }, h('div', h('div', { class: 'name' }, g.label, isH ? deductTag(g.x) : null), h('div', { class: 'reg' }, isH ? [g.x.code, REG(g.x), DEL_SHORT[g.x.delegation]].filter(Boolean).join(' · ') : `${A.n} alojamento${A.n === 1 ? '' : 's'}`)), isH ? null : h('span', { class: 'go' }, 'abrir ›')),
        h('div', { class: 'big' }, eur(isH ? s.cost : A.cost || null, 0), h('small', 'por mês'), isH ? noRentMark(s) : null),
        h('div', { class: 'row' }, h('span', 'Funcionários alojados'), h('b', usedTxt)),
        h('div', { class: 'row key camas' }, h('span', 'Camas'), h('b', isH ? (s.cap == null ? 'lotação ?' : `${s.used ?? '?'} de ${s.cap}`) : h('span', `${num(A.usedKnownCap)} de ${num(A.cap)}`, A.people > A.usedKnownCap ? h('small', { class: 'need', title: 'Funcionários em alojamentos sem lotação registada' }, ` +${A.people - A.usedKnownCap} sem lotação`) : null))),
        h('div', { class: 'occrow' }, isH ? occBar(s.used ?? 0, s.cap) : occBar(A.usedKnownCap, A.cap), h('span', pct(isH ? (s.cap && s.used != null ? (s.used / s.cap) * 100 : null) : (A.cap ? (A.usedKnownCap / A.cap) * 100 : null)))),
        h('div', { class: 'row' }, h('span', 'Camas livres'), h('b', isH ? (s.cap != null && s.used != null ? Math.max(0, s.cap - s.used) : '—') : num(A.free))),
        isH ? null : h('div', { class: 'row' }, h('span', 'Alojamentos vazios'), h('b', { class: A.empty ? 'warn-t' : '' }, num(A.empty))),
        h('div', { class: 'row key pp' }, h('span', 'Custo por pessoa'), isH ? ppChip(st, s.perPerson, s.state === 'empty') : ppChip(st, A.perPerson)));
    })));
}
/** Gráfico simples de um só valor (nunca dois eixos), com dica ao passar o rato. */
function miniChart({ rows, val, kind, color, label, ref = null, refLabel = '', tip }) {
  const W2 = 520, H = 200, L0 = 44, B = 24, T = 12, vals = rows.map(val).filter((v) => v != null);
  const max = (vals.length ? Math.max(...vals, ref ?? 0) : ref ?? 0) * 1.12 || 1;
  const step = Math.pow(10, Math.floor(Math.log10(max / 4))); const tick = [1, 2, 2.5, 5, 10].map((k) => k * step).find((v) => max / v <= 5);
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (txt != null) e.textContent = txt; return e; };
  svg.setAttribute('viewBox', `0 0 ${W2} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  const y = (v) => H - B - (v / max) * (H - B - T);
  for (let v = 0; v <= max; v += tick) { svg.append(el('line', { class: 'gl', x1: L0, x2: W2, y1: y(v), y2: y(v) })); svg.append(el('text', { class: 'ax', x: L0 - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v))); }
  const bw = (W2 - L0) / rows.length, cx = (i) => L0 + bw * i + bw / 2;
  if (ref != null) { svg.append(el('line', { class: 'ref', x1: L0, x2: W2, y1: y(ref), y2: y(ref) })); svg.append(el('text', { class: 'ax refl', x: W2 - 4, y: y(ref) - 5, 'text-anchor': 'end' }, refLabel)); }
  if (kind === 'bar') rows.forEach((r, i) => { const v = val(r); if (!v) return; const w = Math.min(26, bw * 0.6), x0 = cx(i) - w / 2, y1 = y(v), hh = H - B - y1, rr = Math.min(4, hh / 2);
    svg.append(el('path', { d: `M${x0},${H - B} V${y1 + rr} Q${x0},${y1} ${x0 + rr},${y1} H${x0 + w - rr} Q${x0 + w},${y1} ${x0 + w},${y1 + rr} V${H - B} Z`, fill: color })); });
  else {
    const pts = rows.map((r, i) => [cx(i), val(r)]).filter(([, v]) => v != null);
    if (pts.length) {
      svg.append(el('path', { d: pts.map(([px, v], i) => `${i ? 'L' : 'M'}${px},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      const [lx, lv] = pts[pts.length - 1]; svg.append(el('circle', { cx: lx, cy: y(lv), r: 4, fill: color, stroke: 'var(--panel)', 'stroke-width': 2 }));
    }
  }
  rows.forEach((r, i) => { if (i % 2 === rows.length % 2) return; svg.append(el('text', { class: 'ax', x: cx(i), y: H - 7, 'text-anchor': 'middle' }, monthLabel(r.m).replace(/\/20/, '/'))); });
  let tipEl = document.getElementById('tip');
  if (!tipEl) { tipEl = h('div', { id: 'tip', class: 'ctip', hidden: true }); document.body.append(tipEl); }
  rows.forEach((r, i) => {
    const hit = el('rect', { class: 'hit', x: L0 + bw * i, y: T, width: bw, height: H - B - T });
    hit.addEventListener('mousemove', (e) => { tipEl.replaceChildren(h('div', { class: 't' }, monthLabel(r.m)), ...tip(r).map(([l, v]) => h('div', { class: 'r' }, h('span', l), h('b', v))));
      tipEl.hidden = false; tipEl.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 230)}px`; tipEl.style.top = `${e.clientY + 14}px`; });
    hit.addEventListener('mouseleave', () => { tipEl.hidden = true; });
    svg.append(hit);
  });
  return h('div', { class: 'chart' }, svg);
}
function historyPanel() {
  const list = D.houses.filter((x) => !DRILL.hist || x.delegation === DRILL.hist);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(thisMonth(), i - 11));
  const rows = months.map((m) => { const A = agg(list, m), M = moves(list, m); return { m, people: A.people, pp: A.perPerson, cost: A.cost, inn: M.inn, out: M.out, d: M.d }; });
  const a = rows[0], b = rows[rows.length - 1], tin = rows.slice(1).reduce((s, r) => s + r.inn, 0), tout = rows.slice(1).reduce((s, r) => s + r.out, 0);
  const tip = (r) => [['Pessoas alojadas', num(r.people)], ['Entradas / saídas', `+${r.inn} / −${r.out}`], ['Custo mensal', eur(r.cost, 0)], ['Custo por pessoa', eur(r.pp, 0)]];
  const diff = (x1, x0, f) => (x1 != null && x0 != null ? `${sgn(x1 - x0)}${f(Math.abs(x1 - x0))}` : '—');
  return dirBlock('hist', h('span', 'Histórico ', h('span', { class: 'muted' }, '· últimos 12 meses')), PHONE() ? h('span', { class: 'muted small' }, `${num(a.people)} → ${num(b.people)} pessoas`) : null,
    h('div', { class: 'sect', style: 'margin-top:0' }, PHONE() ? h('span') : h('h2', 'Histórico ', h('span', { class: 'muted' }, '· últimos 12 meses')),
      seg([['', 'Todas'], ...D.delegations], DRILL.hist, (v) => { DRILL.hist = v; render(); })),
    h('div', { class: 'hsum' },
      h('div', h('span', 'Pessoas alojadas'), h('b', `${num(a.people)} → ${num(b.people)}`), h('small', `${diff(b.people, a.people, num)} em 12 meses`)),
      h('div', h('span', 'Entradas e saídas'), h('b', `+${tin} / −${tout}`), h('small', 'nos últimos 11 meses')),
      h('div', h('span', 'Custo por pessoa'), h('b', `${eur(a.pp, 0)} → ${eur(b.pp, 0)}`), h('small', [diff(b.pp, a.pp, (v) => eur(v, 0)), LIMIT() != null ? `limite ${eur(LIMIT(), 0)}` : null].filter(Boolean).join(' · '))),
      h('div', h('span', 'Custo mensal'), h('b', `${eur(a.cost, 0)} → ${eur(b.cost, 0)}`), h('small', 'renda + despesas'))),
    h('div', { class: 'grid2' },
      h('div', h('h3', 'Pessoas alojadas'), miniChart({ rows, val: (r) => r.people, kind: 'bar', color: 'var(--c1)', label: 'Pessoas alojadas por mês', tip })),
      h('div', h('h3', 'Custo por pessoa'), miniChart({ rows, val: (r) => r.pp, kind: 'line', color: 'var(--c2)', label: 'Custo por pessoa por mês', ref: LIMIT(), refLabel: LIMIT() != null ? `limite ${eur(LIMIT(), 0)}` : '', tip }))),
    h('details', { class: 'fold sp' }, h('summary', h('span', { class: 'small' }, 'Ver em tabela')),
      table(['Mês', { t: 'Pessoas', n: true }, { t: 'Entradas', n: true }, { t: 'Saídas', n: true }, { t: 'Custo mensal', n: true }, { t: '€/pessoa', n: true }, { t: 'Δ €/pessoa', n: true }],
        rows.map((r) => h('tr', td(monthLabel(r.m)), td(num(r.people), true), td(`+${r.inn}`, true), td(`−${r.out}`, true), td(eur(r.cost, 0), true), td(eur(r.pp, 0), true), h('td', { class: 'n' }, deltaEl({ d: r.d })))))),
    h('p', { class: 'help' }, 'Pessoas: as entradas e saídas registadas na aplicação (meses antes dos registos podem aparecer com menos pessoas). Custo: a renda atual de cada alojamento (o histórico de rendas ainda não é guardado) e as despesas do mês, reais quando lançadas. Δ €/pessoa: quanto o custo por pessoa mudou face ao mês anterior; passe o rato para ver que parte vem das entradas e saídas e que parte vem dos custos.'));
}
/** Bloco da Visão do Diretor: no computador um painel com título; no telemóvel fechado, a abrir ao tocar (com um número de resumo). */
function dirBlock(key, title, sum, ...body) {
  const hist = key === 'hist';
  if (!PHONE()) return h('section', { class: 'panel' }, hist ? null : h('h2', title), ...body);
  return foldBox(`dir:${key}`, 'panel fold dfold', [h('span', { class: 'dft' }, title), sum], ...body);
}
function viewDirector() {
  const list = D.houses, A = agg(list), lim = LIMIT();
  const act = list.filter((x) => x.active);
  const pend = list.filter((x) => x.active).map((x) => [x, pendingData(x)]).filter(([, p]) => p.length);
  const phone = PHONE(), mode = phone ? 'cartoes' : mem.drill ?? 'arvore', allOpen = D.delegations.every(([k]) => DRILL.open.has(`d:${k}`));
  const contracts = list.filter((x) => x.active && x.contract_end && daysUntil(x.contract_end) <= 90).sort((a, b) => a.contract_end.localeCompare(b.contract_end));
  const dep = list.filter((x) => x.active && x.deposit_amount != null);
  return h('div', { class: 'dirv' },
    h('div', { class: 'head' }, h('div', h('h1', 'Visão do Diretor'), h('div', { class: 'sub' }, `Todas as delegações · ${monthLabel(thisMonth())} · `, lim != null ? `limite ${eur(lim, 0)} por pessoa` : h('a', { href: '#/definicoes' }, 'definir o limite por pessoa'))),
      h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/patrimonio' }, icon('box'), 'Património'), h('a', { class: 'btn', href: '#/mapa', onclick: () => { mem.mapDel = ''; remember(); } }, icon('map'), 'Mapa'))),
    // cartões principais: os mesmos do painel geral (alojamentos, ocupação, camas livres, custo mensal, custo por pessoa)
    (() => { const T = totals(act); return kpiRow(T, monthLabel(thisMonth()), list, T.perPerson == null || lim == null ? 'main' : T.perPerson > lim ? 'bad' : 'good'); })(),
    h('section', { class: 'panel' },
      h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', 'Delegações, regiões e alojamentos'),
        h('span', { class: 'inl' }, mode === 'arvore' ? h('button', { class: 'btn ghost sm', onclick: () => { DRILL.open.clear(); if (!allOpen) D.delegations.forEach(([k]) => DRILL.open.add(`d:${k}`)); render(); } }, allOpen ? 'Fechar tudo' : 'Abrir delegações') : null,
          phone ? null : seg([['arvore', 'Árvore', 'list'], ['cartoes', 'Cartões', 'grid']], mode, (v) => { mem.drill = v; remember(); render(); }))),
      mode === 'arvore' ? treeView() : cardsView(),
      h('div', { class: 'legend sp' },
        lim != null ? [h('span', h('span', { class: 'dot c-green' }), `Até ${eur(lim, 0)}/pessoa`), h('span', h('span', { class: 'dot c-red' }), `Acima de ${eur(lim, 0)}/pessoa`)] : h('span', h('span', { class: 'dot c-none' }), 'Sem limite definido'),
        h('span', h('span', { class: 'dot c-empty' }), 'Vazio com custo'), h('span', h('span', { class: 'dot c-grey' }), 'Sem dados suficientes'),
        h('span', h('span', { class: 'occ' }, h('span', { class: 'bar' }, h('span', { class: 'lo', style: 'width:35%' }))), `ocupação abaixo de ${LOWP()}`),
        mode === 'arvore' ? [h('span', h('span', { class: 'dlt up' }, '▲'), 'custo por pessoa subiu'), h('span', h('span', { class: 'dlt down' }, '▼'), 'desceu')] : null)),
    historyPanel(),
    h('div', { class: 'grid2' },
    (() => { const V = invAgg(list); return dirBlock('inv', 'Investimento e património', h('b', eur(V.net, 0)),
      h('dl', { class: 'facts tight' }, h('dt', 'Investimento bruto'), h('dd', eur(V.inv, 0)), h('dt', 'Compensado por carências'), h('dd', V.comp ? `− ${eur(V.comp, 0)}` : '—'),
        h('dt', h('b', 'Investimento líquido')), h('dd', h('b', eur(V.net, 0))), h('dt', 'Descontos de renda sem obra'), h('dd', eur(V.graceFree, 0)),
        h('dt', 'Património Fonsat'), h('dd', h('a', { href: '#/patrimonio' }, eur(V.assets, 0))))); })(),
    dirBlock('ctr', 'Contratos e cauções', (() => { const n = contracts.filter((x) => daysUntil(x.contract_end) >= 0).length; return n ? chip('warn', `${n} a terminar`) : null; })(),
      h('dl', { class: 'facts tight' },
        h('dt', 'Contratos a terminar (90 dias)'), h('dd', String(contracts.filter((x) => daysUntil(x.contract_end) >= 0).length)),
        h('dt', 'Contratos já terminados'), h('dd', String(contracts.filter((x) => daysUntil(x.contract_end) < 0).length)),
        h('dt', 'Cauções registadas'), h('dd', `${eur(dep.reduce((s, x) => s + x.deposit_amount, 0), 0)} · ${dep.length} alojamento${dep.length === 1 ? '' : 's'}`),
        h('dt', 'Das quais disponíveis'), h('dd', eur(dep.filter((x) => x.deposit_available).reduce((s, x) => s + x.deposit_amount, 0), 0))),
      contracts.length ? h('details', { class: 'fold sp' }, h('summary', h('span', { class: 'small' }, 'Ver contratos')), table(['Alojamento', 'Fim', { t: 'Dias', n: true }], contracts.map((x) => { const d = daysUntil(x.contract_end); return h('tr', td(houseLink(x)), td(dateLabel(x.contract_end)), td(d < 0 ? 'terminou' : d, true)); }))) : null)),
    pend.length ? h('details', { class: 'panel fold pendp' }, h('summary', h('span', 'Dados por confirmar ', chip('', `${pend.length} alojamento${pend.length === 1 ? '' : 's'}`)), h('span', { class: 'small muted' }, 'informação que a equipa ainda está a completar')),
      h('ul', { class: 'pend' }, pend.map(([x, p]) => h('li', houseLink(x), h('span', { class: 'muted' }, `${REG(x)} · ${DEL_SHORT[x.delegation]}`), h('span', p.join(' · ')))))) : null);
}
/** Ficha para o Diretor: números, funcionários (nome, profissão, entrada, quarto), custos e dados. Só consulta. */
const DIR_TABS = [['resumo', 'Resumo'], ['funcionarios', 'Funcionários'], ['custos', 'Custos'], ['investimentos', 'Investimentos'], ['patrimonio', 'Património'], ['carencias', 'Carências'], ['contrato', 'Contrato e caução']];
/** Pessoas necessárias para o custo por pessoa ficar no limite, sem passar a lotação. */
function needFor(s) {
  const lim = LIMIT();
  if (s.cost == null || lim == null) return { text: lim == null ? 'sem limite definido' : '—' };
  const n = Math.max(1, Math.ceil(s.cost / lim));
  if (s.cap != null && n > s.cap) return { n, text: `nem cheio chega (${eur(s.cost / s.cap, 0)}/pessoa)`, bad: true };
  if (s.used != null && s.used >= n) return { n, text: `já cumpre (mín. ${n})`, ok: true };
  return { n, text: `${n} pessoas${s.used != null ? ` (+${n - s.used})` : ''}${s.cap == null ? ' · lotação ?' : ''}` };
}
function tabSummaryDir(x) {
  const mc = monthCost(x, thisMonth()), I = invSummary(x), dd = (l, v) => [h('dt', l), h('dd', v)];
  return h('div', { class: 'cols' },
    h('section', { class: 'panel' }, h('h2', 'Custo deste mês'),
      h('dl', { class: 'facts' }, ...dd('Renda', eur(mc?.rentContract)), mc?.grace ? dd('Carência sem obra', `− ${eur(mc.grace)}`) : [],
        ...dd('Despesas', mc ? [eur(mc.expenses), ' ', h('span', { class: 'muted small' }, mc.adjusted ? 'reais' : 'fixas')] : '—'), ...dd('Total', h('b', eur(mc?.total)))),
      h('h3', 'Fora do custo mensal'),
      h('dl', { class: 'facts' }, ...dd('Investimento bruto', eur(I.gross, 0)), ...dd('Compensado por carências', I.comp ? `− ${eur(I.comp, 0)}` : '—'), ...dd('Investimento líquido', h('b', eur(I.net, 0))),
        ...dd('Património Fonsat', eur(assetValue(x), 0)), ...dd('Caução', depositInfo(x)))),
    locationBlock(x));
}
function tabContractDir(x) {
  const c = contractInfo(x), dd = (l, v) => [h('dt', l), h('dd', v)];
  const rh = (D.rentHist ?? []).filter((r) => r.house_id === x.id);
  return h('div', { class: 'cols' },
    h('section', { class: 'panel' }, h('h2', 'Contrato'),
      h('dl', { class: 'facts' }, ...dd('Proprietário', x.owner_name || '—'), ...dd('Início', dateLabel(x.contract_start)),
        ...dd('Fim', x.contract_end ? h('span', { class: c.level ? `${c.level}-t` : '' }, c.text) : h('span', { class: 'muted' }, 'sem fim definido')),
        ...dd('Renda atual', [eur(x.rent), x.rent_due_day ? h('span', { class: 'muted' }, ` · vence a dia ${x.rent_due_day}`) : null])),
      h('h3', 'Histórico da renda'),
      rh.length ? table(['Data', { t: 'Renda', n: true }, 'Registado por'], [...rh].reverse().map((r) => h('tr', td(dateLabel(r.at.slice(0, 10))), td(r.create ? eur(r.after) : [h('span', { class: 'muted' }, `${eur(r.before)} → `), eur(r.after)], true), td(r.by))))
        : h('p', { class: 'muted' }, 'Sem alterações registadas.')),
    h('section', { class: 'panel' }, h('h2', 'Caução'),
      h('dl', { class: 'facts' }, ...dd('Valor', eur(x.deposit_amount)), ...dd('Disponível', x.deposit_amount == null ? '—' : x.deposit_available ? 'sim' : 'não'))));
}
function viewHouseDir(x) {
  const s = fin(x), p = pendingData(x), need = needFor(s);
  const tab = DIR_TABS.some(([k]) => k === mem.dtab) ? mem.dtab : 'resumo';
  const body = { resumo: tabSummaryDir, funcionarios: tabWorkersDir, custos: tabCosts, investimentos: tabInvest, patrimonio: tabAssets, carencias: tabGraces, contrato: tabContractDir }[tab](x, s);
  return h('div', { class: 'dirv dficha' },
    h('a', { href: '#/', class: 'back' }, icon('back'), 'Visão do Diretor'),
    h('div', { class: 'head' },
      h('div', h('h1', x.name), h('div', { class: 'sub' }, ppChip(s.state, s.perPerson, s.state === 'empty'), h('span', [x.code, x.building ? `Edifício ${x.building}` : null, x.region, delLabel(x.delegation)].filter(Boolean).join(' · ')), x.active ? null : chip('', 'Inativo'))),
      chip('', icon('lock'), 'Só consulta')),
    deductBanner(x),
    p.length ? h('p', { class: 'pendline' }, h('b', 'Dados por confirmar: '), p.join(' · ')) : null,
    h('div', { class: 'kpis' },
      kpi(h('span', icon('users'), 'Pessoas alojadas'), s.used == null ? '?' : h('span', num(s.used), s.cap != null ? h('small', ` / ${s.cap} camas`) : h('small', ' · lotação ?')), s.lowOcc ? `ocupação abaixo de ${LOWP()}` : null, '', occBar(s.used ?? 0, s.cap)),
      kpi('Custo mensal', h('span', eur(s.cost, 0), noRentMark(s)), `${monthLabel(thisMonth())} · renda + despesas`),
      kpi('Custo por pessoa', eur(s.perPerson, 0), s.why, s.state === 'red' ? 'bad' : s.state === 'green' ? 'good' : 'main'),
      kpi('Custo por cama', eur(s.perBed, 0), s.cap == null ? 'lotação desconhecida' : 'se estivesse cheio'),
      kpi('Para o limite', need.n ? `${need.n} pessoas` : '—', need.text, need.bad ? 'bad' : need.ok ? 'good' : '')),
    h('div', { class: 'tabs', role: 'tablist' }, DIR_TABS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => { mem.dtab = k; remember(); render(); } }, l))),
    body);
}
function tabWorkersDir(x, s) {
  const list = occupantsNow(x.id).sort((a, b) => a.start_date.localeCompare(b.start_date) || workerName(a.worker_id).localeCompare(workerName(b.worker_id)));
  const cur = thisMonth();
  return h('section', { class: 'panel' },
    h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', 'Funcionários alojados ', h('span', { class: 'muted' }, s.used == null ? '· ocupação por confirmar' : `· ${s.used}${s.cap != null ? ` de ${s.cap} camas` : ''}`)), chip('', icon('lock'), 'Só consulta')),
    list.length ? table(['Nome', 'Profissão', 'Entrada', 'Quarto'], list.map((st) => { const w = worker(st.worker_id);
      return h('tr', h('td', h('b', w?.name ?? '—'), st.start_date.startsWith(cur) ? h('span', { class: 'tag2' }, 'entrou este mês') : null), td(w?.profession || h('span', { class: 'muted' }, '—')), td(dateLabel(st.start_date)), td(roomName(st.room_id) ?? h('span', { class: 'muted' }, '—'))); }))
      : h('p', { class: 'muted' }, s.used == null ? 'A ocupação deste alojamento ainda está por confirmar.' : 'Ninguém alojado neste momento.'),
    h('p', { class: 'help' }, 'Só nome, profissão, data de entrada e quarto: sem contactos nem documentos. Entradas, saídas e transferências são feitas pelo gestor e pelos coordenadores.'));
}
// --- Património (Diretor: só consulta; quem regista é o gestor ou o coordenador, na ficha) ---
const PAT = { open: new Set(), cats: new Set(), del: '' };
const fonsatAssets = (list) => list.filter((x) => x.active).flatMap((x) => assetsOf(x).filter((a) => a.owner === 'fonsat').map((a) => ({ ...a, x })));
function patSum(list) {
  const it = fonsatAssets(list);
  return { units: it.reduce((s, a) => s + a.qty, 0), value: it.filter((a) => a.unit_value != null).reduce((s, a) => s + a.qty * a.unit_value, 0), noValue: it.filter((a) => a.unit_value == null).length, items: it };
}
const patHead = (first) => h('thead', h('tr', h('th', first), h('th', { class: 'n' }, first.startsWith('Artigo') ? 'Alojamentos' : 'Registos'), h('th', { class: 'n' }, 'Unidades'), h('th', { class: 'n' }, 'Valor'), h('th', { class: 'n' }, 'Sem valor de compra')));
const patCols = () => h('colgroup', h('col', { class: 'c-nm' }), h('col'), h('col'), h('col'), h('col'));
/** Por artigo (camas, televisões, sofás…): totais por categoria e, ao abrir, onde está cada um. */
function itemsTree() {
  const list = D.houses.filter((x) => !PAT.del || x.delegation === PAT.del), T = patSum(list);
  const cats = [...D.catalog.assetCats, ...new Set(T.items.map((a) => a.category).filter((c) => !D.catalog.assetCats.includes(c)))];
  const rows = cats.flatMap((c) => {
    const it = T.items.filter((a) => a.category === c), open = PAT.cats.has(c), houses = new Set(it.map((a) => a.x.id)).size;
    const units = it.reduce((q, a) => q + a.qty, 0), value = it.filter((a) => a.unit_value != null).reduce((q, a) => q + a.qty * a.unit_value, 0), nv = it.filter((a) => a.unit_value == null).length;
    const bad = it.filter((a) => ['Mau', 'Avariado'].includes(a.condition)).reduce((q, a) => q + a.qty, 0);
    if (!it.length) return [h('tr', { class: 'lv0 off' }, h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('span', { class: 'nmt' }, h('b', c), h('small', 'sem registos da Fonsat'))), td('—', true), td('—', true), td('—', true), td('—', true))];
    const out = [h('tr', { class: 'lv0 link', onclick: () => { if (open) PAT.cats.delete(c); else PAT.cats.add(c); render(); }, 'aria-expanded': String(open) },
      h('td', { class: 'nm' }, h('span', { class: 'tw-i' }, h('span', { class: `car${open ? ' o' : ''}` }, '▸')), h('span', { class: 'nmt' }, h('b', c), h('small', bad ? `${bad} un. em mau estado ou avariadas` : 'em bom estado ou razoável'))),
      td(num(houses), true), td(num(units), true), td(eur(value, 0), true), h('td', { class: 'n' }, nv ? h('span', { class: 'muted' }, `${nv} por confirmar`) : '—'))];
    if (open) for (const a of [...it].sort((p, q) => p.x.delegation.localeCompare(q.x.delegation) || REG(p.x).localeCompare(REG(q.x)) || p.x.name.localeCompare(q.x.name)))
      out.push(h('tr', { class: 'lv1 item' },
        h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('span', { class: 'nmt' }, houseLink(a.x), h('small', `${REG(a.x)} · ${DEL_SHORT[a.x.delegation]} · ${a.name} · ${a.condition}`))),
        td('', true), td(`${a.qty} un.`, true), td(a.unit_value != null ? eur(a.qty * a.unit_value, 0) : h('span', { class: 'muted' }, 'sem valor'), true),
        h('td', { class: 'n' }, h('span', { class: 'muted' }, a.unit_value != null ? `${eur(a.unit_value, 0)}/un.` : 'por confirmar'))));
    return out;
  });
  return h('div',
    h('div', { class: 'toolbar' }, seg([['', 'Todas'], ...D.delegations], PAT.del, (v) => { PAT.del = v; render(); })),
    h('div', { class: 'tw tree pat' }, h('table', patCols(), patHead('Artigo · onde está'),
      h('tbody', rows, h('tr', { class: 'tot' }, h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('b', 'Total')), td(num(new Set(T.items.map((a) => a.x.id)).size), true), td(num(T.units), true), td(eur(T.value, 0), true), td(T.noValue ? `${T.noValue} por confirmar` : '—', true))))));
}
function viewAssetsDir() {
  const T = patSum(D.houses), active = D.houses.filter((x) => x.active);
  const nHouses = active.filter((x) => fonsatAssets([x]).length).length;
  const row = (g, depth) => {
    const P = patSum(g.list), isH = g.kind === 'h', id = isH ? `h:${g.x.id}` : g.kind === 'd' ? `d:${g.key}` : `r:${g.d}|${g.key}`, open = PAT.open.has(id);
    const nAct = g.list.filter((x) => x.active).length;
    const out = [h('tr', { class: `lv${depth} link`, onclick: () => { if (open) PAT.open.delete(id); else PAT.open.add(id); render(); }, 'aria-expanded': String(open) },
      h('td', { class: 'nm' }, h('span', { class: 'tw-i' }, h('span', { class: `car${open ? ' o' : ''}` }, '▸')),
        h('span', { class: 'nmt' }, h('b', g.label), h('small', isH ? `${REG(g.x)} · ${DEL_SHORT[g.x.delegation]}` : `${nAct} alojamento${nAct === 1 ? '' : 's'}`))),
      td(num(P.items.length), true), td(num(P.units), true), td(eur(P.value, 0), true),
      h('td', { class: 'n' }, P.noValue ? h('span', { class: 'muted' }, `${P.noValue} por confirmar`) : '—'))];
    if (open && !isH) for (const c of groupsOf(g.kind === 'd' ? g.key : g.d, g.kind === 'r' ? g.key : '')) out.push(...row(c, depth + 1));
    if (open && isH) {
      out.push(h('tr', { class: `lv${depth + 1} item` }, h('td', { class: 'nm', colspan: 5 }, P.items.length ? null : h('span', { class: 'muted' }, 'Sem património Fonsat registado. '), h('a', { href: `#/casa/${g.x.id}`, onclick: () => { mem.dtab = 'patrimonio'; remember(); } }, 'Abrir a ficha →'))));
      for (const a of P.items) out.push(h('tr', { class: `lv${depth + 1} item` },
        h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('span', { class: 'nmt' }, h('span', a.name), h('small', `${a.category} · ${a.condition}${a.unit_value != null ? ` · ${eur(a.unit_value, 0)}/un.` : ''}${a.acquired ? ` · desde ${dateLabel(a.acquired)}` : ''}`))),
        td('', true), td(`${a.qty} un.`, true), td(a.unit_value != null ? eur(a.qty * a.unit_value, 0) : h('span', { class: 'muted' }, 'sem valor'), true), h('td', { class: 'n' }, a.unit_value != null ? '' : h('span', { class: 'muted' }, 'por confirmar'))));
    }
    return out;
  };
  const allOpen = D.delegations.every(([k]) => PAT.open.has(`d:${k}`)), mode = mem.pat ?? 'aloj';
  return h('div', { class: 'dirv' },
    h('a', { href: '#/', class: 'back' }, icon('back'), 'Visão do Diretor'),
    h('div', { class: 'head' }, h('div', h('h1', 'Património'), h('div', { class: 'sub' }, 'Todas as delegações · bens da Fonsat nos alojamentos · valor de aquisição, sem depreciação')), chip('', icon('lock'), 'Só consulta')),
    h('div', { class: 'kgrid' },
      kpi(h('span', icon('box'), 'Valor do património'), eur(T.value, 0), 'valor de aquisição'),
      kpi('Unidades', num(T.units), `${num(T.items.length)} registo${T.items.length === 1 ? '' : 's'}`),
      kpi(h('span', icon('building'), 'Alojamentos com património'), num(nHouses), `de ${active.length} ativos`),
      kpi('Sem valor de compra', num(T.noValue), T.noValue === 1 ? 'registo por confirmar' : 'registos por confirmar')),
    h('section', { class: 'panel' },
      h('div', { class: 'sect', style: 'margin-top:0' }, h('h2', mode === 'item' ? 'Por artigo' : 'Por delegação, região e alojamento'),
        h('span', { class: 'inl' }, mode === 'item' ? null : h('button', { class: 'btn ghost sm', onclick: () => { PAT.open.clear(); if (!allOpen) D.delegations.forEach(([k]) => PAT.open.add(`d:${k}`)); render(); } }, allOpen ? 'Fechar tudo' : 'Abrir delegações'),
          seg([['aloj', 'Por alojamento', 'building'], ['item', 'Por artigo', 'box']], mode, (v) => { mem.pat = v; remember(); render(); }))),
      mode === 'item' ? itemsTree() : h('div', { class: 'tw tree pat' }, h('table', patCols(), patHead('Delegação · região · alojamento'),
        h('tbody', groupsOf('', '').flatMap((g) => row(g, 0)),
          h('tr', { class: 'tot' }, h('td', { class: 'nm' }, h('span', { class: 'tw-i' }), h('b', 'Total')), td(num(T.items.length), true), td(num(T.units), true), td(eur(T.value, 0), true), td(T.noValue ? `${T.noValue} por confirmar` : '—', true))))),
      h('p', { class: 'help' }, 'O património é registado pelo gestor ou pelo coordenador na ficha de cada alojamento (incluindo transferências e abates). Só conta o que é da Fonsat; o que pertence ao proprietário não entra.')),
    T.noValue ? h('details', { class: 'panel fold pendp' }, h('summary', h('span', 'Sem valor de compra ', chip('', `${T.noValue} registo${T.noValue === 1 ? '' : 's'}`)), h('span', { class: 'small muted' }, 'dados por confirmar: o valor total ainda não os inclui')),
      h('ul', { class: 'pend' }, T.items.filter((a) => a.unit_value == null).map((a) => h('li', houseLink(a.x), h('span', { class: 'muted' }, `${REG(a.x)} · ${DEL_SHORT[a.x.delegation]}`), h('span', `${a.name} · ${a.qty} un.`))))) : null);
}
function viewDirSettings() {
  const S = DIRS(), box = msgBox();
  const f = h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(f)); act(() => api('PUT', '/api/settings/diretor', b), 'Definições guardadas.', box); } },
    field('Limite de custo mensal por pessoa (€)', h('input', { name: 'cost_limit', inputmode: 'decimal', value: S.cost_limit == null ? '' : String(S.cost_limit).replace('.', ','), placeholder: 'sem limite' }), 'Verde até ao limite (inclusive); vermelho acima; cinzento sem dados suficientes. Vazio = sem limite.'),
    field('Ocupação mínima (%)', h('input', { name: 'low_occ', inputmode: 'decimal', value: String(S.low_occ), required: true }), 'Abaixo desta ocupação a barra fica cor de laranja e o alojamento aparece com ocupação baixa.'),
    box, h('div', { class: 'acts' }, h('span'), h('button', { class: 'btn pri', type: 'submit' }, 'Guardar')));
  return h('div', h('div', { class: 'head' }, h('div', h('h1', 'Definições'), h('div', { class: 'sub' }, 'Referências da Visão do Diretor'))),
    h('div', { class: 'cols' },
      h('section', { class: 'panel' }, h('h2', 'Limite e ocupação mínima'), f),
      h('section', { class: 'panel' }, h('h2', 'Histórico'), S.history.length
        ? h('ul', { class: 'hist' }, S.history.map((r) => h('li', `${dateLabel(r.at.slice(0, 10))} · ${r.summary} · ${r.user_name}`)))
        : h('p', { class: 'muted' }, 'Ainda sem alterações.'))));
}

// ---------- menu lateral ----------
/** Botão para encolher / abrir a barra lateral (só ícones; fica memorizado). */
function sideToggle() {
  const min = !!mem.sideMin;
  return h('button', { type: 'button', class: 'btn ghost icon-btn sidetoggle', title: min ? 'Abrir o menu' : 'Encolher o menu', 'aria-label': min ? 'Abrir o menu' : 'Encolher o menu', 'aria-expanded': String(!min),
    onclick: () => { mem.sideMin = !min; remember(); document.body.classList.toggle('sidemin', !min); side(location.hash.replace(/^#\/?/, '')); fvBadges(); } }, min ? '»' : '«');
}
function side(route) {
  const el = document.getElementById('side'); el.replaceChildren();
  document.body.classList.toggle('sidemin', !!mem.sideMin);
  if (!user) return;
  const curHouse = /^casa\/(\d+)$/.exec(route); const hd = curHouse && house(Number(curHouse[1]))?.delegation;
  const link = (r, label, ic) => h('a', { href: `#/${r}`, title: label, 'aria-current': route === r || (hd && r === `d/${hd}`) ? 'page' : null }, icon(ic), h('span', { class: 'lbl' }, label));
  const pref = document.documentElement.dataset.themePref || 'auto';
  const foot = () => h('div', { class: 'foot' },
      isMaster() ? h('div', { class: 'theme viewas' }, h('span', { class: 'lbl' }, 'Ver como'), seg(VIEWS, role(), (v) => { mem.viewAs = v; remember(); location.hash = '#/'; render(); })) : null,
      h('div', { class: 'theme' }, h('span', { class: 'lbl' }, 'Tema'), seg([['light', 'Claro', 'sun'], ['dark', 'Escuro', 'moon'], ['auto', 'Automático', 'auto']], pref, (v) => window.setTheme(v), 'icons')),
      h('div', { class: 'me' },
        h('div', { class: 'avatar sm' }, initials(user.name)),
        h('div', { class: 'who' }, h('b', user.name), h('span', isMaster() ? `Master · a ver como ${ROLE_LABEL[role()]}` : roleText(user)), RO() ? h('span', { class: 'chip' }, 'Só leitura') : null),
        h('button', { class: 'btn ghost icon-btn', title: 'Mudar palavra-passe', 'aria-label': 'Mudar palavra-passe', onclick: () => openOwnPassword() }, icon('lock')),
        h('button', { class: 'btn ghost icon-btn', title: 'Sair', 'aria-label': 'Sair', onclick: async () => { await api('POST', '/api/auth/logout', {}).catch(() => {}); fvIdb.clear(); user = null; session.csrf = null; location.hash = '#/'; render(); } }, icon('logout'))));
  document.body.classList.toggle('fleetmode', isFleetRoute(route) && canFleet());
  if (isFleetRoute(route) && canFleet()) { fleetSide(el, route, foot()); el.prepend(sideToggle()); return; }
  el.append(
    h('a', { class: 'brand', href: '#/' }, h('img', { src: '/logo.jpg', alt: '', width: 32, height: 32 }), h('span', 'Fonsat', h('small', 'Alojamentos'))),
    isDir() ? h('nav', { 'aria-label': 'Principal' },
      h('div', { class: 'sec' }, 'Visão do Diretor'), link('', 'Painel', 'euro'), link('patrimonio', 'Património', 'box'), link('mapa', 'Mapa', 'map'),
      h('div', { class: 'sec' }, 'Geral'), link('definicoes', 'Definições', 'gear')) :
    h('nav', { 'aria-label': 'Principal' },
      seesAll() ? link('', 'Painel', 'home') : null,
      h('div', { class: 'sec' }, seesAll() ? 'Delegações' : 'Delegação'),
      ...(seesAll() ? D.delegations.map(([k, l]) => link(`d/${k}`, l, 'building')) : [link(`d/${user.delegation}`, delLabel(user.delegation), 'building')]),
      h('div', { class: 'sec' }, 'Geral'),
      link('mapa', 'Mapa', 'map'), link('funcionarios', 'Funcionários', 'users'),
      (() => { const a = link('manutencao', 'Manutenção', 'tool'); if (route.startsWith('vistoria')) a.setAttribute('aria-current', 'page');
        const op = D.maintOpen ?? [], late = op.filter((i) => i.due_date && i.due_date < today()).length;
        if (op.length) a.append(h('span', { class: `navbadge${late ? ' bad' : ''}`, title: `${op.length} por resolver${late ? ` · ${late} fora do prazo` : ''}` }, String(op.length))); return a; })(),
      noAudit() ? null : link('historico', 'Histórico', 'clock'),
      RO() ? null : (() => { const n = pendingReviews().length; const a = link('correcoes', 'Correções', 'list'); if (n) a.append(h('span', { class: 'navbadge', title: `${n} por aplicar` }, String(n))); return a; })(),
      isMaster() ? link('utilizadores', 'Utilizadores', 'users') : null,
      null),
    foot());
  el.prepend(sideToggle());
}

let lastRoute = null;
function render() {
  document.body.classList.remove('mapfull', 'vfocus'); // o mapa em janela toda só vale dentro do Mapa
  for (const m of maps) m.remove();
  maps = []; mounts = [];
  let route = location.hash.replace(/^#\/?/, '');
  const main = document.getElementById('main');
  document.body.classList.toggle('anon', !user);
  if (!user) { lastRoute = null; side(route); main.replaceChildren(viewLogin()); return; }
  if (!D && !user.mustChange) { main.replaceChildren(h('p', { class: 'muted' }, 'A carregar…')); return; }
  if (user.mustChange) { document.getElementById('side').replaceChildren(); document.body.classList.add('anon'); main.replaceChildren(viewNewPassword()); return; }
  // diretor: só a Visão do Diretor, o mapa, as fichas e as suas definições
  if (isFleetRoute(route) && !canFleet()) { route = ''; history.replaceState(null, '', '#/'); }
  if (isDir() && !(isFleetRoute(route) && canFleet()) && !(route === '' || route === 'mapa' || route === 'patrimonio' || route === 'definicoes' || /^casa\/\d+$/.test(route))) { route = ''; history.replaceState(null, '', '#/'); }
  if ((route === 'utilizadores' && !isMaster()) || (route === 'historico' && noAudit())) route = '';
  document.getElementById('tip')?.setAttribute('hidden', '');
  if (!seesAll() && (route === '' || (/^d\//.test(route) && route !== `d/${user.delegation}`))) { route = `d/${user.delegation}`; history.replaceState(null, '', `#/${route}`); }
  side(route);
  const mh = /^casa\/(\d+)$/.exec(route), md = /^d\/(\w+)$/.exec(route);
  const node = mh ? viewHouse(Number(mh[1])) : md && D.delegations.some(([k]) => k === md[1]) ? viewDelegation(md[1])
    : isFleetRoute(route) ? viewFleetPage(fvSec(route)) : route === 'mapa' ? viewMap() : route === 'funcionarios' ? viewWorkers() : route === 'historico' ? viewAudit() : route === 'definicoes' ? (isDir() ? viewDirSettings() : viewSettings()) : isDir() ? (route === 'patrimonio' ? viewAssetsDir() : viewDirector()) : route === 'utilizadores' ? viewUsers() : route === 'correcoes' ? viewCorrections() : route === 'manutencao' ? viewMaint() : /^vistoria(\/\d+)?$/.test(route) ? viewInspection(Number(route.split('/')[1]) || null) : viewDashboard();
  // animação de entrada só quando muda de página; mensagens de confirmação só animam a primeira vez
  const routeChanged = route !== lastRoute; lastRoute = route;
  node.classList?.toggle('enter', routeChanged);
  const flashNode = flash && Date.now() - flash.at < 4000 ? alert(flash.kind, flash.text) : undoNode();
  if (flashNode && flash && !flash.shown) { flashNode.classList.add('pop'); flash.shown = true; }
  main.replaceChildren(flashNode, node,
    datalist('entry-reasons', ENTRY_REASONS), datalist('exit-reasons', EXIT_REASONS),
    datalist('regions', [...new Set(D.houses.map((x) => x.region).filter(Boolean))].sort()));
  for (const f of mounts) f();
  if (routeChanged) countUp(node);
}

initMaint({ D: () => D, user: () => user, house, delLabel, seesAll, canEditH, RO, W, kpi, chip, seg, icon, dialog, mem, remember, render, reload, mount: (f) => mounts.push(f) });
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
document.addEventListener('themechange', () => render());
try {
  const r = await api('GET', '/api/auth/me');
  user = r.user; session.csrf = r.csrf ?? null;
  if (user && !user.mustChange) await reload();
} catch (e) { user = null; console.error(e.message); }
render();
