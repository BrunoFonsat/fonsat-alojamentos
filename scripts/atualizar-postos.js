// Atualiza public/postos-moeve.json com os postos Cepsa / Moeve das listas OFICIAIS:
//  - Portugal: DGEG, «Preços dos Combustíveis Online» (marcas CEPSA e MOEVE)
//  - Espanha: Ministerio para la Transición Ecológica, Geoportal de Gasolineras (rótulo com CEPSA ou MOEVE)
// Canárias ficam de fora (o mapa é Portugal continental/ilhas e Espanha peninsular/Baleares).
// Uso: node scripts/atualizar-postos.js
import { writeFile } from 'node:fs/promises';

const OUT = new URL('../public/postos-moeve.json', import.meta.url);
const UA = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' };
const BRAND = /\b(CEPSA|MOEVE)\b/i;
const NOT_OURS = /REPSOL|DISA|MEROIL/i; // operadores de outra rede com «Cepsa» no rótulo
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const noBrand = (s) => clean(s).replace(/^(cepsa|moeve)\b\s*[-–:]?\s*/i, '');
const title = (s) => clean(s).toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

async function portugal() {
  const rows = new Map();
  for (const id of [15, 72]) { // 15 = CEPSA, 72 = MOEVE (GetMarcas)
    const r = await fetch(`https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos?idsTiposComb=&idMarca=${id}&idTipoPosto=&idDistrito=&idsMunicipios=&qtdPorPagina=5000&pagina=1`, { headers: UA });
    if (!r.ok) throw new Error(`DGEG ${r.status}`);
    for (const p of (await r.json()).resultado ?? []) {
      if (p.Latitude == null || p.Longitude == null) continue;
      const brand = /MOEVE/i.test(p.Marca) ? 'Moeve' : 'Cepsa';
      rows.set(p.Id, [+p.Latitude.toFixed(5), +p.Longitude.toFixed(5), brand, noBrand(p.Nome), clean(p.Morada), clean(p.Localidade), '']);
    }
  }
  return [...rows.values()];
}

async function espanha() {
  const rows = new Map();
  for (const rotulo of ['MOEVE', 'CEPSA']) {
    const r = await fetch('https://geoportalgasolineras.es/geoportal/rest/busquedaEstaciones', {
      method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoEstacion: 'EESS', rotulo }),
    });
    if (!r.ok) throw new Error(`Geoportal ${r.status}`);
    for (const { estacion: s } of (await r.json()).estaciones ?? []) {
      const lat = +s.coordenadaY_dec, lng = +s.coordenadaX_dec;
      if (!BRAND.test(s.rotulo) || NOT_OURS.test(s.operador ?? '') || !lat || !lng || lat < 30) continue;
      const brand = /MOEVE/i.test(s.rotulo) ? 'Moeve' : 'Cepsa';
      const rot = clean(s.rotulo);
      const hours = /L-D:\s*24H/i.test(s.horario ?? '') ? '24/7' : clean(s.horario);
      rows.set(s.id, [+lat.toFixed(5), +lng.toFixed(5), brand, title(noBrand(rot)), title(s.direccion), title(s.localidad || s.municipio), hours]);
    }
  }
  return [...rows.values()];
}

const [pt, es] = await Promise.all([portugal(), espanha()]);
const rows = [...pt, ...es].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const data = {
  source: 'Listas oficiais: DGEG (Portugal, marcas CEPSA e MOEVE) e Geoportal de Gasolineras do Ministerio para la Transición Ecológica (Espanha, rótulo Cepsa ou Moeve)',
  fetched: new Date().toISOString().slice(0, 10),
  cols: ['lat', 'lng', 'brand', 'name', 'address', 'city', 'hours'],
  rows,
};
await writeFile(OUT, JSON.stringify(data));
console.log(`Portugal ${pt.length} · Espanha ${es.length} · total ${rows.length}`);
