// Manutenção dos alojamentos: pendências (cartões + lista), vistorias com checklist assinado (telemóvel/tablet) e relatório em PDF.
// As pendências chegam do responsável (link da lista semanal), da vistoria (cada «Mal») ou registadas à mão.
import { h, eur, num, dateLabel, alert, table, td, api } from '/ui.js';
import { CHECK_SECTIONS, CHECK_ITEMS, GENERAL, DUE_DAYS } from '/checklist.js';

let C = null; // contexto da app (D, utilizador, ícones, janelas…), dado por initMaint
export const initMaint = (ctx) => { C = ctx; };

const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const days = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 864e5);
const ST = { aberta: ['Aberta', 'warn'], em_curso: ['Em curso', 's-unknown'], tratada: ['Tratada', 's-ok'], anulada: ['Anulada', ''] };
const PRIO = { urgente: ['Urgente', 'bad'], normal: ['Normal', ''], baixa: ['Baixa', ''] };
const SRC = { responsavel: 'Responsável', vistoria: 'Vistoria', gestor: 'Registada' };
const isOpen = (i) => i.status === 'aberta' || i.status === 'em_curso';
const overdue = (i) => isOpen(i) && i.due_date && i.due_date < today();

let cache = null; // resposta de /api/manutencao
async function load(force = false) { if (!cache || force) cache = await api('GET', '/api/manutencao'); return cache; }
const houseName = (id) => cache?.houses.find((x) => x.id === id)?.name ?? C.house(id)?.name ?? '—';

// ---------- fotos: reduzidas no telemóvel (JPEG ~1280 px, ≤ ~300 KB) ----------
export async function shrinkPhoto(file, max = 1280) {
  // a CSP só deixa imagens 'self' e data: (não blob:), por isso a foto é lida como data URL
  const url = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(file); });
  {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let q = 0.8, d = c.toDataURL('image/jpeg', q);
    while (d.length * 0.75 > 300 * 1024 && q > 0.35) { q -= 0.1; d = c.toDataURL('image/jpeg', q); }
    return d;
  }
}
/** Botão «Tirar foto» (abre a câmara no telemóvel; no computador escolhe ficheiro) + miniaturas com ✕. */
function photoPicker(list, { max = 3, label = 'Tirar foto', onchange = () => {}, canAdd = () => true } = {}) {
  const thumbs = h('div', { class: 'mphotos' });
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const btn = h('button', { type: 'button', class: 'btn sm' }, C.icon('camera'), label);
  const draw = () => {
    thumbs.replaceChildren(...list.map((d, n) => h('span', { class: 'mthumb' }, h('img', { src: d, alt: `Foto ${n + 1}` }),
      h('button', { type: 'button', class: 'mx', 'aria-label': 'Retirar foto', onclick: () => { list.splice(n, 1); draw(); onchange(); } }, '✕'))));
    btn.disabled = list.length >= max;
  };
  btn.addEventListener('click', () => { if (!canAdd()) { window.alert('Chegou ao máximo de fotos desta vistoria.'); return; } input.click(); });
  input.addEventListener('change', async () => {
    const f = input.files[0]; input.value = ''; if (!f) return;
    btn.disabled = true;
    try { list.push(await shrinkPhoto(f)); } catch { window.alert('Não foi possível ler a foto. Tente outra vez.'); }
    draw(); onchange();
  });
  draw();
  return h('div', { class: 'mpick' }, btn, input, thumbs);
}
const photoStrip = (ids) => (ids?.length ? h('div', { class: 'mphotos' }, ids.map((id) => h('a', { class: 'mthumb', href: `/api/manutencao/foto/${id}`, target: '_blank', rel: 'noopener' }, h('img', { src: `/api/manutencao/foto/${id}`, alt: 'Foto do problema', loading: 'lazy' })))) : null);

// ---------- página «Manutenção» ----------
const PERIODS = [['m', 'Este mês'], ['3', 'Últimos 3 meses'], ['a', 'Este ano'], ['t', 'Tudo']];
const periodFrom = (p) => { const t = today(); return p === 'm' ? `${t.slice(0, 7)}-01` : p === '3' ? addDays(t, -91) : p === 'a' ? `${t.slice(0, 4)}-01-01` : '0000'; };

