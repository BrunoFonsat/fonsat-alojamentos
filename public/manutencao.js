// Manutenção dos alojamentos: pendências (cartões + lista), vistorias com checklist assinado (telemóvel/tablet) e relatório em PDF.
// As pendências chegam do responsável (link da lista semanal), da vistoria (cada «Mal») ou registadas à mão.
import { h, eur, num, dateLabel, alert, table, td, api } from '/ui.js';
import { CHECK_SECTIONS, CHECK_ITEMS, GENERAL, DUE_DAYS, TXT, SRC_L } from '/checklist.js';
import { inspectionHtml } from '/relatorio.js';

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
    while (d.length * 0.75 > 250 * 1024 && q > 0.35) { q -= 0.1; d = c.toDataURL('image/jpeg', q); }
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
    // separadores sublinhados; por baixo uma só fila (estado, pesquisa e «Filtros» com período, delegação e origem)
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['pend', `Pendências${open.length ? ` (${open.length})` : ''}`], ['vist', 'Vistorias']].map(([k, l]) =>
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(mem.mtTab === k), onclick: () => { mem.mtTab = k; remember(); draw(); } }, l)));
    body.replaceChildren(kpis, tabs, mem.mtTab === 'vist' ? inspList(insp) : issueList(vis, from));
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
    const n = (x) => (x ? ` (${x})` : '');
    const bar = h('div', { class: 'toolbar mtbar' },
      C.seg([['abertas', `Por resolver${n(counts.abertas)}`], ['tratadas', `Tratadas${n(counts.tratadas)}`], ['anuladas', `Anuladas${n(counts.anuladas)}`], ['todas', 'Todas']], mem.mtSt, (v) => { mem.mtSt = v; remember(); draw(); }),
      h('div', { class: 'grow' }, C.icon('search'), search), filters(true));
    if (!rows.length) return h('div', bar, h('div', { class: 'panel muted' }, mem.mtSt === 'abertas' ? 'Nenhuma pendência por resolver. ✓' : 'Nada neste período.'));
    // uma linha por pendência, colunas de largura fixa; o texto longo corta-se com «…» (completo ao passar o rato e na ficha)
    const cell = (v, title) => h('td', { title: title ?? null }, h('div', { class: 'mtcell' }, v));
    const head = ['Data', 'Alojamento', 'Problema', 'Origem', 'Prioridade', 'Prazo', 'Estado'];
    return h('div', bar, h('div', { class: 'tw' }, h('table', { class: 'mttbl' },
      h('colgroup', ['mc-date', 'mc-house', 'mc-prob', 'mc-src', 'mc-prio', 'mc-due', 'mc-st'].map((c) => h('col', { class: c }))),
      h('thead', h('tr', head.map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', rows.map((i) => {
        const late = overdue(i), extra = i.details && i.details !== i.title ? i.details.replace(/\s+/g, ' ') : '';
        const age = days(i.occurred_on, today());
        const stSub = i.status === 'tratada' ? `${days(i.occurred_on, i.resolved_on)} d${i.cost != null ? ` · ${eur(i.cost)}` : ''}` : isOpen(i) ? (age ? `há ${age} d` : 'hoje') : '';
        return h('tr', { class: `link${late ? ' mlate' : ''}`, tabindex: 0, onclick: () => issueDialog(i.id, draw), onkeydown: (e) => { if (e.key === 'Enter') issueDialog(i.id, draw); } },
          cell(dateLabel(i.occurred_on)),
          cell(h('b', houseName(i.house_id)), houseName(i.house_id)),
          cell([i.photos.length ? h('span', { class: 'mtph', title: `${i.photos.length} foto(s)` }, C.icon('camera'), i.photos.length) : null, h('span', { class: 'mttitle' }, i.title), extra ? h('span', { class: 'muted' }, ` — ${extra}`) : null], [i.title, extra].filter(Boolean).join(' — ')),
          cell(SRC[i.source]),
          cell(C.chip(PRIO[i.priority][1], PRIO[i.priority][0])),
          cell(!isOpen(i) ? h('span', { class: 'muted' }, '—') : [h('span', { class: late ? 'bad' : '' }, dateLabel(i.due_date)), late ? h('span', { class: 'bad small' }, ` +${days(i.due_date, today())} d`) : null], late ? `Atrasada ${days(i.due_date, today())} dias` : null),
          cell([C.chip(ST[i.status][1], ST[i.status][0]), stSub ? h('span', { class: 'muted small' }, ` ${stSub}`) : null], stSub || null));
      })))));
  };
  const inspList = (list) => {
    const bar = h('div', { class: 'toolbar mtbar' }, h('span', { class: 'muted grow' }, `${list.length} vistoria(s) · ${PERIODS.find(([k]) => k === mem.mtPer)[1].toLowerCase()}`), filters(false));
    if (!list.length) return h('div', bar, h('div', { class: 'panel muted' }, 'Nenhuma vistoria neste período.'));
    return h('div', bar, table(['Data', 'Alojamento', 'Supervisor', 'Estado geral', { t: 'Pendências criadas', n: true }, ''], list.map((s) => h('tr',
      td(dateLabel(s.visit_date)), td(h('b', houseName(s.house_id))), td(s.supervisor),
      td(C.chip(s.general === 'ok' ? 's-ok' : s.general === 'urgente' ? 'bad' : 'warn', GENERAL[s.general][0])), td(String(s.created), true),
      td(h('button', { class: 'btn sm', type: 'button', onclick: () => inspectionPdf(s.id) }, C.icon('download'), 'PDF'))))));
  };
  /** Botão «Filtros» (período, delegação e, nas pendências, origem); mostra quantos estão fora do habitual e fica aberto enquanto se escolhe. */
  let filtOpen = false;
  const filters = (withSrc) => {
    const active = (mem.mtPer !== 'a') + !!mem.mtDel + (withSrc && !!mem.mtSrc);
    const sel = (label, opts, val, set) => h('label', { class: 'f' }, label, h('select', { onchange: (e) => { set(e.target.value); remember(); draw(); } }, opts.map(([k, l]) => h('option', { value: k, selected: val === k }, l))));
    const d = h('details', { class: 'menu mtfilt', open: filtOpen },
      h('summary', { class: `btn${active ? ' on' : ''}`, 'aria-haspopup': 'dialog' }, C.icon('list'), 'Filtros', active ? h('span', { class: 'mtcount' }, String(active)) : null, h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
      h('div', { class: 'menu-pop mtpop' },
        sel('Período', PERIODS, mem.mtPer, (v) => { mem.mtPer = v; }),
        C.seesAll() ? sel('Delegação', [['', 'Todas as delegações'], ...C.D().delegations], mem.mtDel, (v) => { mem.mtDel = v; }) : null,
        withSrc ? sel('Origem', [['', 'Todas as origens'], ...Object.entries(SRC)], mem.mtSrc, (v) => { mem.mtSrc = v; }) : null,
        active ? h('button', { type: 'button', class: 'mtclear', onclick: () => { mem.mtPer = 'a'; mem.mtDel = ''; mem.mtSrc = ''; remember(); draw(); } }, 'Limpar filtros') : null));
    d.addEventListener('toggle', () => { filtOpen = d.open; });
    return d;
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
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const input = h('input', { type: 'search', placeholder, 'aria-label': 'Alojamento', autocomplete: 'off' });
  const ul = h('ul', { class: 'mhouses' });
  // filtro por delegação (só para quem tem alojamentos de mais de uma); a escolha fica memorizada
  const dels = C.D().delegations.filter(([k]) => all.some((x) => x.delegation === k));
  if (!dels.some(([k]) => k === C.mem.mtPickDel)) C.mem.mtPickDel = '';
  const segBox = h('div', { class: 'mhdel' });
  const drawSeg = () => segBox.replaceChildren(C.seg([['', 'Todas'], ...dels], C.mem.mtPickDel, (v) => { C.mem.mtPickDel = v; C.remember(); drawSeg(); draw(); input.focus(); }, 'full'));
  const draw = () => {
    const q = norm(input.value), d = C.mem.mtPickDel;
    const L = all.filter((x) => (!d || x.delegation === d) && (!q || norm(`${x.name} ${x.region} ${x.address} ${x.code}`).includes(q))).slice(0, 60);
    ul.replaceChildren(...(L.length ? L.map((x) => h('li', h('button', { type: 'button', onclick: () => onpick(x) }, h('b', x.name), h('span', { class: 'muted small' }, [x.region, C.delLabel(x.delegation)].filter(Boolean).join(' · ')))))
      : [h('li', { class: 'muted' }, q ? 'Nenhum alojamento com esse nome.' : 'Nenhum alojamento nesta delegação.')]));
  };
  input.addEventListener('input', draw);
  if (dels.length > 1) drawSeg();
  draw();
  return { el: h('div', { class: 'mhpick' }, dels.length > 1 ? segBox : null, input, ul), input };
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
const MAX_PHOTOS = 10;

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
  document.body.classList.add('vfocus'); // no telemóvel esconde o menu da app: a vistoria tem a sua própria barra
  Promise.all([api('GET', `/api/manutencao/vistoria/inicio?house=${houseId}`), drafts.get(draftKey(houseId))]).then(([s, d]) => {
    if (!wrap.isConnected) return;
    if (d && Date.now() - d.at > DRAFT_DAYS * 864e5) { drafts.del(draftKey(houseId)); d = null; }
    if (!d) { wrap.replaceChildren(form(s)); return; }
    wrap.replaceChildren(draftChoice(s, d, (keep) => { if (!keep) drafts.del(draftKey(houseId)); wrap.replaceChildren(form(s, keep ? d : null)); window.scrollTo(0, 0); }));
  }).catch((e) => wrap.replaceChildren(alert('bad', e.message)));
  return wrap;
}

// textos do assistente passo a passo (os do checklist estão em checklist.js)
const WZ = {
  pt: { of: (n, t) => `Passo ${n} de ${t}`, prev: 'Anterior', next: 'Seguinte', allOk: 'Tudo bem nesta secção', count: (a, t) => `${a} de ${t}`,
    review: 'Rever e assinar', missing: (n) => `falta${n === 1 ? '' : 'm'} ${n}`, probs: (n) => `${n} problema${n === 1 ? '' : 's'}`, go: 'Ir', allDone: 'Todos os pontos estão respondidos.',
    sum: 'Resumo', signBtn: 'Assinar', signAgain: 'Assinar de novo', signTitle: 'Assine com o dedo dentro do quadro', signRotate: 'Dica: rode o telemóvel para ter mais espaço.',
    cancel: 'Cancelar', confirm: 'Confirmar assinatura', draft: (d) => `Há uma vistoria por acabar neste alojamento, guardada ${d}.`, cont: 'Continuar onde parei', restart: 'Começar de novo',
    savedNote: 'O que preencher fica guardado neste aparelho até enviar, mesmo que feche a página.', needAll: 'Responda a todos os pontos antes de enviar.', exit: 'Sair', signed: 'Assinado', none: 'Sem nada a registar',
    occReg: (n) => `No sistema: ${n} pessoa${n === 1 ? '' : 's'} registada${n === 1 ? '' : 's'} hoje.`, occDiff: (r, c) => `Contou ${c}, mas no sistema ${r === 1 ? 'está 1 pessoa registada' : `estão ${r} pessoas registadas`}. Confirme a contagem; se estiver certa, é preciso corrigir as entradas/saídas no sistema.`,
    occRow: 'Ocupantes', occSum: (r, c) => `registados ${r} · contados ${c}` },
  es: { of: (n, t) => `Paso ${n} de ${t}`, prev: 'Anterior', next: 'Siguiente', allOk: 'Todo bien en esta sección', count: (a, t) => `${a} de ${t}`,
    review: 'Revisar y firmar', missing: (n) => `falta${n === 1 ? '' : 'n'} ${n}`, probs: (n) => `${n} problema${n === 1 ? '' : 's'}`, go: 'Ir', allDone: 'Todos los puntos están respondidos.',
    sum: 'Resumen', signBtn: 'Firmar', signAgain: 'Firmar de nuevo', signTitle: 'Firme con el dedo dentro del recuadro', signRotate: 'Consejo: gire el móvil para tener más espacio.',
    cancel: 'Cancelar', confirm: 'Confirmar firma', draft: (d) => `Hay una revisión sin terminar en este alojamiento, guardada ${d}.`, cont: 'Seguir donde lo dejé', restart: 'Empezar de nuevo',
    savedNote: 'Lo que rellene queda guardado en este dispositivo hasta enviarlo, aunque cierre la página.', needAll: 'Responda a todos los puntos antes de enviar.', exit: 'Salir', signed: 'Firmado', none: 'Nada que registrar',
    occReg: (n) => `En el sistema: ${n} persona${n === 1 ? '' : 's'} registrada${n === 1 ? '' : 's'} hoy.`, occDiff: (r, c) => `Ha contado ${c}, pero en el sistema hay ${r} persona${r === 1 ? '' : 's'} registrada${r === 1 ? '' : 's'}. Confirme el recuento; si es correcto, hay que corregir las entradas/salidas en el sistema.`,
    occRow: 'Ocupantes', occSum: (r, c) => `registrados ${r} · contados ${c}` },
};

// rascunho da vistoria guardado no aparelho (IndexedDB: cabe com as fotos; apaga-se ao enviar ou ao fim de 7 dias)
const DRAFT_DAYS = 7;
const drafts = (() => {
  let p;
  const open = () => (p ??= new Promise((ok, ko) => { const r = indexedDB.open('aloj-vistoria', 1); r.onupgradeneeded = () => r.result.createObjectStore('drafts'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }));
  const tx = async (mode, f) => { const db = await open(); return new Promise((ok, ko) => { const t = db.transaction('drafts', mode); const r = f(t.objectStore('drafts')); t.oncomplete = () => ok(r?.result); t.onerror = () => ko(t.error); }); };
  const safe = (f) => async (...a) => { try { return await f(...a); } catch { return null; } };
  return { get: safe((k) => tx('readonly', (s) => s.get(k))), put: safe((k, v) => tx('readwrite', (s) => s.put(v, k))), del: safe((k) => tx('readwrite', (s) => s.delete(k))) };
})();
const draftKey = (houseId) => `${C.user().id ?? C.user().email}:${houseId}`;

/** Assinatura em ecrã cheio: devolve (por onok) um PNG recortado à volta do traço. */
function signPad(L, onok) {
  const w = L ? WZ.es : WZ.pt;
  const cv = h('canvas', { class: 'vsigncv', 'aria-label': w.signTitle });
  const ok = h('button', { type: 'button', class: 'btn pri', disabled: true }, w.confirm);
  const ov = h('div', { class: 'vsignov', role: 'dialog', 'aria-modal': 'true', 'aria-label': w.signTitle },
    h('div', { class: 'vsignhd' }, h('b', w.signTitle), h('span', { class: 'vsignrot' }, w.signRotate)),
    h('div', { class: 'vsignbox' }, cv),
    h('div', { class: 'vsignft' }, h('button', { type: 'button', class: 'btn', onclick: () => clear() }, L ? 'Borrar' : 'Limpar'), h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => close() }, w.cancel), ok));
  const g = cv.getContext('2d'); let k = 1, drawing = false, pts = 0, box = null;
  const clear = () => { g.clearRect(0, 0, cv.width, cv.height); pts = 0; box = null; ok.disabled = true; };
  const fit = () => { const r = cv.getBoundingClientRect(); k = Math.min(2, window.devicePixelRatio || 1); cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k); clear(); };
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
  const grow = ([x, y]) => { box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]; };
  cv.addEventListener('pointerdown', (e) => { drawing = true; cv.setPointerCapture(e.pointerId); const p = pos(e); g.beginPath(); g.moveTo(...p); grow(p); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pos(e); g.lineWidth = 3 * k; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#16202a'; g.lineTo(...p); g.stroke(); grow(p); if (++pts > 12) ok.disabled = false; e.preventDefault(); });
  const end = () => { drawing = false; };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  const key = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { window.removeEventListener('resize', fit); document.removeEventListener('keydown', key); ov.remove(); document.body.classList.remove('noscroll');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  ok.addEventListener('click', () => {
    const m = 12 * k, [x0, y0] = [Math.max(0, box[0] - m), Math.max(0, box[1] - m)], [x1, y1] = [Math.min(cv.width, box[2] + m), Math.min(cv.height, box[3] + m)];
    const s = Math.min(1, 900 / (x1 - x0), 300 / (y1 - y0)), out = document.createElement('canvas');
    out.width = Math.max(1, Math.round((x1 - x0) * s)); out.height = Math.max(1, Math.round((y1 - y0) * s));
    out.getContext('2d').drawImage(cv, x0, y0, x1 - x0, y1 - y0, 0, 0, out.width, out.height);
    const url = out.toDataURL('image/png'); close(); onok(url);
  });
  document.body.append(ov); document.body.classList.add('noscroll');
  window.addEventListener('resize', fit); document.addEventListener('keydown', key);
  // no telemóvel tenta ecrã cheio e deitado (Android); onde não der, fica a janela toda
  if (matchMedia('(pointer:coarse)').matches) ov.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => {}).finally(() => requestAnimationFrame(fit));
  requestAnimationFrame(fit);
}

function form(s, draft = null) {
  const st = { lang: C.mem.vLang ?? 'es', kind: 'piso', items: {}, pending: {}, keys: [{ place: '', expected: '', found: '', obs: '' }], problems: [{ text: '', reported: '' }], general: null, photos: {}, sign: null, step: 0, seen: [] };
  const sup = h('input', { type: 'text', maxlength: 120, value: C.user().name });
  const vdate = h('input', { type: 'date', value: today(), max: today() });
  const occ = h('input', { type: 'number', min: 0, max: 500, inputmode: 'numeric', value: s.occupants });
  const mgr = h('input', { type: 'text', maxlength: 120, value: s.manager?.name ?? '' });
  const phone = h('input', { type: 'tel', maxlength: 40, value: s.manager?.phone ?? '' });
  const recv = h('input', { type: 'text', maxlength: 120 });
  const fields = { sup, vdate, occ, mgr, phone, recv };
  /** Contagem da vistoria diferente das pessoas registadas hoje: só um aviso na vistoria (não cria pendência). */
  const occDiff = () => occ.value.trim() !== '' && Number(occ.value) !== s.occupants;
  const occWarn = h('div', { class: 'voccw', 'aria-live': 'polite' });
  const drawOcc = () => { const w = WZ[st.lang]; occ.classList.toggle('bad', occDiff());
    occWarn.className = `voccw${occDiff() ? ' bad' : ''}`; occWarn.textContent = occDiff() ? `⚠ ${w.occDiff(s.occupants, Number(occ.value))}` : w.occReg(s.occupants); };
  occ.addEventListener('input', drawOcc);
  if (draft) { // retoma o rascunho (só o que ainda faz sentido: pendências que continuam abertas)
    const open = new Set(s.open.map((i) => String(i.id)));
    Object.assign(st, draft.st);
    st.pending = Object.fromEntries(Object.entries(st.pending ?? {}).filter(([id]) => open.has(id)));
    st.photos = Object.fromEntries(Object.entries(st.photos ?? {}).filter(([ref]) => !ref.startsWith('pend:') || open.has(ref.slice(5))));
    for (const [k, el] of Object.entries(fields)) if (draft.f?.[k] != null) el.value = draft.f[k];
  }
  const photoCount = () => Object.values(st.photos).reduce((n, l) => n + l.length, 0);
  const photosOf = (ref) => (st.photos[ref] ??= []);
  const dkey = draftKey(s.house.id);
  let saveT = null, sent = false;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { if (!sent) drafts.put(dkey, { at: Date.now(), st, f: Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value])) }); }, 400); };
  const pick = (opts = {}) => ({ label: TXT[st.lang].photo, canAdd: () => photoCount() < MAX_PHOTOS, onchange: save, ...opts });
  const root = h('div', { class: 'vwiz' });
  root.addEventListener('input', save); root.addEventListener('change', save);
  const sendBtn = h('button', { class: 'btn pri', type: 'button' });
  const msg = h('div', { 'aria-live': 'polite' });
  let focusObs = null;

  const ans = (keys) => keys.filter((k) => st.items[k]?.st).length;
  const keysBad = () => st.keys.some((k) => k.expected !== '' && k.found !== '' && Number(k.found) < Number(k.expected));
  /** Passos do assistente e o estado de cada um (para a barra de progresso e o resumo final). */
  const steps = () => {
    const t = TXT[st.lang], L = st.lang === 'pt' ? 0 : 1, w = WZ[st.lang];
    return [
      { id: 'data', name: t.data, state: () => 'done' },
      ...(s.open.length ? [{ id: 'pend', name: t.pend, total: s.open.length, done: () => s.open.filter((i) => typeof st.pending[i.id]?.resolved === 'boolean').length,
        bad: () => s.open.filter((i) => st.pending[i.id]?.resolved === false).length }] : []),
      { id: 'keys', name: t.keys, bad: () => (keysBad() ? 1 : 0) },
      ...CHECK_SECTIONS.map((sec) => { const keys = sec.items.map(([k]) => k);
        return { id: sec.key, sec, name: L ? sec.es : sec.pt, total: keys.length, done: () => ans(keys), bad: () => keys.filter((k) => st.items[k]?.st === 'mal').length }; }),
      { id: 'probs', name: t.probs, bad: () => st.problems.filter((p) => p.text.trim()).length },
      { id: 'end', name: w.review },
    ].map((x) => ({ ...x, state() {
      if (x.id === 'end') return st.sign ? 'done' : 'todo';
      if (x.bad?.()) return 'bad';
      if (x.total) { const d = x.done(); return d === x.total ? 'done' : d ? 'part' : 'todo'; }
      return st.seen.includes(x.id) ? 'done' : 'todo';
    } }));
  };
  const go = (n) => { st.step = n; if (!st.seen.includes(steps()[n].id)) st.seen.push(steps()[n].id); draw(); window.scrollTo(0, 0); };

  const draw = () => {
    const t = TXT[st.lang], w = WZ[st.lang], L = st.lang === 'pt' ? 0 : 1;
    const S = steps(); st.step = Math.min(st.step, S.length - 1); const cur = S[st.step];
    if (!st.seen.includes(cur.id)) st.seen.push(cur.id);
    drawOcc();
    const tg = (val, opts, onpick) => h('div', { class: 'mtg', role: 'group' }, opts.map(([v, l, cls]) => h('button', { type: 'button', class: cls ?? '', 'aria-pressed': String(val === v), onclick: () => onpick(v) }, l)));
    const secHead = (title, extra) => h('div', { class: 'vsech' }, h('h2', title), extra ?? null);
    const counter = (x) => (x.total ? h('span', { class: `vcount ${x.state()}` }, w.count(x.done(), x.total)) : null);
    let body;
    if (cur.id === 'data') {
      body = h('section', { class: 'panel vsec' }, secHead(t.data), h('p', { class: 'muted small' }, t.intro),
        h('div', { class: 'vgrid' },
          h('label', { class: 'f' }, t.sup, sup), h('label', { class: 'f' }, t.date, vdate),
          h('div', { class: 'f vkind' }, h('span', t.kind), tg(st.kind, [['piso', t.piso], ['hotel', t.hotel]], (v) => { st.kind = v; draw(); })), h('label', { class: 'f' }, t.occ, occ, occWarn),
          h('label', { class: 'f' }, t.mgr, mgr), h('label', { class: 'f' }, t.phone, phone)),
        h('p', { class: 'vnote' }, C.icon('check'), w.savedNote));
    } else if (cur.id === 'pend') {
      body = h('section', { class: 'panel vsec' }, secHead(`${t.pend}`, counter(cur)), h('p', { class: 'muted small' }, t.pendI),
        s.open.map((i) => {
          const p = (st.pending[i.id] ??= { resolved: null, obs: '' });
          const obs = h('input', { type: 'text', maxlength: 500, placeholder: t.obs, value: p.obs, oninput: (e) => { p.obs = e.target.value; } });
          return h('div', { class: `vpend${p.resolved === false ? ' bad' : p.resolved ? ' ok' : ''}` },
            h('div', { class: 'vpt' }, h('b', i.title), i.priority === 'urgente' ? C.chip('bad', 'Urgente') : null),
            h('div', { class: 'muted small' }, t.from(SRC_L[st.lang][i.source], dateLabel(i.occurred_on))), i.details && i.details !== i.title ? h('div', { class: 'small' }, i.details) : null,
            photoStrip(i.photos),
            tg(p.resolved, [[true, `✓ ${t.res}`, 'yes'], [false, t.notRes, 'no']], (v) => { p.resolved = v; autoGeneral(); draw(); }), obs,
            photoPicker(photosOf(`pend:${i.id}`), pick()));
        }));
    } else if (cur.id === 'keys') {
      const keyRows = st.keys.map((k, n) => {
        const inp = (f, attrs) => h('input', { ...attrs, value: k[f], oninput: (e) => { k[f] = e.target.value; ck.textContent = done(); ck.className = `vck ${cls()}`; autoGeneral(); } });
        const done = () => (k.expected === '' || k.found === '' ? '—' : Number(k.found) >= Number(k.expected) ? `✓ ${t.yes}` : `✕ ${t.no}`);
        const cls = () => (k.expected === '' || k.found === '' ? '' : Number(k.found) >= Number(k.expected) ? 'ok' : 'bad');
        const ck = h('span', { class: `vck ${cls()}` }, done());
        return h('div', { class: 'vkey' }, inp('place', { type: 'text', maxlength: 60, placeholder: t.place, 'aria-label': t.place }),
          h('label', { class: 'vnum' }, h('span', t.exp), inp('expected', { type: 'number', min: 0, max: 99, inputmode: 'numeric' })),
          h('label', { class: 'vnum' }, h('span', t.found), inp('found', { type: 'number', min: 0, max: 99, inputmode: 'numeric' })),
          h('div', { class: 'vnum' }, h('span', t.complete), ck),
          inp('obs', { type: 'text', maxlength: 200, placeholder: t.obs, class: 'vobs' }),
          st.keys.length > 1 ? h('button', { type: 'button', class: 'btn ghost sm vdel', 'aria-label': 'Retirar linha', onclick: () => { st.keys.splice(n, 1); autoGeneral(); draw(); } }, '✕') : null);
      });
      body = h('section', { class: 'panel vsec' }, secHead(t.keys), h('p', { class: 'muted small' }, t.keysI), keyRows,
        h('button', { type: 'button', class: 'btn sm vadd', onclick: () => { st.keys.push({ place: '', expected: '', found: '', obs: '' }); draw(); } }, t.addRow));
    } else if (cur.sec) {
      const left = cur.sec.items.filter(([k]) => !st.items[k]?.st);
      body = h('section', { class: 'panel vsec' }, secHead(cur.name, counter(cur)),
        left.length ? h('button', { type: 'button', class: 'btn vallok', onclick: () => { for (const [k] of left) (st.items[k] ??= { st: null, obs: '' }).st = 'ok'; autoGeneral(); draw(); } }, C.icon('check'), w.allOk) : null,
        cur.sec.items.map(([key, pt, es, optional]) => {
          const v = (st.items[key] ??= { st: null, obs: '' });
          const obs = h('textarea', { rows: 2, maxlength: 500, placeholder: v.st === 'mal' ? t.obsBad : t.obs, oninput: (e) => { v.obs = e.target.value; } }); obs.value = v.obs;
          if (focusObs === key) { focusObs = null; requestAnimationFrame(() => obs.focus()); }
          return h('div', { class: `vitem${v.st === 'mal' ? ' bad' : v.st ? ' ok' : ''}` },
            h('div', { class: 'vlbl' }, L ? es : pt),
            tg(v.st, [['ok', t.ok, 'yes'], ['mal', t.bad, 'no'], ...(optional ? [['na', t.na, '']] : [])], (x) => { if (x === 'mal' && v.st !== 'mal') focusObs = key; v.st = x; autoGeneral(); draw(); }),
            v.st === 'mal' || v.obs ? h('div', { class: 'vmore' }, obs, photoPicker(photosOf(`item:${key}`), pick())) : null);
        }));
    } else if (cur.id === 'probs') {
      body = h('section', { class: 'panel vsec' }, secHead(t.probs), h('p', { class: 'muted small' }, L ? 'Opcional: algo que no esté en la lista.' : 'Opcional: algo que não esteja na lista.'),
        st.problems.map((p, n) => h('div', { class: 'vprob' },
          h('input', { type: 'text', maxlength: 200, placeholder: t.probT, value: p.text, oninput: (e) => { p.text = e.target.value; autoGeneral(); } }),
          h('input', { type: 'text', maxlength: 120, placeholder: t.probR, value: p.reported, oninput: (e) => { p.reported = e.target.value; } }),
          photoPicker(photosOf(`prob:${n}`), pick()))),
        h('button', { type: 'button', class: 'btn sm vadd', onclick: () => { st.problems.push({ text: '', reported: '' }); draw(); } }, t.addRow));
    } else { // fim: resumo, estado geral, assinatura
      drawGen();
      const rows = S.slice(0, -1).filter((x) => x.id !== 'data').map((x) => {
        const n = S.indexOf(x), miss = x.total ? x.total - x.done() : 0, bad = x.bad?.() ?? 0;
        const txt = miss ? w.missing(miss) : bad ? w.probs(bad) : x.total || x.id === 'keys' || x.id === 'probs' ? (bad ? '' : x.total ? '✓' : st.seen.includes(x.id) ? '✓' : '—') : '';
        return h('li', { class: miss ? 'miss' : bad ? 'bad' : 'ok' }, h('span', { class: 'vsn' }, x.name), h('span', { class: 'vss' }, txt),
          h('button', { type: 'button', class: 'btn sm ghost', onclick: () => go(n) }, miss ? w.go : '✎'));
      });
      body = h('div', { class: 'vend' },
        h('section', { class: 'panel vsec' }, secHead(w.sum), h('ul', { class: 'vsum' }, occDiff() ? h('li', { class: 'miss' }, h('span', { class: 'vsn' }, w.occRow), h('span', { class: 'vss' }, w.occSum(s.occupants, Number(occ.value))),
          h('button', { type: 'button', class: 'btn sm ghost', onclick: () => go(0) }, '✎')) : null, rows), allAnswered() ? h('p', { class: 'vnote' }, C.icon('check'), w.allDone) : null),
        h('section', { class: 'panel vsec' }, secHead(t.general), genHelp, genBox),
        h('section', { class: 'panel vsec' }, secHead(t.sign),
          st.sign ? h('div', { class: 'vsigned' }, h('img', { src: st.sign, alt: w.signed }), h('div', { class: 'muted small' }, `${w.signed} · ${sup.value}`)) : null,
          h('button', { type: 'button', class: `btn ${st.sign ? '' : 'pri'} vsignbtn`, onclick: () => signPad(L, (url) => { st.sign = url; save(); draw(); }) }, st.sign ? w.signAgain : `✍ ${w.signBtn}`),
          h('label', { class: 'f' }, t.recv, recv)),
        msg);
    }
    const top = h('div', { class: 'vtop' },
      h('div', { class: 'vtop1' },
        h('a', { class: 'btn ghost vexit', href: '#/manutencao', 'aria-label': w.exit, title: w.exit }, C.icon('back')),
        h('div', { class: 'vtt' }, h('b', s.house.name), h('span', `${w.of(st.step + 1, S.length)} · ${cur.name}`)),
        C.seg([['pt', 'PT'], ['es', 'ES']], st.lang, (v) => { st.lang = v; C.mem.vLang = v; C.remember(); draw(); })),
      h('div', { class: 'vbar', role: 'list' }, S.map((x, n) => h('button', { type: 'button', role: 'listitem', class: `vseg ${x.state()}${n === st.step ? ' cur' : ''}`, title: x.name, 'aria-label': `${n + 1}. ${x.name}`, onclick: () => go(n) }))));
    const last = st.step === S.length - 1;
    const foot = h('div', { class: 'vfoot' },
      h('button', { type: 'button', class: 'btn vprev', disabled: st.step === 0, onclick: () => go(st.step - 1) }, `← ${w.prev}`),
      last ? sendBtn : h('button', { type: 'button', class: 'btn pri vnext', onclick: () => go(st.step + 1) }, st.step === S.length - 2 ? `${w.review} →` : `${w.next} →`));
    root.replaceChildren(top, h('div', { class: 'vbody' }, body), foot);
    syncSend(); save();
  };
  const syncSend = () => { const t = TXT[st.lang], w = WZ[st.lang]; const okAll = allAnswered();
    sendBtn.disabled = !st.sign || !okAll; sendBtn.textContent = t.send; sendBtn.title = !okAll ? w.needAll : !st.sign ? t.needSign : ''; };
  /** Há algum problema? «Mal», chaves em falta, pendência «ainda não» ou problema escrito (a mesma regra do servidor). */
  const hasProblem = () => Object.values(st.items).some((v) => v.st === 'mal') || st.problems.some((p) => p.text.trim())
    || keysBad() || Object.values(st.pending).some((p) => p.resolved === false);
  const allAnswered = () => CHECK_ITEMS.every((i) => st.items[i.key]?.st) && s.open.every((i) => typeof st.pending[i.id]?.resolved === 'boolean');
  /** Estado geral automático: sem problemas e tudo respondido → «Tudo bem»; com problemas → «a reparar» (ou «urgente», se o supervisor o escolher). */
  const autoGeneral = () => {
    if (hasProblem()) { if (st.general !== 'urgente') st.general = 'reparar'; }
    else st.general = allAnswered() ? 'ok' : null;
    drawGen();
  };
  const genBox = h('div', { class: 'vgen' }), genHelp = h('div', { class: 'help' });
  function drawGen() {
    const L = st.lang === 'pt' ? 0 : 1, bad = hasProblem();
    genBox.replaceChildren(...Object.entries(GENERAL).map(([k, l]) => h('button', { type: 'button', class: `g-${k}`, 'aria-pressed': String(st.general === k),
      disabled: bad ? k === 'ok' : true, onclick: () => { st.general = k; drawGen(); save(); } }, l[L])));
    genHelp.textContent = bad ? (L ? 'Hay problemas marcados: elija si es urgente de seguridad.' : 'Há problemas marcados: indique se é urgente de segurança.')
      : st.general === 'ok' ? (L ? 'Todo marcado como bien.' : 'Tudo marcado como bem.') : (L ? 'Se marca solo al responder todos los puntos.' : 'Marca-se sozinho quando responder a todos os pontos.');
  }
  sendBtn.addEventListener('click', async () => {
    const t = TXT[st.lang];
    if (!st.sign || !allAnswered()) return;
    const photos = Object.entries(st.photos).flatMap(([ref, l]) => l.map((data) => ({ ref, data })));
    const body = { house_id: s.house.id, visit_date: vdate.value, lang: st.lang, kind: st.kind, occupants: occ.value, supervisor: sup.value, manager_name: mgr.value, manager_phone: phone.value,
      keys: st.keys.filter((k) => k.place.trim() || k.expected !== '' || k.found !== ''), items: st.items,
      pending: Object.entries(st.pending).map(([id, p]) => ({ id: Number(id), resolved: p.resolved, obs: p.obs })),
      problems: st.problems.filter((p) => p.text.trim()), general: st.general, signature: st.sign, received_by: recv.value, photos };
    sendBtn.disabled = true; sendBtn.textContent = t.sending; msg.replaceChildren();
    try {
      const r = await api('POST', '/api/manutencao/vistorias', body);
      sent = true; clearTimeout(saveT); await drafts.del(dkey);
      await C.reload(); cache = null;
      root.replaceChildren(h('div', { class: 'panel vdone' }, h('div', { class: 'vcheck' }, '✓'), h('h1', st.lang === 'pt' ? 'Vistoria enviada' : 'Revisión enviada'),
        h('p', st.lang === 'pt' ? `${r.created} pendência(s) nova(s)${s.open.length ? ` · ${r.resolved} de ${s.open.length} anterior(es) resolvida(s)` : ''}`
          : `${r.created} pendiente(s) nuevo(s)${s.open.length ? ` · ${r.resolved} de ${s.open.length} anterior(es) resuelto(s)` : ''}`),
        h('div', { class: 'mbtns' }, h('button', { class: 'btn pri', type: 'button', onclick: () => inspectionPdf(r.id) }, C.icon('download'), 'Exportar PDF'),
          h('a', { class: 'btn', href: '#/manutencao' }, st.lang === 'pt' ? 'Ver pendências' : 'Ver pendientes'), h('a', { class: 'btn ghost', href: '#/vistoria' }, st.lang === 'pt' ? 'Nova vistoria' : 'Nueva revisión'))));
      window.scrollTo(0, 0);
    } catch (e) { msg.replaceChildren(alert('bad', e.message)); syncSend(); msg.scrollIntoView({ block: 'center' }); }
  });
  draw();
  return root;
}

