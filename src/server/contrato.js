// Leitura de contratos de arrendamento com o Claude (API Anthropic): sugere proprietário, renda, caução, morada e datas.
// As sugestões são só isso: quem cria o alojamento confirma ou corrige cada campo antes de gravar.
import Anthropic from '@anthropic-ai/sdk';

export const CONTRACT_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const CONTRACT_MAX_BYTES = 3 * 1024 * 1024; // o Vercel aceita pedidos até ~4,5 MB; em base64 o ficheiro cresce ~33 %
export const CONTRACT_FIELDS = ['owner_name', 'rent', 'deposit_amount', 'address', 'contract_start', 'contract_end'];

const str = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const numOrNull = { anyOf: [{ type: 'number' }, { type: 'null' }] };
const item = (value) => ({ type: 'object', properties: { value, quote: str }, required: ['value', 'quote'], additionalProperties: false });
const SCHEMA = {
  type: 'object',
  properties: {
    owner_name: item(str),
    rent: item(numOrNull),
    deposit_amount: item(numOrNull),
    address: item(str),
    contract_start: item(str),
    contract_end: item(str),
    notes: str,
  },
  required: [...CONTRACT_FIELDS, 'notes'],
  additionalProperties: false,
};

const SYSTEM = `Lês contratos de arrendamento (em espanhol, português ou catalão) de casas onde uma empresa aloja os seus trabalhadores.
Extrai só o que está escrito no contrato; nunca inventes. Se um dado não estiver no contrato ou estiver ilegível, devolve value null.
- owner_name: o senhorio/arrendador/proprietário (pessoa ou empresa). Se forem vários, separa por « e ».
- rent: renda mensal em euros (número, sem IVA se o contrato distinguir; se só houver valor anual, divide por 12 e explica em notes).
- deposit_amount: caução/fianza em euros (número). Se for em meses de renda, calcula o valor e explica em notes.
- address: morada do imóvel arrendado (rua, número, andar, código postal, localidade), não a das partes.
- contract_start / contract_end: datas no formato AAAA-MM-DD. Se o contrato só indicar a duração, calcula o fim (início + duração − 1 dia) e explica em notes.
- quote: o excerto curto do contrato (até 120 caracteres) em que te baseaste, tal como está escrito; null se value for null.
- notes: avisos curtos em português de Portugal (cálculos feitos, ambiguidades, páginas ilegíveis); null se não houver.`;

let client = null;
/** Lê o contrato (base64) e devolve { fields: { campo: { value, quote } }, notes }. */
export async function extractContract({ mime, data }) {
  client ??= new Anthropic({ timeout: 120_000, maxRetries: 1 });
  const doc = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: mime, data } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data } };
  const r = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: [doc, { type: 'text', text: 'Extrai os dados deste contrato de arrendamento.' }] }],
  });
  if (r.stop_reason === 'refusal') throw Object.assign(new Error('O contrato não pôde ser lido automaticamente. Preencha os dados à mão.'), { status: 422 });
  if (r.stop_reason === 'max_tokens') throw Object.assign(new Error('O contrato é demasiado longo para ler automaticamente. Preencha os dados à mão.'), { status: 422 });
  const txt = r.content.find((b) => b.type === 'text')?.text;
  let out; try { out = JSON.parse(txt); } catch { throw Object.assign(new Error('Não foi possível ler a resposta. Tente outra vez ou preencha à mão.'), { status: 502 }); }
  return cleanExtraction(out);
}

const isDate = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s; };
/** Valida o que veio do modelo: tipos, limites e datas; o que não passa fica sem sugestão. */
export function cleanExtraction(out) {
  const fields = {};
  for (const k of CONTRACT_FIELDS) {
    const it = out?.[k]; let v = it?.value ?? null;
    if (['rent', 'deposit_amount'].includes(k)) v = typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 10_000_000 ? Math.round(v * 100) / 100 : null;
    else if (k.startsWith('contract_')) v = isDate(v) ? v : null;
    else v = typeof v === 'string' && v.trim() ? v.trim().slice(0, k === 'address' ? 200 : 120) : null;
    if (v != null) fields[k] = { value: v, quote: typeof it.quote === 'string' ? it.quote.slice(0, 200) : null };
  }
  if (fields.contract_start && fields.contract_end && fields.contract_end.value < fields.contract_start.value) delete fields.contract_end;
  return { fields, notes: typeof out?.notes === 'string' ? out.notes.slice(0, 500) : null };
}