export function viewMaint() {
  const { mem, remember } = C;
  mem.mtSt ??= 'abertas'; mem.mtPer ??= 'a'; mem.mtTab ??= 'pend'; mem.mtQ ??= ''; mem.mtDel ??= ''; mem.mtSrc ??= '';
  const body = h('div', h('p', { class: 'muted' }, 'A carregar…'));
  const draw = () => {
    if (!body.isConnected && body.dataset.drawn) return;
    body.dataset.drawn = '1';
    const d = cache, from = periodFrom(mem.mtPer);
    const vis = d.issues.filter((i) => (!mem.mtDel || d.houses.find((x) => x.id === i.house_id)?.delegation === mem.mtDel));
    const open = vis.filter(isOpen), done = vis.filter((i) => i.status === 'tratada' && i.resolved_on >= from);
    const avg = done.length ? done.reduce((s, i) => s + Math.max(0, days(i.occurred_on, i.resolved_on)), 0) / done.length : null;
    const spent = done.reduce((s, i) => s + (i.cost ?? 0), 0), noCost = done.filter((i) => i.cost == null).length;
    const insp = d.inspections.filter((s) => s.visit_date >= from && (!mem.mtDel || d.houses.find((x) => x.id === s.house_id)?.delegation === mem.mtDel));
    const urg = open.filter((i) => i.priority === 'urgente').length, late = open.filter(overdue).length;
    const kpis = h('div', { class: 'kpis' },
      C.kpi('Por resolver', String(open.length), [urg ? `${urg} urgente(s)` : null, late ? `${late} fora do prazo` : null].filter(Boolean).join(' · ') || 'nenhuma fora do prazo', late || urg ? 'bad' : ''),
      C.kpi('Tratadas', String(done.length), PERIODS.find(([k]) => k === mem.mtPer)[1].toLowerCase()),
      C.kpi('Tempo médio de resolução', avg == null ? '—' : `${num(avg, 1)} dias`, 'da ocorrência à resolução'),
      C.kpi('Gasto em manutenção', eur(spent, 0), noCost ? `${noCost} tratada(s) sem valor indicado` : 'nas pendências tratadas', 'main'),
      C.kpi('Vistorias', String(insp.length), insp[0] ? `última a ${dateLabel(insp[0].visit_date)}` : 'nenhuma no período'));
    const delSel = C.seesAll() ? h('select', { 'aria-label': 'Delegação', onchange: (e) => { mem.mtDel = e.target.value; remember(); draw(); } },
      h('option', { value: '' }, 'Todas as delegações'), C.D().delegations.map(([k, l]) => h('option', { value: k, selected: mem.mtDel === k }, l))) : null;
    const top = h('div', { class: 'toolbar' }, C.seg([['pend', 'Pendências', 'list'], ['vist', 'Vistorias', 'check']], mem.mtTab, (v) => { mem.mtTab = v; remember(); draw(); }),
      C.seg(PERIODS.map(([k, l]) => [k, l]), mem.mtPer, (v) => { mem.mtPer = v; remember(); draw(); }), delSel);
    body.replaceChildren(kpis, top, mem.mtTab === 'vist' ? inspList(insp) : issueList(vis, from));
  };
  const issueList = (vis, from) => {
    const q = mem.mtQ.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const counts = { abertas: vis.filter(isOpen).length, tratadas: vis.filter((i) => i.status === 'tratada' && i.resolved_on >= from).length, anuladas: vis.filter((i) => i.status === 'anulada' && i.occurred_on >= from).length };
    let rows = mem.mtSt === 'abertas' ? vis.filter(isOpen) : mem.mtSt === 'tratadas' ? vis.filter((i) => i.status === 'tratada' && i.resolved_on >= from)
      : mem.mtSt === 'anuladas' ? vis.filter((i) => i.status === 'anulada' && i.occurred_on >= from) : vis.filter((i) => isOpen(i) || i.occurred_on >= from);
    if (mem.mtSrc) rows = rows.filter((i) => i.source === mem.mtSrc);
    if (q) rows = rows.filter((i) => norm(`${houseName(i.house_id)} ${i.title} ${i.details}`).includes(q));
    if (mem.mtSt === 'abertas') rows = [...rows].sort((a, b) => (overdue(b) - overdue(a)) || ((a.priority === 'urgente' ? 0 : 1) - (b.priority === 'urgente' ? 0 : 1)) || a.occurred_on.localeCompare(b.occurred_on));
    const search = h('input', { type: 'search', placeholder: 'Procurar alojamento ou problema…', value: mem.mtQ, 'aria-label': 'Procurar' });
    search.addEventListener('input', () => { mem.mtQ = search.value; remember(); const pos = search.selectionStart; draw(); const s2 = body.querySelector('input[type=search]'); s2?.focus(); s2?.setSelectionRange(pos, pos); });
    const bar = h('div', { class: 'toolbar' },
      C.seg([['abertas', `Por resolver (${counts.abertas})`], ['tratadas', `Tratadas (${counts.tratadas})`], ['anuladas', `Anuladas (${counts.anuladas})`], ['todas', 'Todas']], mem.mtSt, (v) => { mem.mtSt = v; remember(); draw(); }),
      h('select', { 'aria-label': 'Origem', onchange: (e) => { mem.mtSrc = e.target.value; remember(); draw(); } }, h('option', { value: '' }, 'Todas as origens'), Object.entries(SRC).map(([k, l]) => h('option', { value: k, selected: mem.mtSrc === k }, l))),
      h('div', { class: 'grow' }, C.icon('search'), search));
    if (!rows.length) return h('div', bar, h('div', { class: 'panel muted' }, mem.mtSt === 'abertas' ? 'Nenhuma pendência por resolver. ✓' : 'Nada neste período.'));
    return h('div', bar, table(['Data', 'Alojamento', 'Problema', 'Origem', 'Prioridade', 'Prazo', 'Estado'], rows.map((i) => {
      const late = overdue(i);
      const tr = h('tr', { class: `link${late ? ' mlate' : ''}`, tabindex: 0, onclick: () => issueDialog(i.id, draw), onkeydown: (e) => { if (e.key === 'Enter') issueDialog(i.id, draw); } },
        td(dateLabel(i.occurred_on)), td(h('b', houseName(i.house_id))),
        td(h('div', i.title, i.photos.length ? h('span', { class: 'muted small', title: `${i.photos.length} foto(s)` }, ' ', C.icon('camera'), i.photos.length) : null), i.details && i.details !== i.title ? h('div', { class: 'muted small mclip' }, i.details) : null),
        td(SRC[i.source]), td(C.chip(PRIO[i.priority][1], PRIO[i.priority][0])),
        td(!isOpen(i) ? '—' : h('span', { class: late ? 'bad' : '' }, dateLabel(i.due_date), late ? h('div', { class: 'small' }, `atrasada ${days(i.due_date, today())} d`) : null)),
        td(h('div', C.chip(ST[i.status][1], ST[i.status][0]), i.status === 'tratada' ? h('div', { class: 'muted small' }, `${days(i.occurred_on, i.resolved_on)} d${i.cost != null ? ` · ${eur(i.cost)}` : ''}`) : isOpen(i) ? h('div', { class: 'muted small' }, days(i.occurred_on, today()) ? `há ${days(i.occurred_on, today())} d` : 'hoje') : null)));
      return tr;
    })));
  };
  const inspList = (list) => {
    if (!list.length) return h('div', { class: 'panel muted' }, 'Nenhuma vistoria neste período.');
    return table(['Data', 'Alojamento', 'Supervisor', 'Estado geral', { t: 'Pendências criadas', n: true }, ''], list.map((s) => h('tr',
      td(dateLabel(s.visit_date)), td(h('b', houseName(s.house_id))), td(s.supervisor),
      td(C.chip(s.general === 'ok' ? 's-ok' : s.general === 'urgente' ? 'bad' : 'warn', GENERAL[s.general][0])), td(String(s.created), true),
      td(h('button', { class: 'btn sm', type: 'button', onclick: () => inspectionPdf(s.id) }, C.icon('download'), 'PDF')))));
  };
  const node = h('div',
    h('div', { class: 'head' },
      h('div', h('h1', 'Manutenção'), h('div', { class: 'sub' }, 'Pendências por resolver, vistorias e gastos de todos os alojamentos')),
      h('div', { class: 'acts' },
        C.W(h('button', { class: 'btn', type: 'button', onclick: () => newIssueDialog(draw) }, C.icon('plus'), 'Nova pendência')),
        C.W(h('a', { class: 'btn pri', href: '#/vistoria' }, C.icon('check'), 'Nova vistoria')))),
    body);
  load(true).then(() => { if (body.isConnected || !body.dataset.drawn) draw(); }).catch((e) => body.replaceChildren(alert('bad', e.message)));
  return node;
}

