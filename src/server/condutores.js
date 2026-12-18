// Condutores e chaves de identificação da Cartrack (só leitura na Cartrack; cópia na nossa BD).
// Cópia manual, como o resto da frota: ao abrir a secção, se a última cópia tiver mais de SYNC_H horas (ou com «Atualizar»).
// Guarda só o necessário (RGPD): nome, estado, grupo, telemóvel, n.º e validade da licença, miniatura da foto, chaves e histórico.
import crypto from 'node:crypto';
import { ctGet } from './cartrack.js';

const SYNC_H = 6;
const BUDGET_MS = 15000; // por pedido (Vercel): o histórico das chaves continua no pedido seguinte
const fail = (status, msg) => Object.assign(new Error(msg), { status });
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const nowIso = () => new Date().toISOString();
const day = (s) => (s ? String(s).slice(0, 10) : null);
const name = (a, b) => [a, b].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');

async function writeBatch(db, stmts) {
  if (db.client?.batch) { for (let i = 0; i < stmts.length; i += 200) await db.client.batch(stmts.slice(i, i + 200), 'write'); return; }
  for (const x of stmts) await db.run(x.sql, x.args);
}
/** Todas as páginas de uma lista da Cartrack (a Cartrack recusa limit=500 nesta lista; 100 por página). */
async function pages(path) {
  let out = [];
  for (let page = 1; page < 50; page++) {
    const j = await ctGet(`${path}${path.includes('?') ? '&' : '?'}limit=100&page=${page}`, 60000);
    out = out.concat(Array.isArray(j.data) ? j.data : []);
    if (!j.meta || page >= j.meta.last_page) break;
  }
  return out;
}
const tagSig = (t) => [t.status, t.assignment?.driver_id ?? '', t.assignment?.assigned_ts ?? '', t.assignment?.unassigned_ts ?? ''].join('|');

let running = null; // a mesma cópia pedida duas vezes ao mesmo tempo corre uma só vez
/** Copia condutores e chaves da Cartrack para a BD. */
async function syncAll(db) {
  const at = nowIso();
  const drivers = await pages('/drivers');
  const tags = await pages('/drivers/tags');
  const old = new Map((await db.all('SELECT driver_id, photo_src FROM fleet_drivers')).map((r) => [r.driver_id, r]));
  const st = [];
  for (const d of drivers) {
    const id = String(d.driver_id ?? ''); if (!id) continue;
    const groups = Array.isArray(d.groups) ? d.groups.map((g) => String(g?.name ?? '').trim()).filter(Boolean) : [];
    const src = d.logo_image_base64 ? sha1(d.logo_image_base64) : null;
    st.push({ sql: `INSERT INTO fleet_drivers(driver_id, name, status, phone, license, license_end, groups, photo_src, synced_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(driver_id) DO UPDATE SET name=excluded.name, status=excluded.status, phone=excluded.phone, license=excluded.license, license_end=excluded.license_end,
      groups=excluded.groups, photo_src=excluded.photo_src, synced_at=excluded.synced_at,
      photo=CASE WHEN excluded.photo_src IS NULL THEN NULL ELSE fleet_drivers.photo END, photo_of=CASE WHEN excluded.photo_src IS NULL THEN NULL ELSE fleet_drivers.photo_of END`,
    args: [id, name(d.first_name, d.last_name) || '(sem nome)', d.status ?? null, d.phone_number || null, d.license_number || null, day(d.license_valid_end), JSON.stringify(groups), src, at] });
    old.delete(id);
  }
  for (const id of old.keys()) st.push({ sql: 'DELETE FROM fleet_drivers WHERE driver_id = ?', args: [id] }); // apagado na Cartrack
  const oldT = new Set((await db.all('SELECT tag_id FROM fleet_tags')).map((r) => r.tag_id));
  for (const t of tags) {
    const id = String(t.identification_tag_id ?? ''); if (!id) continue;
    const a = t.assignment ?? null;
    st.push({ sql: `INSERT INTO fleet_tags(tag_id, tag, status, description, driver_id, assigned_ts, unassigned_ts, first_seen, sig, synced_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(tag_id) DO UPDATE SET tag=excluded.tag, status=excluded.status, description=COALESCE(excluded.description, fleet_tags.description), driver_id=excluded.driver_id,
      assigned_ts=excluded.assigned_ts, unassigned_ts=excluded.unassigned_ts, first_seen=excluded.first_seen, sig=excluded.sig, synced_at=excluded.synced_at`,
    args: [id, String(t.identification_tag ?? id), t.status ?? null, a?.driver_tag_description || null, a?.driver_id ? String(a.driver_id) : null, a?.assigned_ts ?? null, a?.unassigned_ts ?? null, t.first_seen_ts ?? null, tagSig(t), at] });
    oldT.delete(id);
  }
  for (const id of oldT) st.push({ sql: 'DELETE FROM fleet_tags WHERE tag_id = ?', args: [id] }, { sql: 'DELETE FROM fleet_tag_history WHERE tag_id = ?', args: [id] });
  st.push({ sql: 'INSERT OR REPLACE INTO fleet_sync(kind, day, synced_at) VALUES (?,?,?)', args: ['drivers', '-', at] });
  await writeBatch(db, st);
}
/** Histórico das chaves que mudaram desde a última cópia (uma chamada por chave; para quando acaba o tempo do pedido). */
async function syncHistory(db, t0) {
  const todo = await db.all('SELECT tag_id, sig FROM fleet_tags WHERE hist_sig IS NULL OR hist_sig <> sig ORDER BY tag_id');
  let done = 0;
  for (const t of todo) {
    if (Date.now() - t0 > BUDGET_MS) break;
    const j = await ctGet(`/drivers/tags/${encodeURIComponent(t.tag_id)}/history`, 15000);
    const rows = Array.isArray(j.data) ? j.data : [];
    const st = [{ sql: 'DELETE FROM fleet_tag_history WHERE tag_id = ?', args: [t.tag_id] }];
    for (const r of rows) {
      if (!r.assignment_id) continue;
      st.push({ sql: 'INSERT OR REPLACE INTO fleet_tag_history(tag_id, assignment_id, driver_id, name, description, assigned_ts, unassigned_ts, lost, status) VALUES (?,?,?,?,?,?,?,?,?)',
        args: [t.tag_id, String(r.assignment_id), r.driver_id ? String(r.driver_id) : null, name(r.first_name, r.last_name) || null, r.driver_tag_description || null, r.assigned_ts ?? null, r.unassigned_ts ?? null, r.lost ? 1 : 0, r.status ?? null] });
    }
    // chave livre: a descrição (n.º interno) fica a da última atribuição
    const lastDesc = rows.filter((r) => r.driver_tag_description).sort((a, b) => String(b.assigned_ts ?? '').localeCompare(String(a.assigned_ts ?? '')))[0]?.driver_tag_description;
    if (lastDesc) st.push({ sql: 'UPDATE fleet_tags SET description = COALESCE(description, ?) WHERE tag_id = ?', args: [lastDesc, t.tag_id] });
    st.push({ sql: 'UPDATE fleet_tags SET hist_sig = ? WHERE tag_id = ?', args: [t.sig, t.tag_id] });
    await writeBatch(db, st);
    done++;
  }
  return todo.length - done;
}