/** Ecrã «continuar o rascunho?» antes do formulário. */
function draftChoice(s, d, onpick) {
  const L = (d.st?.lang ?? C.mem.vLang) === 'es' ? 1 : 0, w = L ? WZ.es : WZ.pt, at = new Date(d.at);
  const when = `${dateLabel(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`)} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return h('div', { class: 'panel vdraft' }, h('h1', s.house.name), h('p', w.draft(when)),
    h('div', { class: 'mbtns' }, h('button', { type: 'button', class: 'btn pri mbig', onclick: () => onpick(true) }, w.cont),
      h('button', { type: 'button', class: 'btn mbig', onclick: () => onpick(false) }, w.restart)));
}

// ---------- relatório PDF (janela com o mesmo aspeto da folha da Fonsat; imprimir → «Guardar como PDF») ----------
export async function inspectionPdf(id) {
  const w = window.open('', '_blank');
  if (!w) { window.alert('O navegador bloqueou a janela do relatório. Permita janelas deste site e tente de novo.'); return; }
  w.document.write('<p style="font:14px system-ui;padding:20px">A preparar o relatório…</p>');
  let v;
  try { v = await api('GET', `/api/manutencao/vistorias/${id}`); } catch (e) { w.document.body.textContent = e.message; return; }
  const html = inspectionHtml(v, C.delLabel);
  w.document.open(); w.document.write(html); w.document.close();
  // a CSP bloqueia scripts escritos na janela: o botão e a impressão ligam-se a partir daqui, depois de as imagens carregarem
  const doPrint = () => { w.focus(); w.print(); };
  w.document.querySelector('.bar button').addEventListener('click', doPrint);
  const imgs = [...w.document.images];
  await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r); i.addEventListener('error', r); }))));
  setTimeout(doPrint, 300);
}