/** Escolher alojamento escrevendo o nome (lista filtrada). */
function housePicker(onpick, { placeholder = 'Escreva o nome do alojamento…' } = {}) {
  const all = C.D().houses.filter((x) => x.active !== 0 && C.canEditH(x)).sort((a, b) => a.name.localeCompare(b.name, 'pt', { numeric: true }));
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const input = h('input', { type: 'search', placeholder, 'aria-label': 'Alojamento', autocomplete: 'off' });
  const ul = h('ul', { class: 'mhouses' });
  const draw = () => {
    const q = norm(input.value);
    const L = all.filter((x) => !q || norm(`${x.name} ${x.region} ${x.address} ${x.code}`).includes(q)).slice(0, 30);
    ul.replaceChildren(...(L.length ? L.map((x) => h('li', h('button', { type: 'button', onclick: () => onpick(x) }, h('b', x.name), h('span', { class: 'muted small' }, [x.region, C.delLabel(x.delegation)].filter(Boolean).join(' · ')))))
      : [h('li', { class: 'muted' }, 'Nenhum alojamento com esse nome.')]));
  };
  input.addEventListener('input', draw); draw();
  return { el: h('div', { class: 'mhpick' }, input, ul), input };
}

function newIssueDialog(done) {
  let hx = null; const photos = [];
  const picked = h('div');
  const hp = housePicker((x) => { hx = x; picked.replaceChildren(h('div', { class: 'mpicked' }, h('b', x.name), h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { hx = null; picked.replaceChildren(hp.el); hp.input.focus(); } }, 'Mudar'))); });
  picked.append(hp.el);
  const occ = h('input', { type: 'date', value: today(), max: today() });
  const title = h('input', { type: 'text', maxlength: 120, placeholder: 'Ex.: esquentador não aquece' });
  const det = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'Onde está e o que se passa (opcional)' });
  let prio = 'normal';
  const due = h('input', { type: 'date', value: addDays(today(), DUE_DAYS.normal) });
  const pseg = h('div');
  const drawP = () => pseg.replaceChildren(C.seg([['urgente', 'Urgente'], ['normal', 'Normal'], ['baixa', 'Baixa']], prio, (v) => { prio = v; due.value = addDays(occ.value || today(), DUE_DAYS[v]); drawP(); }));
  drawP();
  occ.addEventListener('change', () => { due.value = addDays(occ.value || today(), DUE_DAYS[prio]); });
  const msg = h('div', { 'aria-live': 'polite' });
  const save = h('button', { class: 'btn pri', type: 'button' }, 'Registar pendência');
  const d = C.dialog('Nova pendência', h('div', { class: 'mform' },
    h('label', { class: 'f' }, 'Alojamento', picked),
    h('div', { class: 'mrow2' }, h('label', { class: 'f' }, 'Data da ocorrência', occ), h('label', { class: 'f' }, 'Prazo para resolver', due)),
    h('label', { class: 'f' }, 'Problema', title), h('label', { class: 'f' }, 'Descrição', det),
    h('div', { class: 'f' }, h('span', 'Prioridade'), pseg, h('span', { class: 'help' }, `Prazo sugerido: urgente ${DUE_DAYS.urgente} dias, normal ${DUE_DAYS.normal}, baixa ${DUE_DAYS.baixa} (pode mudar).`)),
    h('div', { class: 'f' }, h('span', 'Fotos (até 3)'), photoPicker(photos)),
    msg, save));
  save.addEventListener('click', async () => {
    if (!hx) { msg.replaceChildren(alert('bad', 'Escolha o alojamento.')); return; }
    save.disabled = true;
    try { await api('POST', '/api/manutencao', { house_id: hx.id, occurred_on: occ.value, title: title.value, details: det.value, priority: prio, due_date: due.value, photos }); d.close(); await C.reload(); await load(true); done(); C.render(); }
    catch (e) { msg.replaceChildren(alert('bad', e.message)); save.disabled = false; }
  });
}

