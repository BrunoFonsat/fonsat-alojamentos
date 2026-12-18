// Manutenção dos alojamentos: pendências (do responsável no link semanal, da vistoria ou registadas à mão) e vistorias (checklist assinado).
// Nada se apaga: cada pendência guarda o seu histórico (hist) e tudo vai também para o histórico de edições (audit).
import { CHECK_ITEMS, DUE_DAYS, GENERAL } from '../../public/checklist.js';

const PHOTO_MAX = 350 * 1024;      // por foto, já reduzida no telemóvel (~1280 px, JPEG)
const SIGN_MAX = 200 * 1024;       // assinatura (PNG)
const ISSUE_PHOTOS = 6;            // por pendência
const INSP_PHOTOS = 10;            // por vistoria
const OPEN = ['aberta', 'em_curso'];
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '—');

export function createMaint({ db, audit, HttpError, canDel }) {
  const bad = (msg) => new HttpError(422, msg);
  const text = (v, label, max, req = true) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); if (req && !s) throw bad(`${label}: obrigatório.`); if (s.length > max) throw bad(`${label}: máximo ${max} caracteres.`); return s; };
  const longText = (v, label, max, req = false) => { const s = String(v ?? '').trim(); if (req && !s) throw bad(`${label}: obrigatório.`); if (s.length > max) throw bad(`${label}: máximo ${max} caracteres.`); return s; };
  const date = (v, label, { future = false } = {}) => { if (!isDate(v)) throw bad(`${label}: data inválida.`); if (!future && v > todayIso()) throw bad(`${label}: não pode ser no futuro.`); return v; };
  const prio = (v) => { if (!['urgente', 'normal', 'baixa'].includes(v)) throw bad('Prioridade inválida.'); return v; };
  const euros = (v) => {
    if (v === '' || v == null) return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw bad('Valor gasto: valor inválido.');
    return Math.round(n * 100) / 100;
  };
  /** Foto: só JPEG em data URL, já reduzida no navegador. */
  const photoBuf = (d) => {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(d ?? ''));
    if (!m) throw bad('Foto inválida (só JPEG).');
    const buf = Buffer.from(m[1], 'base64');
    if (buf.length > PHOTO_MAX) throw bad('Foto demasiado grande.');
    if (buf[0] !== 0xff || buf[1] !== 0xd8) throw bad('Foto inválida (só JPEG).');
    return buf;
  };
  const histAdd = (hist, by, txt) => JSON.stringify([...JSON.parse(hist || '[]'), { at: new Date().toISOString(), by, text: txt }]);
  async function house(t, u, id) {
    const h = await t.get('SELECT id, name, delegation, address, region, responsible_id, capacity FROM houses WHERE id=?', [Number(id)]);
    if (!h || !canDel(u, h.delegation)) throw new HttpError(404, 'Alojamento inexistente.');
    return h;
  }
  async function addPhotos(t, list, { issue_id = null, inspection_id = null, item_key = null }) {
    for (const b of list) await t.run('INSERT INTO maint_photos(issue_id,inspection_id,item_key,size,data,at) VALUES(?,?,?,?,?,?)', [issue_id, inspection_id, item_key, b.length, b, new Date().toISOString()]);
  }
  async function newIssue(t, { house_id, occurred_on, title, details = '', priority = 'normal', due_date = null, source, checkin_id = null, inspection_id = null, item_key = null, by }) {
    const now = new Date().toISOString();
    return (await t.run(`INSERT INTO maint_issues(house_id,occurred_on,title,details,priority,due_date,source,checkin_id,inspection_id,item_key,created_at,created_by,hist)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, [house_id, occurred_on, title, details, priority, due_date ?? addDays(occurred_on, DUE_DAYS[priority]), source, checkin_id, inspection_id, item_key, now, by,
      JSON.stringify([{ at: now, by, text: 'Registada' }])])).lastInsertRowid;
  }

  // ---------- leitura ----------
  /** Pendências e vistorias dos alojamentos que o utilizador vê (fotos só como ids; a imagem vem de /api/manutencao/foto/:id). */
  async function list(u) {
    const houses = (await db.all('SELECT id, name, delegation, region, active FROM houses ORDER BY name')).filter((h) => canDel(u, h.delegation));
    const ids = houses.map((h) => h.id); const inIds = ids.length ? `(${ids.join(',')})` : '(NULL)';
    const issues = (await db.all(`SELECT * FROM maint_issues WHERE house_id IN ${inIds} ORDER BY occurred_on DESC, id DESC`)).map((r) => ({ ...r, hist: JSON.parse(r.hist || '[]') }));
    const photos = await db.all(`SELECT p.id, p.issue_id, p.inspection_id, p.item_key FROM maint_photos p LEFT JOIN maint_issues i ON i.id=p.issue_id LEFT JOIN inspections s ON s.id=p.inspection_id
      WHERE COALESCE(i.house_id, s.house_id) IN ${inIds} ORDER BY p.id`);
    const byIssue = new Map();
    for (const p of photos) if (p.issue_id) (byIssue.get(p.issue_id) ?? byIssue.set(p.issue_id, []).get(p.issue_id)).push(p.id);
    for (const i of issues) i.photos = byIssue.get(i.id) ?? [];
    const inspections = await db.all(`SELECT s.id, s.house_id, s.visit_date, s.lang, s.supervisor, s.general, s.created_at,
      (SELECT COUNT(*) FROM maint_issues i WHERE i.inspection_id=s.id) AS created FROM inspections s WHERE s.house_id IN ${inIds} ORDER BY s.visit_date DESC, s.id DESC`);
    return { houses, issues, inspections };
  }
  async function photo(u, id) {
    const p = await db.get(`SELECT p.data, COALESCE(i.house_id, s.house_id) AS house_id FROM maint_photos p LEFT JOIN maint_issues i ON i.id=p.issue_id LEFT JOIN inspections s ON s.id=p.inspection_id WHERE p.id=?`, [Number(id)]);
    const h = p && await db.get('SELECT delegation FROM houses WHERE id=?', [p.house_id]);
    if (!p || !h || !canDel(u, h.delegation)) throw new HttpError(404, 'Foto inexistente.');
    return Buffer.from(p.data);
  }

  // ---------- pendências ----------
  async function create(u, body) {
    return db.tx(async (t) => {
      const h = await house(t, u, body.house_id);
      const priority = prio(body.priority ?? 'normal');
      const occurred_on = date(body.occurred_on, 'Data da ocorrência');
      const due = body.due_date ? date(body.due_date, 'Prazo', { future: true }) : null;
      const photos = (Array.isArray(body.photos) ? body.photos : []).map(photoBuf);
      if (photos.length > ISSUE_PHOTOS) throw bad(`Máximo ${ISSUE_PHOTOS} fotos por pendência.`);
      const title = text(body.title, 'Problema', 120);
      const id = await newIssue(t, { house_id: h.id, occurred_on, title, details: longText(body.details, 'Descrição', 1000), priority, due_date: due, source: 'gestor', by: u.name });
      await addPhotos(t, photos, { issue_id: id });
      await audit(t, u, { entity: 'maint', id, house_id: h.id, delegation: h.delegation, action: 'create', summary: `Pendência em «${h.name}»: ${title} (${priority})` });
      return { id };
    });
  }
  /** Mudar o estado ou os dados: em curso, tratar (data, valor, o que se fez), reabrir, anular (motivo), editar, acrescentar fotos. */
  async function update(u, id, body) {
    return db.tx(async (t) => {
      const i = await t.get('SELECT * FROM maint_issues WHERE id=?', [Number(id)]);
      if (!i) throw new HttpError(404, 'Pendência inexistente.');
      const h = await house(t, u, i.house_id);
      const a = body.action; let summary, set = {};
      if (a === 'em_curso') {
        if (i.status !== 'aberta') throw bad('Só uma pendência aberta passa a «em curso».');
        set = { status: 'em_curso' }; summary = 'Em curso';
      } else if (a === 'tratar') {
        if (!OPEN.includes(i.status)) throw bad('Esta pendência já não está aberta.');
        const resolved_on = date(body.resolved_on, 'Data de resolução');
        if (resolved_on < i.occurred_on) throw bad('Data de resolução: não pode ser antes da ocorrência.');
        const cost = euros(body.cost);
        const resolution = longText(body.resolution, 'O que foi feito', 1000, true);
        set = { status: 'tratada', resolved_on, cost, resolution };
        summary = `Tratada a ${dmy(resolved_on)}${cost != null ? ` · ${String(cost).replace('.', ',')} €` : ''}: ${resolution}`;
      } else if (a === 'reabrir') {
        if (!['tratada', 'anulada'].includes(i.status)) throw bad('Esta pendência já está aberta.');
        const why = longText(body.reason, 'Motivo', 500, true);
        set = { status: 'aberta', resolved_on: null, resolution: null, cost: null }; summary = `Reaberta: ${why}${i.cost != null ? ` (valor anterior ${String(i.cost).replace('.', ',')} €)` : ''}`;
      } else if (a === 'anular') {
        if (!OPEN.includes(i.status)) throw bad('Só se anula uma pendência aberta.');
        const why = longText(body.reason, 'Motivo', 500, true);
        set = { status: 'anulada', resolution: why }; summary = `Anulada: ${why}`;
      } else if (a === 'editar') {
        const next = { title: text(body.title, 'Problema', 120), details: longText(body.details, 'Descrição', 1000), priority: prio(body.priority),
          due_date: body.due_date ? date(body.due_date, 'Prazo', { future: true }) : null, occurred_on: date(body.occurred_on, 'Data da ocorrência') };
        if (i.status === 'tratada' && body.cost !== undefined) next.cost = euros(body.cost);
        const ch = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(i[k] ?? ''));
        if (!ch.length) return { ok: true };
        const L = { title: 'problema', details: 'descrição', priority: 'prioridade', due_date: 'prazo', occurred_on: 'data', cost: 'valor gasto' };
        set = next; summary = `Corrigida: ${ch.map((k) => (k === 'details' || k === 'title' ? L[k] : `${L[k]} ${k.endsWith('_on') || k === 'due_date' ? dmy(i[k]) : i[k] ?? '—'} → ${k.endsWith('_on') || k === 'due_date' ? dmy(next[k]) : next[k] ?? '—'}`)).join('; ')}`;
      } else if (a === 'fotos') {
        const photos = (Array.isArray(body.photos) ? body.photos : []).map(photoBuf);
        const have = (await t.get('SELECT COUNT(*) n FROM maint_photos WHERE issue_id=?', [i.id])).n;
        if (!photos.length) throw bad('Sem fotos.');
        if (have + photos.length > ISSUE_PHOTOS) throw bad(`Máximo ${ISSUE_PHOTOS} fotos por pendência.`);
        await addPhotos(t, photos, { issue_id: i.id }); summary = `${photos.length} foto(s) acrescentada(s)`;
      } else throw bad('Ação inválida.');
      const cols = Object.keys(set);
      await t.run(`UPDATE maint_issues SET ${[...cols.map((k) => `${k}=?`), 'hist=?'].join(',')} WHERE id=?`, [...cols.map((k) => set[k]), histAdd(i.hist, u.name, summary), i.id]);
      await audit(t, u, { entity: 'maint', id: i.id, house_id: h.id, delegation: h.delegation, action: 'update', summary: `Pendência «${i.title}» em «${h.name}»: ${summary}` });
      return { ok: true };
    });
  }
  /** Problema relatado pelo responsável no link da lista semanal. Reenviar a mesma lista atualiza a mesma pendência (se ainda aberta). */
  async function fromLink(t, c, h, p) {
    const txt = String(p?.text ?? '').trim().slice(0, 1000);
    // uma foto ilegível (formato estranho do telemóvel) não pode fazer perder a lista: fica de fora e anota-se
    const raw = (Array.isArray(p?.photos) ? p.photos : []).slice(0, 3);
    const photos = raw.map((d) => { try { return photoBuf(d); } catch { return null; } }).filter(Boolean);
    const lost = raw.length - photos.length;
    if (!txt && !photos.length) return null;
    const title = (txt.split(/\n/)[0] || 'Problema com foto (sem descrição)').slice(0, 120);
    const old = await t.get("SELECT * FROM maint_issues WHERE checkin_id=? AND source='responsavel'", [c.id]);
    if (old && OPEN.includes(old.status)) {
      await t.run('UPDATE maint_issues SET title=?, details=?, hist=? WHERE id=?', [title, txt, histAdd(old.hist, 'Responsável (link)', 'O responsável voltou a enviar a lista com o problema atualizado'), old.id]);
      if (photos.length) { await t.run('DELETE FROM maint_photos WHERE issue_id=? AND inspection_id IS NULL', [old.id]); await addPhotos(t, photos, { issue_id: old.id }); }
      return old.id;
    }
    const id = await newIssue(t, { house_id: h.id, occurred_on: todayIso(), title, details: txt, source: 'responsavel', checkin_id: c.id, by: 'Responsável (link)' });
    await addPhotos(t, photos, { issue_id: id });
    if (lost) { const i = await t.get('SELECT hist FROM maint_issues WHERE id=?', [id]); await t.run('UPDATE maint_issues SET hist=? WHERE id=?', [histAdd(i.hist, 'Responsável (link)', `${lost} foto(s) não se puderam ler e ficaram de fora`), id]); }
    await t.run('INSERT INTO audit(at,user_id,user_name,entity,entity_id,house_id,delegation,action,summary) VALUES(?,?,?,?,?,?,?,?,?)',
      [new Date().toISOString(), null, 'Responsável (link)', 'maint', id, h.id, h.delegation, 'create', `Pendência relatada pelo responsável de «${h.name}»: ${title}${photos.length ? ` (${photos.length} foto(s))` : ''}`]);
    return id;
  }

  // ---------- vistorias ----------
  /** Dados para começar o checklist: ocupantes hoje, responsável (nome e telefone) e pendências por resolver deste alojamento. */
  async function start(u, houseId) {
    const h = await house(db, u, houseId);
    const t0 = todayIso();
    const occ = (await db.get('SELECT COUNT(*) n FROM stays WHERE house_id=? AND start_date<=? AND (end_date IS NULL OR end_date>?)', [h.id, t0, t0])).n;
    const r = h.responsible_id ? await db.get('SELECT name, phone FROM workers WHERE id=?', [h.responsible_id]) : null;
    const rooms = await db.all('SELECT name FROM rooms WHERE house_id=? ORDER BY position, name', [h.id]);
    const open = await db.all(`SELECT id, occurred_on, title, details, priority, due_date, source, status FROM maint_issues WHERE house_id=? AND status IN ('aberta','em_curso') ORDER BY occurred_on, id`, [h.id]);
    const ph = open.length ? await db.all(`SELECT id, issue_id FROM maint_photos WHERE issue_id IN (${open.map((x) => x.id).join(',')}) ORDER BY id`) : [];
    for (const x of open) x.photos = ph.filter((p) => p.issue_id === x.id).map((p) => p.id);
    return { house: { id: h.id, name: h.name, address: h.address, delegation: h.delegation }, occupants: occ, manager: r ? { name: r.name, phone: r.phone } : null, rooms: rooms.map((x) => x.name), open };
  }
  async function saveInspection(u, b) {
    return db.tx(async (t) => {
      const h = await house(t, u, b.house_id);
      const visit = date(b.visit_date, 'Data da visita');
      const lang = b.lang === 'pt' ? 'pt' : b.lang === 'es' ? 'es' : null; if (!lang) throw bad('Idioma inválido.');
      const kind = ['piso', 'hotel'].includes(b.kind) ? b.kind : null; if (!kind) throw bad('Tipo: escolha apartamento ou hotel.');
      const occupants = b.occupants === '' || b.occupants == null ? null : Number(b.occupants);
      if (occupants != null && (!Number.isInteger(occupants) || occupants < 0 || occupants > 500)) throw bad('N.º de ocupantes inválido.');
      const supervisor = text(b.supervisor, 'Supervisor', 120);
      const keys = (Array.isArray(b.keys) ? b.keys : []).slice(0, 40).map((k, n) => {
        const place = text(k.place, `Chaves, linha ${n + 1}: piso/quarto`, 60);
        const exp = Number(k.expected), got = Number(k.found);
        if (![exp, got].every((x) => Number.isInteger(x) && x >= 0 && x <= 99)) throw bad(`Chaves, linha ${n + 1}: número de chaves inválido.`);
        return { place, expected: exp, found: got, complete: got >= exp, obs: text(k.obs, 'Observações', 200, false) };
      });
      const items = {};
      for (const it of CHECK_ITEMS) {
        const v = b.items?.[it.key] ?? {};
        if (!['ok', 'mal', 'na'].includes(v.st) || (v.st === 'na' && !it.optional)) throw bad(`Falta responder: «${it.pt}».`);
        const obs = longText(v.obs, `Observações de «${it.pt}»`, 500);
        if (v.st === 'mal' && obs.length < 3) throw bad(`Descreva o problema em «${it.pt}».`);
        items[it.key] = { st: v.st, obs };
      }
      const open = await t.all(`SELECT * FROM maint_issues WHERE house_id=? AND status IN ('aberta','em_curso')`, [h.id]);
      const pendIn = new Map((Array.isArray(b.pending) ? b.pending : []).map((p) => [Number(p.id), p]));
      const pending = open.map((i) => {
        const p = pendIn.get(i.id);
        if (!p || typeof p.resolved !== 'boolean') throw bad(`Diga se a pendência «${i.title}» foi resolvida.`);
        return { id: i.id, title: i.title, occurred_on: i.occurred_on, resolved: p.resolved, obs: longText(p.obs, 'Observações da pendência', 500) };
      });
      const problems = (Array.isArray(b.problems) ? b.problems : []).filter((p) => String(p?.text ?? '').trim()).slice(0, 20)
        .map((p) => ({ text: text(p.text, 'Problema', 200), reported: text(p.reported, 'Reportado a / data', 120, false) }));
      const general = Object.keys(GENERAL).includes(b.general) ? b.general : null; if (!general) throw bad('Escolha o estado geral.');
      const anyBad = Object.values(items).some((v) => v.st === 'mal') || keys.some((k) => !k.complete) || problems.length || pending.some((p) => !p.resolved);
      if (general === 'ok' && anyBad) throw bad('Estado geral «Tudo bem», mas há problemas marcados. Escolha «Há problemas a reparar» ou «Problema de segurança urgente».');
      if (general !== 'ok' && !anyBad) throw bad('Não há nenhum problema marcado: o estado geral é «Tudo bem».');
      const sig = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.signature ?? ''));
      if (!sig || Buffer.from(sig[1], 'base64').length < 200) throw bad('Falta a assinatura do supervisor.');
      if (Buffer.from(sig[1], 'base64').length > SIGN_MAX) throw bad('Assinatura demasiado grande.');
      const photos = (Array.isArray(b.photos) ? b.photos : []).map((p) => ({ ref: String(p.ref ?? ''), buf: photoBuf(p.data) }));
      if (photos.length > INSP_PHOTOS) throw bad(`Máximo ${INSP_PHOTOS} fotos por vistoria.`);
      const now = new Date().toISOString();
      const iid = (await t.run(`INSERT INTO inspections(house_id,visit_date,lang,kind,occupants,supervisor,manager_name,manager_phone,keys,items,pending,problems,general,signature,received_by,user_id,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [h.id, visit, lang, kind, occupants, supervisor, text(b.manager_name, 'Encarregado', 120, false), text(b.manager_phone, 'Telefone', 40, false),
        JSON.stringify(keys), JSON.stringify(items), JSON.stringify(pending), JSON.stringify(problems), general, b.signature, text(b.received_by, 'Recebido por', 120, false), u.id, now])).lastInsertRowid;
      // cada «Mal», cada linha de chaves incompleta e cada problema escrito passa a pendência; «segurança urgente» torna urgentes as de segurança
      const made = new Map();
      const mk = async (ref, title, details, priority, item_key) => made.set(ref, await newIssue(t, { house_id: h.id, occurred_on: visit, title, details, priority, source: 'vistoria', inspection_id: iid, item_key, by: u.name }));
      for (const it of CHECK_ITEMS) if (items[it.key].st === 'mal') await mk(`item:${it.key}`, it.pt, items[it.key].obs, general === 'urgente' && it.safety ? 'urgente' : 'normal', it.key);
      for (const [n, k] of keys.entries()) if (!k.complete) await mk(`key:${n}`, `Chaves em falta: ${k.place}`.slice(0, 120), `Deviam existir ${k.expected}, encontradas ${k.found}.${k.obs ? ` ${k.obs}` : ''}`, general === 'urgente' ? 'urgente' : 'normal', 'chaves');
      for (const [n, p] of problems.entries()) await mk(`prob:${n}`, p.text.slice(0, 120), p.reported ? `Reportado a / data: ${p.reported}` : '', 'normal', null);
      // pendências que já existiam: resolvidas fecham com a data da visita; as outras ficam abertas com a nota no histórico
      for (const p of pending) {
        const i = open.find((x) => x.id === p.id);
        const note = `Vistoria de ${dmy(visit)}: ${p.resolved ? 'confirmada resolvida' : 'continua por resolver'}${p.obs ? ` — ${p.obs}` : ''}`;
        if (p.resolved) await t.run("UPDATE maint_issues SET status='tratada', resolved_on=?, resolution=?, hist=? WHERE id=?", [visit < i.occurred_on ? i.occurred_on : visit, note, histAdd(i.hist, u.name, note), i.id]);
        else await t.run('UPDATE maint_issues SET hist=? WHERE id=?', [histAdd(i.hist, u.name, note), i.id]);
        made.set(`pend:${i.id}`, i.id);
      }
      for (const p of photos) {
        const issue_id = made.get(p.ref) ?? null;
        await addPhotos(t, [p.buf], { inspection_id: iid, issue_id, item_key: p.ref.slice(0, 40) });
      }
      const nNew = [...made.keys()].filter((k) => !k.startsWith('pend:')).length, nRes = pending.filter((p) => p.resolved).length;
      await audit(t, u, { entity: 'inspection', id: iid, house_id: h.id, delegation: h.delegation, action: 'create',
        summary: `Vistoria a «${h.name}» (${dmy(visit)}): ${GENERAL[general][0].toLowerCase()} · ${nNew} pendência(s) nova(s)${pending.length ? ` · ${nRes} de ${pending.length} anterior(es) resolvida(s)` : ''}` });
      return { id: iid, created: nNew, resolved: nRes };
    });
  }
  /** Vistoria completa (para ver e exportar PDF). */
  async function inspection(u, id) {
    const s = await db.get('SELECT * FROM inspections WHERE id=?', [Number(id)]);
    if (!s) throw new HttpError(404, 'Vistoria inexistente.');
    const h = await house(db, u, s.house_id);
    // fotos tiradas na vistoria + as que já existiam nas pendências cruzadas (ex.: a foto do funcionário), até ao momento da vistoria
    const pend = JSON.parse(s.pending).map((p) => Number(p.id)).filter(Number.isInteger);
    const before = pend.length ? (await db.all(`SELECT id, issue_id FROM maint_photos WHERE inspection_id IS NULL AND issue_id IN (${pend.join(',')}) AND at<=? ORDER BY id`, [s.created_at]))
      .map((p) => ({ id: p.id, item_key: `pend:${p.issue_id}`, issue_id: p.issue_id })) : [];
    const photos = [...before, ...await db.all('SELECT id, item_key, issue_id FROM maint_photos WHERE inspection_id=? ORDER BY id', [s.id])];
    const user = s.user_id ? await db.get('SELECT name FROM users WHERE id=?', [s.user_id]) : null;
    return { ...s, keys: JSON.parse(s.keys), items: JSON.parse(s.items), pending: JSON.parse(s.pending), problems: JSON.parse(s.problems), photos,
      house: { id: h.id, name: h.name, address: h.address, region: h.region, delegation: h.delegation }, user_name: user?.name ?? null };
  }
  return { list, photo, create, update, fromLink, start, saveInspection, inspection };
}
