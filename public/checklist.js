// Checklist da vistoria aos alojamentos (igual à folha «Revisión de alojamiento» das Astúrias), em português e espanhol.
// Partilhado pela página (public/manutencao.js) e pelo servidor (src/server/manutencao.js): as chaves dos itens não mudam.
export const CHECK_SECTIONS = [
  { key: 'seguranca', pt: 'Segurança', es: 'Seguridad', safety: true, items: [
    ['fechaduras', 'Fechaduras e porta de entrada', 'Cerraduras y puerta de entrada'],
    ['garagem', 'Comando da garagem ou cartão de acesso (se houver)', 'Mando del garaje o tarjeta de acceso (si hay)', true],
    ['janelas', 'Janelas e varandas (fecho, vidros, grades)', 'Ventanas y balcones (cierre, cristales, barandillas)'],
    ['eletrica', 'Instalação elétrica (tomadas, cabos, quadro)', 'Instalación eléctrica (enchufes, cables, cuadro)'],
    ['gas', 'Gás, caldeira ou esquentador (sem cheiro, ventilação livre)', 'Gas, caldera o calentador (sin olor, ventilación libre)'],
    ['detetor', 'Detetor de fumo e extintor (se houver)', 'Detector de humo y extintor (si hay)', true],
    ['escadas', 'Escadas e zonas comuns com luz', 'Escaleras y zonas comunes con luz'],
  ] },
  { key: 'divisoes', pt: 'Divisões e equipamento', es: 'Estancias y equipamiento', items: [
    ['cozinha', 'Cozinha: placa, forno, frigorífico e lava-loiça', 'Cocina: placa, horno, frigorífico y fregadero'],
    ['utensilios', 'Cozinha: loiça e utensílios completos', 'Cocina: menaje y utensilios completos'],
    ['wc', 'Casa de banho: sanita, duche, lavatório, torneiras e esgotos', 'Baño: inodoro, ducha, lavabo, grifos y desagües'],
    ['quartos', 'Quartos: camas, colchões, roupa de cama e roupeiros', 'Dormitorios: camas, colchones, ropa de cama y armarios'],
    ['sala', 'Sala: sofá, mesa, cadeiras e televisão', 'Salón: sofá, mesa, sillas y televisión'],
    ['paredes', 'Paredes, tetos e chão (humidade, bolor, estragos)', 'Paredes, techos y suelos (humedades, moho, roturas)'],
    ['pragas', 'Pragas (baratas, percevejos, roedores)', 'Plagas (cucarachas, chinches, roedores)'],
  ] },
  { key: 'servicos', pt: 'Serviços, limpeza e documentos', es: 'Suministros, limpieza y documentos', items: [
    ['luz_agua', 'Luz, água quente e aquecimento', 'Luz, agua caliente y calefacción'],
    ['wifi', 'Wi-Fi e máquina de lavar (se houver)', 'Wifi y lavadora (si hay)', true],
    ['limpeza', 'Limpeza geral, lixo e cheiros', 'Limpieza general, basura y olores'],
    ['ocupantes', 'Ocupantes corretos, sem pessoas não autorizadas', 'Ocupantes correctos, sin personas no autorizadas'],
    ['contrato', 'Contrato de arrendamento ou reserva em vigor', 'Contrato de alquiler o reserva en vigor'],
  ] },
];
/** item → { key, pt, es, optional, section, safety } */
export const CHECK_ITEMS = CHECK_SECTIONS.flatMap((s) => s.items.map(([key, pt, es, optional]) => ({ key, pt, es, optional: !!optional, section: s.key, safety: !!s.safety })));
export const GENERAL = { ok: ['Tudo bem', 'Todo bien'], reparar: ['Há problemas a reparar', 'Hay problemas que reparar'], urgente: ['Problema de segurança urgente', 'Problema de seguridad urgente'] };
/** Prazo sugerido por prioridade (dias desde a ocorrência); pode mudar-se em cada pendência. */
export const DUE_DAYS = { urgente: 2, normal: 15, baixa: 30 };