function issueDialog(id, done) {
  const i = cache.issues.find((x) => x.id === id); if (!i) return;
  const can = C.canEditH({ delegation: cache.houses.find((x) => x.id === i.house_id)?.delegation }) && !C.RO();
  const msg = h('div', { 'aria-live': 'polite' });
  const act = async (body) => {
    try { await api('POST', `/api/manutencao/${i.id}`, body); d.close(); await C.reload(); await load(true); done(); C.render(); }
    catch (e) { msg.replaceChildren(alert('bad', e.message)); }
  };
  const actions = h('div', { class: 'mact' });
  const showTreat = () => {
    const on = h('input', { type: 'date', value: today(), max: today(), min: i.occurred_on });
    const cost = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00' });
    const what = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'O que foi feito (ex.: trocado o esquentador pelo canalizador)' });
    actions.replaceChildren(h('div', { class: 'mform' }, h('h3', 'Marcar como tratada'),
      h('div', { class: 'mrow2' }, h('label', { class: 'f' }, 'Data de resolução', on), h('label', { class: 'f' }, 'Valor gasto (€)', cost, h('span', { class: 'help' }, 'Vazio se não houve custo conhecido'))),
      h('label', { class: 'f' }, 'O que foi feito', what),
      h('div', { class: 'mbtns' }, h('button', { class: 'btn pri', type: 'button', onclick: () => act({ action: 'tratar', resolved_on: on.value, cost: cost.value, resolution: what.value }) }, '✓ Guardar como tratada'), h('button', { class: 'btn ghost', type: 'button', onclick: drawActs }, 'Cancelar'))));
  };
  const showReason = (action, label, btn) => {
    const why = h('textarea', { rows: 2, maxlength: 500, placeholder: 'Motivo' });
    actions.replaceChildren(h('div', { class: 'mform' }, h('label', { class: 'f' }, label, why),
      h('div', { class: 'mbtns' }, h('button', { class: `btn${action === 'anular' ? ' dng' : ' pri'}`, type: 'button', onclick: () => act({ action, reason: why.value }) }, btn), h('button', { class: 'btn ghost', type: 'button', onclick: drawActs }, 'Cancelar'))));
  };
  const showEdit = () => {
    const t = h('input', { type: 'text', maxlength: 120, value: i.title }), de = h('textarea', { rows: 3, maxlength: 1000 }); de.value = i.details;
    const oc = h('input', { type: 'date', value: i.occurred_on, max: today() }), du = h('input', { type: 'date', value: i.due_date ?? '' });
    const pr = h('select', Object.entries(PRIO).map(([k, [l]]) => h('option', { value: k, selected: k === i.priority }, l)));
    const co = i.status === 'tratada' ? h('input', { type: 'text', inputmode: 'decimal', value: i.cost != null ? String(i.cost).replace('.', ',') : '' }) : null;
    actions.replaceChildren(h('div', { class: 'mform' }, h('h3', 'Corrigir'), h('label', { class: 'f' }, 'Problema', t), h('label', { class: 'f' }, 'Descrição', de),
      h('div', { class: 'mrow2' }, h('label', { class: 'f' }, 'Data da ocorrência', oc), h('label', { class: 'f' }, 'Prazo', du)), h('div', { class: 'mrow2' }, h('label', { class: 'f' }, 'Prioridade', pr), co ? h('label', { class: 'f' }, 'Valor gasto (€)', co) : h('span')),
      h('div', { class: 'mbtns' }, h('button', { class: 'btn pri', type: 'button', onclick: () => act({ action: 'editar', title: t.value, details: de.value, occurred_on: oc.value, due_date: du.value, priority: pr.value, ...(co ? { cost: co.value } : {}) }) }, 'Guardar'), h('button', { class: 'btn ghost', type: 'button', onclick: drawActs }, 'Cancelar'))));
  };
  const showPhotos = () => {
    const list = [];
    actions.replaceChildren(h('div', { class: 'mform' }, h('h3', 'Acrescentar fotos'), photoPicker(list, { max: Math.max(0, 6 - i.photos.length) }),
      h('div', { class: 'mbtns' }, h('button', { class: 'btn pri', type: 'button', onclick: () => (list.length ? act({ action: 'fotos', photos: list }) : null) }, 'Guardar fotos'), h('button', { class: 'btn ghost', type: 'button', onclick: drawActs }, 'Cancelar'))));
  };
  function drawActs() {
    if (!can) { actions.replaceChildren(); return; }
    actions.replaceChildren(h('div', { class: 'mbtns' },
      isOpen(i) ? h('button', { class: 'btn pri', type: 'button', onclick: showTreat }, '✓ Marcar como tratada') : null,
      i.status === 'aberta' ? h('button', { class: 'btn', type: 'button', onclick: () => act({ action: 'em_curso' }) }, 'Em curso') : null,
      h('button', { class: 'btn', type: 'button', onclick: showEdit }, C.icon('edit'), 'Corrigir'),
      i.photos.length < 6 ? h('button', { class: 'btn', type: 'button', onclick: showPhotos }, C.icon('camera'), 'Fotos') : null,
      isOpen(i) ? h('button', { class: 'btn ghost dng', type: 'button', onclick: () => showReason('anular', 'Porque se anula (ex.: repetida, não era um problema)', 'Anular pendência') }, 'Anular') : null,
      !isOpen(i) ? h('button', { class: 'btn', type: 'button', onclick: () => showReason('reabrir', 'Porque se reabre', 'Reabrir') }, 'Reabrir') : null));
  }
  drawActs();
  const late = overdue(i);
  const d = C.dialog(i.title, h('div', { class: 'mdet' },
    h('div', { class: 'msub' }, h('b', houseName(i.house_id)), C.chip(ST[i.status][1], ST[i.status][0]), C.chip(PRIO[i.priority][1], PRIO[i.priority][0]), late ? C.chip('bad', `atrasada ${days(i.due_date, today())} d`) : null),
    h('dl', { class: 'mfacts' },
      h('dt', 'Ocorrência'), h('dd', dateLabel(i.occurred_on)), h('dt', 'Origem'), h('dd', SRC[i.source]),
      isOpen(i) ? [h('dt', 'Prazo'), h('dd', dateLabel(i.due_date))] : null,
      i.status === 'tratada' ? [h('dt', 'Resolvida'), h('dd', `${dateLabel(i.resolved_on)} (${days(i.occurred_on, i.resolved_on)} dias)`), h('dt', 'Valor gasto'), h('dd', i.cost != null ? eur(i.cost) : '—'), h('dt', 'O que foi feito'), h('dd', i.resolution)] : null,
      i.status === 'anulada' ? [h('dt', 'Motivo'), h('dd', i.resolution)] : null),
    i.details && i.details !== i.title ? h('p', { class: 'mtext' }, i.details) : null,
    photoStrip(i.photos), msg, actions,
    h('details', { class: 'mhist' }, h('summary', `Histórico (${i.hist.length})`), h('ul', i.hist.map((x) => h('li', h('span', { class: 'muted small' }, `${dateLabel(x.at.slice(0, 10))} ${x.at.slice(11, 16)} · ${x.by}`), h('div', x.text)))))));
}

