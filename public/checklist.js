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

/** Textos do checklist (página da vistoria e relatório PDF). */
export const TXT = {
  pt: { title: 'Vistoria ao alojamento', intro: 'Marque Bem ou Mal em cada ponto. Se algo estiver mal, descreva-o e tire foto.', data: 'Dados da visita', sup: 'Supervisor', date: 'Data', kind: 'Tipo', piso: 'Apartamento', hotel: 'Hotel', occ: 'N.º de ocupantes', name: 'Nome / morada', mgr: 'Encarregado', phone: 'Telefone',
    pend: 'Pendências por resolver', pendI: 'Problemas já registados neste alojamento. Confirme se já foram resolvidos.', res: 'Resolvida', notRes: 'Ainda não', keys: 'Chaves', keysI: 'Uma linha por andar ou quarto. Em hotéis, cada quarto visto.', place: 'Andar / quarto', exp: 'Deviam existir', found: 'Encontradas', complete: 'Completas', addRow: '+ Acrescentar linha',
    ok: 'Bem', bad: 'Mal', na: 'N/A', obs: 'Observações', obsBad: 'O que está mal e onde', photo: 'Foto', probs: 'Outros problemas encontrados', probT: 'Problema e onde está', probR: 'Reportado a / data', general: 'Estado geral', sign: 'Assinatura do supervisor', clear: 'Limpar', recv: 'Recebido por (empresa)', send: 'Enviar vistoria', sending: 'A enviar…', needSign: 'Assine para poder enviar.', yes: 'Sim', no: 'Não', from: (s, d) => `${s} · ${d}` },
  es: { title: 'Revisión de alojamiento', intro: 'Marque Bien o Mal en cada elemento. Si algo está mal, descríbalo y haga una foto.', data: 'Datos de la visita', sup: 'Supervisor', date: 'Fecha', kind: 'Tipo', piso: 'Piso', hotel: 'Hotel', occ: 'Nº ocupantes', name: 'Nombre / dirección', mgr: 'Encargado', phone: 'Teléfono',
    pend: 'Pendientes por resolver', pendI: 'Problemas ya registrados en este alojamiento. Confirme si ya se han resuelto.', res: 'Resuelto', notRes: 'Todavía no', keys: 'Llaves', keysI: 'Una fila por piso o habitación. En hoteles, cada habitación revisada.', place: 'Piso / habitación', exp: 'Llaves que debe haber', found: 'Encontradas', complete: 'Completas', addRow: '+ Añadir fila',
    ok: 'Bien', bad: 'Mal', na: 'N/A', obs: 'Observaciones', obsBad: 'Qué está mal y dónde', photo: 'Foto', probs: 'Otros problemas encontrados', probT: 'Problema y dónde está', probR: 'Reportado a / fecha', general: 'Estado general', sign: 'Firma del supervisor', clear: 'Borrar', recv: 'Recibido por (empresa)', send: 'Enviar revisión', sending: 'Enviando…', needSign: 'Firme para poder enviar.', yes: 'Sí', no: 'No', from: (s, d) => `${s} · ${d}` },
};
export const SRC_L = { pt: { responsavel: 'Responsável', vistoria: 'Vistoria', gestor: 'Registada' }, es: { responsavel: 'Encargado', vistoria: 'Revisión', gestor: 'Registrado' } };