/** GET /api/frota/condutores: condutores, chaves e histórico (copia da Cartrack se a cópia for antiga ou com refresh=1). */
export async function driversData(db, q = {}) {
  const t0 = Date.now();
  const last = (await db.get("SELECT synced_at FROM fleet_sync WHERE kind='drivers' AND day='-'"))?.synced_at ?? null;
  let syncError = null;
  if (q.refresh === '1' || !last || Date.now() - +new Date(last) > SYNC_H * 3600e3) {
    try { running ??= syncAll(db).finally(() => { running = null; }); await running; } catch (e) { syncError = e.message; }
  }
  let histPending = 0;
  const synced = Date.now() - t0 > 3000; // houve cópia completa neste pedido: o histórico fica para o pedido seguinte (limite de tempo do Vercel)
  try { histPending = synced ? Number((await db.get('SELECT COUNT(*) n FROM fleet_tags WHERE hist_sig IS NULL OR hist_sig <> sig')).n) : await syncHistory(db, t0); } catch (e) { syncError ??= e.message; histPending = Number((await db.get('SELECT COUNT(*) n FROM fleet_tags WHERE hist_sig IS NULL OR hist_sig <> sig')).n); }
  const drivers = (await db.all('SELECT driver_id, name, status, phone, license, license_end, groups, photo, photo_src, photo_of FROM fleet_drivers ORDER BY name')).map((d) => ({
    id: d.driver_id, name: d.name, active: !/inactiv|inativ/i.test(d.status ?? ''), phone: d.phone, license: d.license, licenseEnd: d.license_end,
    groups: JSON.parse(d.groups || '[]'), photo: d.photo ?? null, photoPending: !!d.photo_src && d.photo_src !== d.photo_of }));
  const tags = (await db.all('SELECT tag_id, tag, status, description, driver_id, assigned_ts, unassigned_ts FROM fleet_tags ORDER BY tag')).map((t) => ({
    id: t.tag_id, tag: t.tag, status: t.status, description: t.description, driverId: t.driver_id, from: t.assigned_ts, to: t.unassigned_ts }));
  const history = (await db.all('SELECT tag_id, assignment_id, driver_id, name, description, assigned_ts, unassigned_ts, lost FROM fleet_tag_history ORDER BY assigned_ts DESC')).map((r) => ({
    tagId: r.tag_id, driverId: r.driver_id, name: r.name, description: r.description, from: r.assigned_ts, to: r.unassigned_ts, lost: !!r.lost }));
  return { syncedAt: (await db.get("SELECT synced_at FROM fleet_sync WHERE kind='drivers' AND day='-'"))?.synced_at ?? null, syncError, histPending, drivers, tags, history };
}

/** GET /api/frota/condutores/:id/foto-cartrack: foto original da Cartrack (o navegador reduz e devolve a miniatura). */
export async function driverPhotoSource(db, id) {
  const row = await db.get('SELECT photo_src FROM fleet_drivers WHERE driver_id = ?', [id]);
  if (!row) throw fail(404, 'Condutor não encontrado.');
  const j = await ctGet(`/drivers/${encodeURIComponent(id)}`, 30000);
  const d = Array.isArray(j.data) ? j.data[0] : j.data ?? j;
  const src = d?.logo_image_base64 || null;
  if (!src) return { src: null, hash: null };
  if (!/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) throw fail(502, 'A foto da Cartrack não está num formato conhecido.');
  return { src, hash: sha1(src) };
}
/** POST /api/frota/condutores/:id/foto { thumb, hash }: guarda a miniatura (JPEG pequeno feito no navegador). */
export async function saveDriverPhoto(db, id, b) {
  const thumb = String(b?.thumb ?? ''), hash = String(b?.hash ?? '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > 60000) throw fail(422, 'Miniatura inválida.');
  const row = await db.get('SELECT photo_src FROM fleet_drivers WHERE driver_id = ?', [id]);
  if (!row) throw fail(404, 'Condutor não encontrado.');
  if (row.photo_src !== hash) throw fail(409, 'A foto mudou entretanto na Cartrack.');
  await db.run('UPDATE fleet_drivers SET photo = ?, photo_of = ? WHERE driver_id = ?', [thumb, hash, id]);
  return { ok: true };
}