// ---------- vistoria (checklist no telemóvel/tablet) ----------
const TXT = {
  pt: { title: 'Vistoria ao alojamento', intro: 'Marque Bem ou Mal em cada ponto. Se algo estiver mal, descreva-o e tire foto.', data: 'Dados da visita', sup: 'Supervisor', date: 'Data', kind: 'Tipo', piso: 'Apartamento', hotel: 'Hotel', occ: 'N.º de ocupantes', name: 'Nome / morada', mgr: 'Encarregado', phone: 'Telefone',
    pend: 'Pendências por resolver', pendI: 'Problemas já registados neste alojamento. Confirme se já foram resolvidos.', res: 'Resolvida', notRes: 'Ainda não', keys: 'Chaves', keysI: 'Uma linha por andar ou quarto. Em hotéis, cada quarto visto.', place: 'Andar / quarto', exp: 'Deviam existir', found: 'Encontradas', complete: 'Completas', addRow: '+ Acrescentar linha',
    ok: 'Bem', bad: 'Mal', na: 'N/A', obs: 'Observações', obsBad: 'O que está mal e onde', photo: 'Foto', probs: 'Outros problemas encontrados', probT: 'Problema e onde está', probR: 'Reportado a / data', general: 'Estado geral', sign: 'Assinatura do supervisor', clear: 'Limpar', recv: 'Recebido por (empresa)', send: 'Enviar vistoria', sending: 'A enviar…', needSign: 'Assine para poder enviar.', yes: 'Sim', no: 'Não', from: (s, d) => `${s} · ${d}` },
  es: { title: 'Revisión de alojamiento', intro: 'Marque Bien o Mal en cada elemento. Si algo está mal, descríbalo y haga una foto.', data: 'Datos de la visita', sup: 'Supervisor', date: 'Fecha', kind: 'Tipo', piso: 'Piso', hotel: 'Hotel', occ: 'Nº ocupantes', name: 'Nombre / dirección', mgr: 'Encargado', phone: 'Teléfono',
    pend: 'Pendientes por resolver', pendI: 'Problemas ya registrados en este alojamiento. Confirme si ya se han resuelto.', res: 'Resuelto', notRes: 'Todavía no', keys: 'Llaves', keysI: 'Una fila por piso o habitación. En hoteles, cada habitación revisada.', place: 'Piso / habitación', exp: 'Llaves que debe haber', found: 'Encontradas', complete: 'Completas', addRow: '+ Añadir fila',
    ok: 'Bien', bad: 'Mal', na: 'N/A', obs: 'Observaciones', obsBad: 'Qué está mal y dónde', photo: 'Foto', probs: 'Otros problemas encontrados', probT: 'Problema y dónde está', probR: 'Reportado a / fecha', general: 'Estado general', sign: 'Firma del supervisor', clear: 'Borrar', recv: 'Recibido por (empresa)', send: 'Enviar revisión', sending: 'Enviando…', needSign: 'Firme para poder enviar.', yes: 'Sí', no: 'No', from: (s, d) => `${s} · ${d}` },
};
const SRC_L = { pt: SRC, es: { responsavel: 'Encargado', vistoria: 'Revisión', gestor: 'Registrado' } };
const MAX_PHOTOS = 12;

