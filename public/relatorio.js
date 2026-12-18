// Relatório da vistoria em HTML (mesmo aspeto da folha «Revisión de alojamiento» da Fonsat); a página abre-o numa janela e imprime → «Guardar como PDF».
// Função pura (sem DOM): usada pela página e pelos testes (test/manutencao.test.js). Todo o texto vindo da BD passa por esc().
import { CHECK_SECTIONS, CHECK_ITEMS, GENERAL, TXT } from './checklist.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dateLabel = (s) => (s ? String(s).split('-').reverse().join('/') : '—');

/** v = resposta de GET /api/manutencao/vistorias/:id; delLabel = nome da delegação a partir da chave. */
export function inspectionHtml(v, delLabel = (k) => k) {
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
<div class="top"><img src="/logo.jpg" alt="Fonsat"><span>${esc(delLabel(v.house.delegation))}</span></div>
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
  return html;
}
