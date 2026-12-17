// Leitura de contratos de arrendamento por IA: sugere proprietário, renda, caução, morada e datas.
// As sugestões são só isso: quem cria o alojamento confirma ou corrige cada campo antes de gravar.
// Fornecedor pela chave que existir no ambiente: ANTHROPIC_API_KEY (Claude) ou, na falta dela, OPENAI_API_KEY (OpenAI).
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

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

const fail = (msg, status) => Object.assign(new Error(msg), { status, ours: true });
/** Erro da leitura → { status, msg } para mostrar ao utilizador: diz a causa (créditos, chave, modelo…) sem detalhes sensíveis. */
export function readFailure(e) {
  if (e?.ours) return { status: e.status, msg: e.message };
  const st = Number(e?.status) || 0; const code = String(e?.code ?? e?.error?.code ?? e?.error?.type ?? e?.type ?? '');
  const prov = e instanceof OpenAI.APIError ? 'OpenAI' : e instanceof Anthropic.APIError ? 'Anthropic' : 'IA';
  const why = st === 401 ? `a chave da ${prov} é inválida ou foi apagada (confirme a variável no Vercel)`
    : /insufficient_quota|billing|credit/i.test(`${code} ${e?.message}`) ? `a conta da ${prov} não tem créditos ou falta o meio de pagamento`
    : st === 429 ? `a ${prov} está a limitar pedidos; tente daqui a um minuto`
    : st === 403 || st === 404 || /model/i.test(code) ? `a conta da ${prov} não tem acesso ao modelo de leitura`
    : st === 400 ? `a ${prov} recusou o pedido${code ? ` (${code})` : ''}`
    : st >= 500 ? `o serviço da ${prov} está com problemas; tente outra vez`
    : /timeout|timed out|ETIMEDOUT|ECONN|fetch failed/i.test(`${e?.name} ${e?.message}`) ? `não houve resposta da ${prov} a tempo; tente outra vez`
    : `erro inesperado${code || st ? ` (${code || st})` : ''}`;
  return { status: 502, msg: `Não foi possível ler o contrato: ${why}. Pode preencher os dados à mão.` };
}
const parseOut = (txt) => { try { return cleanExtraction(JSON.parse(txt)); } catch { throw fail('Não foi possível ler a resposta. Tente outra vez ou preencha à mão.', 502); } };

/** Função de leitura conforme a chave configurada (null = leitura desligada: o botão só anexa o ficheiro).
 * Desligada desde 17/12/2026 por decisão do Bruno: só se liga com ALOJ_CONTRATO_IA=on (e uma das chaves). */
export function contractReader(env = process.env) {
  if (env.ALOJ_CONTRATO_IA !== 'on') return null;
  if (env.ANTHROPIC_API_KEY) return extractClaude;
  if (env.OPENAI_API_KEY) return extractOpenAI;
  return null;
}

let claude = null;
/** Claude: lê o contrato (base64) e devolve { fields: { campo: { value, quote } }, notes }. */
export async function extractClaude({ mime, data }) {
  const client = (claude ??= new Anthropic({ timeout: 120_000, maxRetries: 1 }));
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
  if (r.stop_reason === 'refusal') throw fail('O contrato não pôde ser lido automaticamente. Preencha os dados à mão.', 422);
  if (r.stop_reason === 'max_tokens') throw fail('O contrato é demasiado longo para ler automaticamente. Preencha os dados à mão.', 422);
  return parseOut(r.content.find((b) => b.type === 'text')?.text);
}

// OpenAI (Responses API). Modelo: OPENAI_MODEL, senão gpt-6.2-sol (equilíbrio qualidade/custo, dez. 2026);
// se o modelo deixar de existir, tenta o seguinte da lista.
const OPENAI_MODELS = () => [...new Set([process.env.OPENAI_MODEL, 'gpt-6.2-sol', 'gpt-5.5'].filter(Boolean))];
let openai = null;
export async function extractOpenAI({ mime, data }) {
  const client = (openai ??= new OpenAI({ timeout: 120_000, maxRetries: 1 }));
  const url = `data:${mime};base64,${data}`;
  const doc = mime === 'application/pdf'
    ? { type: 'input_file', filename: 'contrato.pdf', file_data: url }
    : { type: 'input_image', image_url: url, detail: 'high' };
  let r, lastErr;
  for (const model of OPENAI_MODELS()) {
    try {
      r = await client.responses.create({
        model,
        instructions: SYSTEM,
        input: [{ role: 'user', content: [doc, { type: 'input_text', text: 'Extrai os dados deste contrato de arrendamento.' }] }],
        text: { format: { type: 'json_schema', name: 'contrato', schema: SCHEMA, strict: true } },
        max_output_tokens: 16000,
        store: false,
      });
      break;
    } catch (e) {
      lastErr = e;
      if (e instanceof OpenAI.NotFoundError || (e instanceof OpenAI.BadRequestError && /model/i.test(e.message))) continue; // modelo retirado ou sem acesso: tenta o seguinte
      throw e;
    }
  }
  if (!r) throw lastErr;
  if (r.status === 'incomplete') throw fail('O contrato é demasiado longo para ler automaticamente. Preencha os dados à mão.', 422);
  const parts = (r.output ?? []).flatMap((o) => (o.type === 'message' ? o.content : []));
  if (parts.some((c) => c.type === 'refusal')) throw fail('O contrato não pôde ser lido automaticamente. Preencha os dados à mão.', 422);
  return parseOut(r.output_text);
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