export function viewInspection(houseId) {
  const wrap = h('div', { class: 'vist' });
  if (!houseId) {
    const hp = housePicker((x) => { location.hash = `#/vistoria/${x.id}`; });
    wrap.append(h('div', { class: 'head' }, h('div', h('h1', 'Nova vistoria'), h('div', { class: 'sub' }, 'Escolha o alojamento a visitar')), h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/manutencao' }, C.icon('back'), 'Manutenção'))),
      h('div', { class: 'panel' }, hp.el));
    C.mount(() => hp.input.focus());
    return wrap;
  }
  wrap.append(h('p', { class: 'muted' }, 'A carregar…'));
  api('GET', `/api/manutencao/vistoria/inicio?house=${houseId}`).then((s) => { if (wrap.isConnected) wrap.replaceChildren(form(s)); }).catch((e) => wrap.replaceChildren(alert('bad', e.message)));
  return wrap;
}

function form(s) {
  const st = { lang: C.mem.vLang ?? 'es', kind: 'piso', items: {}, pending: {}, keys: [{ place: '', expected: '', found: '', obs: '' }], problems: [{ text: '', reported: '' }], general: null, photos: {}, signed: false };
  const sup = h('input', { type: 'text', maxlength: 120, value: C.user().name });
  const vdate = h('input', { type: 'date', value: today(), max: today() });
  const occ = h('input', { type: 'number', min: 0, max: 500, inputmode: 'numeric', value: s.occupants });
  const mgr = h('input', { type: 'text', maxlength: 120, value: s.manager?.name ?? '' });
  const phone = h('input', { type: 'tel', maxlength: 40, value: s.manager?.phone ?? '' });
  const recv = h('input', { type: 'text', maxlength: 120 });
  const photoCount = () => Object.values(st.photos).reduce((n, l) => n + l.length, 0);
  const photosOf = (ref) => (st.photos[ref] ??= []);
  const root = h('div');
  // assinatura: desenhada com o dedo (ou rato); sem assinatura não se envia
  const pad2 = h('canvas', { class: 'msign', width: 600, height: 200, 'aria-label': 'Assinatura' });
  const sendBtn = h('button', { class: 'btn pri mbig', type: 'button' });
  const signHelp = h('div', { class: 'help' });
  const syncSend = () => { const t = TXT[st.lang]; sendBtn.disabled = !st.signed; sendBtn.textContent = t.send; signHelp.textContent = st.signed ? '' : t.needSign; };
  (() => {
    const g = pad2.getContext('2d'); let drawing = false, pts = 0;
    const pos = (e) => { const r = pad2.getBoundingClientRect(); return [(e.clientX - r.left) * (pad2.width / r.width), (e.clientY - r.top) * (pad2.height / r.height)]; };
    pad2.addEventListener('pointerdown', (e) => { drawing = true; pad2.setPointerCapture(e.pointerId); const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); e.preventDefault(); });
    pad2.addEventListener('pointermove', (e) => { if (!drawing) return; const [x, y] = pos(e); g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#16202a'; g.lineTo(x, y); g.stroke(); pts++; if (pts > 12 && !st.signed) { st.signed = true; syncSend(); } e.preventDefault(); });
    const end = () => { drawing = false; };
    pad2.addEventListener('pointerup', end); pad2.addEventListener('pointercancel', end);
    pad2.clearSign = () => { g.clearRect(0, 0, pad2.width, pad2.height); pts = 0; st.signed = false; syncSend(); };
  })();
  const msg = h('div', { 'aria-live': 'polite' });

  const draw = () => {
    const t = TXT[st.lang], L = st.lang === 'pt' ? 0 : 1;
    const tg = (val, opts, onpick) => h('div', { class: 'mtg', role: 'group' }, opts.map(([v, l, cls]) => h('button', { type: 'button', class: cls ?? '', 'aria-pressed': String(val === v), onclick: () => onpick(v) }, l)));
    const pendBlock = s.open.length ? h('section', { class: 'panel vsec' }, h('h2', `${t.pend} (${s.open.length})`), h('p', { class: 'muted small' }, t.pendI),
      s.open.map((i) => {
        const p = (st.pending[i.id] ??= { resolved: null, obs: '' });
        const obs = h('input', { type: 'text', maxlength: 500, placeholder: t.obs, value: p.obs, oninput: (e) => { p.obs = e.target.value; } });
        return h('div', { class: `vpend${p.resolved === false ? ' bad' : p.resolved ? ' ok' : ''}` },
          h('div', { class: 'vpt' }, h('b', i.title), i.priority === 'urgente' ? C.chip('bad', 'Urgente') : null),
          h('div', { class: 'muted small' }, t.from(SRC_L[st.lang][i.source], dateLabel(i.occurred_on))), i.details && i.details !== i.title ? h('div', { class: 'small' }, i.details) : null,
          photoStrip(i.photos),
          tg(p.resolved, [[true, t.res, 'yes'], [false, t.notRes, 'no']], (v) => { p.resolved = v; draw(); }), obs,
          photoPicker(photosOf(`pend:${i.id}`), { label: t.photo, canAdd: () => photoCount() < MAX_PHOTOS }));
      })) : null;
    const keyRows = st.keys.map((k, n) => {
      const inp = (f, attrs) => h('input', { ...attrs, value: k[f], oninput: (e) => { k[f] = e.target.value; ck.textContent = done(); } });
      const done = () => (k.expected === '' || k.found === '' ? '—' : Number(k.found) >= Number(k.expected) ? `✓ ${t.yes}` : `✕ ${t.no}`);
      const ck = h('span', { class: 'vck' }, done());
      return h('div', { class: 'vkey' }, inp('place', { type: 'text', maxlength: 60, placeholder: t.place, 'aria-label': t.place }),
        h('label', { class: 'vnum' }, h('span', t.exp), inp('expected', { type: 'number', min: 0, max: 99, inputmode: 'numeric' })),
        h('label', { class: 'vnum' }, h('span', t.found), inp('found', { type: 'number', min: 0, max: 99, inputmode: 'numeric' })),
        h('div', { class: 'vnum' }, h('span', t.complete), ck),
        inp('obs', { type: 'text', maxlength: 200, placeholder: t.obs, class: 'vobs' }),
        st.keys.length > 1 ? h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': 'Retirar linha', onclick: () => { st.keys.splice(n, 1); draw(); } }, '✕') : null);
    });
    const sections = CHECK_SECTIONS.map((sec) => h('section', { class: 'panel vsec' }, h('h2', L ? sec.es : sec.pt),
      sec.items.map(([key, pt, es, optional]) => {
        const v = (st.items[key] ??= { st: null, obs: '' });
        const obs = h('textarea', { rows: 2, maxlength: 500, placeholder: v.st === 'mal' ? t.obsBad : t.obs, oninput: (e) => { v.obs = e.target.value; } }); obs.value = v.obs;
        return h('div', { class: `vitem${v.st === 'mal' ? ' bad' : v.st ? ' ok' : ''}` },
          h('div', { class: 'vlbl' }, L ? es : pt),
          tg(v.st, [['ok', t.ok, 'yes'], ['mal', t.bad, 'no'], ...(optional ? [['na', t.na, '']] : [])], (x) => { v.st = x; autoGeneral(); draw(); }),
          v.st === 'mal' || v.obs ? h('div', { class: 'vmore' }, obs, photoPicker(photosOf(`item:${key}`), { label: t.photo, canAdd: () => photoCount() < MAX_PHOTOS })) : null);
      })));
    const probs = h('section', { class: 'panel vsec' }, h('h2', t.probs), st.problems.map((p, n) => h('div', { class: 'vprob' },
      h('input', { type: 'text', maxlength: 200, placeholder: t.probT, value: p.text, oninput: (e) => { p.text = e.target.value; autoGeneral(); } }),
      h('input', { type: 'text', maxlength: 120, placeholder: t.probR, value: p.reported, oninput: (e) => { p.reported = e.target.value; } }),
      photoPicker(photosOf(`prob:${n}`), { label: t.photo, canAdd: () => photoCount() < MAX_PHOTOS }))),
      h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { st.problems.push({ text: '', reported: '' }); draw(); } }, t.addRow));
    const gen = h('section', { class: 'panel vsec' }, h('h2', t.general),
      h('div', { class: 'vgen' }, Object.entries(GENERAL).map(([k, l]) => h('button', { type: 'button', class: `g-${k}`, 'aria-pressed': String(st.general === k), onclick: () => { st.general = k; draw(); } }, l[L]))),
      h('h2', { class: 'vsign' }, t.sign), pad2, h('div', { class: 'mbtns' }, h('button', { type: 'button', class: 'btn sm', onclick: () => pad2.clearSign() }, t.clear)),
      h('label', { class: 'f' }, t.recv, recv), msg, signHelp, sendBtn);
    root.replaceChildren(
      h('div', { class: 'head' }, h('div', h('h1', t.title), h('div', { class: 'sub' }, h('b', s.house.name), s.house.address ? h('span', s.house.address) : null)),
        h('div', { class: 'acts' }, C.seg([['pt', 'Português'], ['es', 'Español']], st.lang, (v) => { st.lang = v; C.mem.vLang = v; C.remember(); draw(); }), h('a', { class: 'btn ghost', href: '#/manutencao' }, '✕'))),
      h('p', { class: 'muted' }, t.intro),
      h('section', { class: 'panel vsec' }, h('h2', t.data), h('div', { class: 'vgrid' },
        h('label', { class: 'f' }, t.sup, sup), h('label', { class: 'f' }, t.date, vdate),
        h('div', { class: 'f' }, h('span', t.kind), tg(st.kind, [['piso', t.piso], ['hotel', t.hotel]], (v) => { st.kind = v; draw(); })), h('label', { class: 'f' }, t.occ, occ),
        h('label', { class: 'f' }, t.mgr, mgr), h('label', { class: 'f' }, t.phone, phone))),
      pendBlock,
      h('section', { class: 'panel vsec' }, h('h2', t.keys), h('p', { class: 'muted small' }, t.keysI), keyRows, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { st.keys.push({ place: '', expected: '', found: '', obs: '' }); draw(); } }, t.addRow)),
      sections, probs, gen);
    syncSend();
  };
  const autoGeneral = () => {
    const bad = Object.values(st.items).some((v) => v.st === 'mal') || st.problems.some((p) => p.text.trim());
    if (!bad && st.general !== 'ok' && Object.keys(st.items).length === CHECK_ITEMS.length && Object.values(st.items).every((v) => v.st)) st.general = 'ok';
    if (bad && st.general === 'ok') st.general = null;
  };
  sendBtn.addEventListener('click', async () => {
    const t = TXT[st.lang];
    if (!st.signed) return;
    const photos = Object.entries(st.photos).flatMap(([ref, l]) => l.map((data) => ({ ref, data })));
    const body = { house_id: s.house.id, visit_date: vdate.value, lang: st.lang, kind: st.kind, occupants: occ.value, supervisor: sup.value, manager_name: mgr.value, manager_phone: phone.value,
      keys: st.keys.filter((k) => k.place.trim() || k.expected !== '' || k.found !== ''), items: st.items,
      pending: Object.entries(st.pending).map(([id, p]) => ({ id: Number(id), resolved: p.resolved, obs: p.obs })),
      problems: st.problems.filter((p) => p.text.trim()), general: st.general, signature: pad2.toDataURL('image/png'), received_by: recv.value, photos };
    sendBtn.disabled = true; sendBtn.textContent = t.sending; msg.replaceChildren();
    try {
      const r = await api('POST', '/api/manutencao/vistorias', body);
      await C.reload(); cache = null;
      root.replaceChildren(h('div', { class: 'panel vdone' }, h('div', { class: 'vcheck' }, '✓'), h('h1', st.lang === 'pt' ? 'Vistoria enviada' : 'Revisión enviada'),
        h('p', st.lang === 'pt' ? `${r.created} pendência(s) nova(s)${s.open.length ? ` · ${r.resolved} de ${s.open.length} anterior(es) resolvida(s)` : ''}`
          : `${r.created} pendiente(s) nuevo(s)${s.open.length ? ` · ${r.resolved} de ${s.open.length} anterior(es) resuelto(s)` : ''}`),
        h('div', { class: 'mbtns' }, h('button', { class: 'btn pri', type: 'button', onclick: () => inspectionPdf(r.id) }, C.icon('download'), st.lang === 'pt' ? 'Exportar PDF' : 'Exportar PDF'),
          h('a', { class: 'btn', href: '#/manutencao' }, st.lang === 'pt' ? 'Ver pendências' : 'Ver pendientes'), h('a', { class: 'btn ghost', href: '#/vistoria' }, st.lang === 'pt' ? 'Nova vistoria' : 'Nueva revisión'))));
      window.scrollTo(0, 0);
    } catch (e) { msg.replaceChildren(alert('bad', e.message)); syncSend(); msg.scrollIntoView({ block: 'center' }); }
  });
  draw();
  return root;
}

// ---------- relatório PDF (janela com o mesmo aspeto da folha da Fonsat; imprimir → «Guardar como PDF») ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export async function inspectionPdf(id) {
  const w = window.open('', '_blank');
  if (!w) { window.alert('O navegador bloqueou a janela do relatório. Permita janelas deste site e tente de novo.'); return; }
  w.document.write('<p style="font:14px system-ui;padding:20px">A preparar o relatório…</p>');
  let v;
  try { v = await api('GET', `/api/manutencao/vistorias/${id}`); } catch (e) { w.document.body.textContent = e.message; return; }
  const L = v.lang === 'pt' ? 0 : 1, t = TXT[v.lang];
  const R = L ? { title: 'REVISIÓN DE ALOJAMIENTO', el: 'Elemento', pend: 'PENDIENTES ANTERIORES', st: 'Estado', ph: 'FOTOS', item: 'Elemento', recv: 'Recibido por (empresa)', gen: 'ESTADO GENERAL', conf: 'Documento interno y confidencial', made: 'Generado por la app de alojamientos', none: 'Ninguno', yesno: ['Sí', 'No'], kind: { piso: 'Piso', hotel: 'Hotel' } }
    : { title: 'VISTORIA AO ALOJAMENTO', el: 'Ponto', pend: 'PENDÊNCIAS ANTERIORES', st: 'Estado', ph: 'FOTOS', item: 'Ponto', recv: 'Recebido por (empresa)', gen: 'ESTADO GERAL', conf: 'Documento interno e confidencial', made: 'Gerado pela app de alojamentos', none: 'Nenhum', yesno: ['Sim', 'Não'], kind: { piso: 'Apartamento', hotel: 'Hotel' } };
  const box = (on) => (on ? '<b class="y">✔</b>' : '☐');
  const itemLabel = (ref) => {
    const [k, x] = ref.split(':');
    if (k === 'item') { const it = CHECK_ITEMS.find((i) => i.key === x); return it ? it[v.lang] : x; }
    if (k === 'prob') return v.problems[Number(x)]?.text ?? '';
    if (k === 'pend') return v.pending.find((p) => p.id === Number(x))?.title ?? '';
    return ref;
  };
  const sec = (s) => `<h2>${esc((L ? s.es : s.pt).toUpperCase())}</h2><table><thead><tr><th>${R.el}</th><th class="c">${t.ok}</th><th class="c">${t.bad}</th><th>${t.obs}</th></tr></thead><tbody>
${s.items.map(([key, pt, es]) => { const x = v.items[key] ?? {}; return `<tr class="${x.st === 'mal' ? 'bad' : ''}"><td>${esc(L ? es : pt)}</td><td class="c">${x.st === 'na' ? 'N/A' : box(x.st === 'ok')}</td><td class="c">${x.st === 'na' ? '' : box(x.st === 'mal')}</td><td>${esc(x.obs)}</td></tr>`; }).join('')}</tbody></table>`;
  const html = `<!doctype html><html lang="${v.lang}"><head><meta charset="utf-8"><title>${esc(`${R.title} · ${v.house.name} · ${dateLabel(v.visit_date)}`)}</title>
<style>
@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:11px/1.35 Arial,Helvetica,sans-serif;color:#1d2a33;margin:0}
.bar{position:sticky;top:0;background:#f3f5f7;padding:8px 12px;display:flex;gap:10px;align-items:center;border-bottom:1px solid #dde3e8}.bar button{font:inherit;font-size:13px;padding:6px 14px;border:0;border-radius:6px;background:#0f8577;color:#fff;cursor:pointer}
.pg{max-width:190mm;margin:0 auto;padding:6mm 0}.top{display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #1a9a8a;padding-bottom:6px;margin-bottom:10px}.top img{height:44px}
h1{color:#0f7c70;font-size:20px;margin:6px 0 2px}h2{color:#0f7c70;font-size:12.5px;margin:14px 0 4px}.note{color:#5d6b78;margin:0 0 6px}
table{width:100%;border-collapse:collapse;margin-bottom:4px}th,td{border:1px solid #cfdcdc;padding:5px 6px;text-align:left;vertical-align:top}th{background:#e3f1ef;font-weight:700}td.c,th.c{text-align:center;width:44px}
td.k{background:#e9f3f2;font-weight:700;width:120px}tr.bad td{background:#fdf1f1}.ok{color:#1f7a3f;font-weight:700}b.y{color:#0f7c70;font-size:13px}.ko{color:#b52f2f;font-weight:700}
.gen{display:flex;gap:18px;font-weight:700;margin:4px 0 8px}.sig{height:70px}.sig img{max-height:70px;max-width:100%}
.ph{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.ph figure{margin:0;break-inside:avoid;border:1px solid #cfdcdc;padding:3px}.ph img{width:100%;height:120px;object-fit:cover;display:block}.ph figcaption{font-size:9.5px;color:#5d6b78;margin-top:2px}
.foot{display:flex;justify-content:space-between;color:#7b8893;font-size:9.5px;border-top:2px solid #1a9a8a;margin-top:14px;padding-top:4px}
@media print{.bar{display:none}.pg{padding:0}}
</style></head><body><div class="bar"><button type="button">Imprimir / Guardar PDF</button><span>Escolha «Guardar como PDF» como impressora.</span></div><div class="pg">
<div class="top"><img src="/logo.jpg" alt="Fonsat"><span>${esc(C.delLabel(v.house.delegation))}</span></div>
<h1>${R.title}</h1>
<h2>${esc(t.data.toUpperCase())}</h2>
<table><tr><td class="k">${t.sup}</td><td>${esc(v.supervisor)}</td><td class="k">${t.date}</td><td>${dateLabel(v.visit_date)}</td></tr>
<tr><td class="k">${t.kind}</td><td>${box(v.kind === 'piso')} ${R.kind.piso} &nbsp; ${box(v.kind === 'hotel')} ${R.kind.hotel}</td><td class="k">${t.occ}</td><td>${v.occupants ?? ''}</td></tr>
<tr><td class="k">${t.name}</td><td colspan="3">${esc([v.house.name, v.house.address].filter(Boolean).join(' · '))}</td></tr>
<tr><td class="k">${t.mgr}</td><td>${esc(v.manager_name)}</td><td class="k">${t.phone}</td><td>${esc(v.manager_phone)}</td></tr></table>
${v.pending.length ? `<h2>${R.pend}</h2><table><thead><tr><th>${t.probT}</th><th>${t.date}</th><th>${R.st}</th><th>${t.obs}</th></tr></thead><tbody>
${v.pending.map((p) => `<tr><td>${esc(p.title)}</td><td>${dateLabel(p.occurred_on)}</td><td class="${p.resolved ? 'ok' : 'ko'}">${p.resolved ? t.res : t.notRes}</td><td>${esc(p.obs)}</td></tr>`).join('')}</tbody></table>` : ''}
<h2>${esc(t.keys.toUpperCase())}</h2>
<table><thead><tr><th>${t.place}</th><th class="c">${t.exp}</th><th class="c">${t.found}</th><th class="c">${t.complete}</th><th>${t.obs}</th></tr></thead><tbody>
${v.keys.length ? v.keys.map((k) => `<tr class="${k.complete ? '' : 'bad'}"><td>${esc(k.place)}</td><td class="c">${k.expected}</td><td class="c">${k.found}</td><td class="c">${k.complete ? R.yesno[0] : R.yesno[1]}</td><td>${esc(k.obs)}</td></tr>`).join('') : `<tr><td colspan="5">${R.none}</td></tr>`}</tbody></table>
${CHECK_SECTIONS.map(sec).join('')}
<h2>${esc(t.probs.toUpperCase())}</h2>
<table><thead><tr><th>${t.probT}</th><th>${t.probR}</th></tr></thead><tbody>${v.problems.length ? v.problems.map((p) => `<tr><td>${esc(p.text)}</td><td>${esc(p.reported)}</td></tr>`).join('') : `<tr><td colspan="2">${R.none}</td></tr>`}</tbody></table>
${v.photos.length ? `<h2>${R.ph}</h2><div class="ph">${v.photos.map((p) => `<figure><img src="/api/manutencao/foto/${p.id}" alt=""><figcaption>${esc(itemLabel(p.item_key ?? ''))}</figcaption></figure>`).join('')}</div>` : ''}
<h2>${R.gen}</h2><div class="gen">${Object.entries(GENERAL).map(([k, l]) => `<span>${box(v.general === k)} ${esc(l[L])}</span>`).join('')}</div>
<table><thead><tr><th>${t.sign}</th><th>${R.recv}</th></tr></thead><tbody><tr><td class="sig"><img src="${v.signature}" alt=""><div>${esc(v.supervisor)}</div></td><td class="sig">${esc(v.received_by)}</td></tr></tbody></table>
<div class="foot"><span>Fonsat · ${R.conf}</span><span>${R.made} · ${dateLabel(v.created_at.slice(0, 10))}</span></div>
</div></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  // a CSP bloqueia scripts escritos na janela: o botão e a impressão ligam-se a partir daqui, depois de as imagens carregarem
  const doPrint = () => { w.focus(); w.print(); };
  w.document.querySelector('.bar button').addEventListener('click', doPrint);
  const imgs = [...w.document.images];
  await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r); i.addEventListener('error', r); }))));
  setTimeout(doPrint, 300);
}
