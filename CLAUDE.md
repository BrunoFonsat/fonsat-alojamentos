# Fonsat · Alojamentos

## A ideia

Controlo simples e direto dos alojamentos (casas e apartamentos) onde a Fonsat aloja os seus funcionários deslocados. Responde a quatro perguntas:

1. **Quanto custa cada casa e cada pessoa alojada?** A empresa paga sempre o custo total. Queremos saber quanto custa cada pessoa naquela casa.
2. **Quantas camas temos, quantas estão ocupadas e quantas estão livres?**
3. **Quem está em que casa, desde quando e porquê?** Entradas, saídas e transferências, sempre com motivo.
4. **Onde ficam as casas?** Mapa de cada casa e mapa geral com todas.

É um projeto **totalmente separado** da calculadora de custo por hora (`fonsat-custos`): repositório, endereço, base de dados e utilizadores próprios. Não há ligação entre os dois.

## Nome: «alojamento»

Na aplicação diz-se sempre **«alojamento»** (masculino), nunca «casa»: «Novo alojamento», «Alojamento vazio», «Cheios», «Inativos»… No código continua `house`/`casa`, por exemplo a rota `#/casa/<id>`.

## Organização: delegações

- A Fonsat tem três **delegações** que gerem casas: **Astúrias, Catalunha e Porto**.
- A casa pertence à delegação que a **gere**, não à que fica mais perto. Por exemplo, uma casa em Santander pode ser gerida pelas Astúrias.
- A **região** é a cidade ou zona onde a casa fica (Oviedo, Gijón, Santander, Barcelona…). Serve só para filtrar.

## Utilizadores e perfis (feito a 26/11/2026)

| Perfil | Vê | Pode |
|---|---|---|
| **Gestor** | Todas as delegações e o painel geral | Tudo: alterar, importar e exportar em todas. Vê o **histórico** (edições e confirmações). **Não** gere utilizadores (desde 11/12/2026). |
| **Coordenador** | Só a sua delegação | Ver, alterar, importar e exportar só na sua delegação (sem código desde 11/12/2026). **Não** vê o histórico (menu, aba Confirmações nem separador «Histórico» da ficha, onde estava «Corrigir» dos registos antigos). |
| **Administrativo** | **Todas as delegações ou uma** (escolhe-se ao criar) | **Altera como o coordenador** (desde 11/12/2026): sem delegação, em todas; com delegação, só nessa. Importa e exporta Excel, vê telefones. **Não** vê o histórico (nem Confirmações) nem gere utilizadores. |
| **Diretor** (27/11/2026, fase 1) | Todas as delegações, na **Visão do Diretor** | **Só consulta.** Dos funcionários vê só nome, profissão, entrada e quarto: sem telefones, empresa, motivos nem listas semanais (o servidor nem os envia). Só altera as suas definições: **limite de custo por pessoa** (vazio = sem limite) e **ocupação mínima** (50 % por omissão), com histórico. Não exporta Excel nem vê o histórico de edições. |
| **Master** (30/11/2026) | Tudo | Tudo o que o gestor faz, mais as definições do Diretor e a **gestão de utilizadores** (criar, editar, desativar, repor palavra-passe: só o master, desde 11/12/2026). No menu, **«Ver como: Gestor / Diretor / Admin»** desenha a página como esse perfil a vê (para conferir); alterar dados só na visão Gestor. Só um master cria contas master ou tira esse perfil; ninguém muda o perfil da própria conta. |

- Visão do Diretor: os cartões principais são os do painel geral; o «Custo por pessoa» fica **verde até ao limite e vermelho acima** (sem limite definido, sem cor); nos cartões por camada o alojamento **vazio** fica destacado a cinzento.

- **Visão do Diretor** (`viewDirector` em `public/app.js`, estilos em `public/diretor.css`; vem do protótipo aprovado no ramo `prototipo-diretor`):
  - indicadores, delegação › região › alojamento em **árvore ou cartões**, entradas/saídas do mês e Δ €/pessoa (efeito das entradas/saídas vs. dos custos), histórico de 12 meses com gráficos, contratos e cauções, «Dados por confirmar» (neutro, sem alertas);
  - histórico: pessoas pelas entradas e saídas registadas; custo com a renda **em vigor em cada mês** (tirada do histórico de edições do campo «Aluguer»; antes do 1.º registo, a renda com que o alojamento foi criado), menos as carências sem obra, e as despesas reais ou fixas;
  - ficha do Diretor (como no protótipo): Resumo, Funcionários, Custos, Investimentos, Património, Carências, Contrato e caução; indicador «Para o limite» (pessoas necessárias para ficar no limite); sem botões de alteração;
  - página **Património** (só consulta): por delegação › região › alojamento › artigos, ou por artigo (camas, televisões, sofás…) com filtro por delegação; só conta o que é da Fonsat.
- **Património, investimentos e carências** (27/11/2026; tabelas `assets`, `investments`, `graces`):
  - registam-se na ficha do alojamento (separadores novos) pelo **gestor** e pelo **coordenador** da delegação; o administrativo e o diretor só veem;
  - registar não pede código; **corrigir, transferir, abater e anular** pedem ao coordenador o código do gestor;
  - nada se apaga: cada registo guarda o seu histórico (`hist`, JSON) e tudo vai também para o histórico de edições;
  - património: valor = quantidade × valor de aquisição, sem depreciação; o do proprietário fica registado mas não conta; transferir ou abater pode ser só parte (a parte que sai fica num registo próprio);
  - carências: **ligada a uma obra** (ou «obra ainda não registada») compensa o investimento (investimento líquido) e não baixa o custo mensal; **sem obra** é um desconto e baixa o custo mensal desses meses (proporcional aos dias). Assim nunca conta duas vezes;
  - um investimento com carências associadas não se anula; um alojamento com património, investimentos ou carências não se apaga.
- A caução continua com os campos atuais (valor e disponível sim/não).

- Login com email e palavra-passe, sem MFA. O primeiro gestor é `gerencia@fonsat.pt`.
- **Só leitura garantida no servidor:** o Diretor recebe 403 em qualquer pedido que não seja de leitura, exceto sair e mudar a sua palavra-passe, e também em `/api/audit` (o Administrativo também não acede a `/api/audit`). Na página, os botões de alteração ficam escondidos (`W()` / `RO()` em `public/app.js`).
- **Utilizadores** (menu, só o master): criar, editar e desativar. O histórico é só de acrescentar: ninguém o altera nem apaga, nem o master.
  - Campos: nome, email, perfil e delegação.
  - **Desativar** em vez de apagar, para o histórico manter o nome.
  - Mudar perfil, delegação, email ou desativar **termina as sessões** dessa pessoa, para as permissões novas valerem logo.
  - O gestor não se desativa nem perde o perfil a si próprio, e há sempre pelo menos um gestor ativo.
  - Tudo fica no histórico (`entity='user'`), sem palavras-passe.
- **Palavra-passe temporária:**
  - ao criar um utilizador, a aplicação gera uma temporária, por exemplo `Kx7m-p4Qr-9tWz`. É mostrada **uma única vez** ao gestor, para a enviar à pessoa;
  - no 1.º login a pessoa é **obrigada a escolher a sua** (mínimo 10 caracteres, diferente da temporária). Até lá o servidor só aceita mudar a palavra-passe ou sair;
  - mudar a palavra-passe termina as outras sessões.
- **Repor palavra-passe** (master, em Utilizadores → Editar): gera uma temporária nova (mostrada uma vez, com «Copiar email e palavra-passe»), obriga a escolher outra no próximo login, termina as sessões dessa pessoa e limpa as tentativas falhadas dela. **Não reativa** contas inativas. Não serve para a própria conta (`POST /api/users/:id/reset`).
- **Mudar a própria palavra-passe:** botão de cadeado no cartão do utilizador (fundo do menu), para qualquer perfil (`POST /api/auth/password`).
- **Código de autorização do gestor: retirado (11/12/2026).** Coordenador e administrativo alteram sem código (editar e apagar alojamentos, mudar pinos, corrigir/apagar registos, quartos, património, investimentos, carências, Excel). A rota `/api/settings/auth-code` e o campo `authCodeSet` foram retirados; `requireAuthCode()` ficou como função vazia. O valor antigo em `settings.auth_code` fica na BD sem uso. O histórico continua a registar quem alterou.
- Cada alteração fica no **histórico de edições**: quem, quando, e o valor antes e depois.
- Mais tarde: permissões mais finas, por exemplo um coordenador só de leitura.

## Regras de negócio

- **Custo mensal da casa** = aluguer + despesas do mês.
  - As despesas são um **valor fixo mensal** (o habitual).
  - Num mês diferente lança-se o **acerto**, que substitui o valor fixo só nesse mês.
- **Custo por pessoa** = custo mensal ÷ pessoas alojadas **hoje**.
  - Exemplo: aluguer 500 € + despesas 500 €, com 2 pessoas = 500 € por pessoa.
- **Lotação:** máxima (camas), ocupada (hoje) e disponível (máxima − ocupada).
  - Só contam como ocupação os funcionários com **entrada numa casa** (estadia ativa hoje). Pendentes e sem casa nunca contam.
- **Ocupação e lotação desconhecidas** (regra de 26/11/2026):
  - uma casa só é «Vazia» ou «Com camas livres» quando a **lotação** e a **ocupação** são conhecidas;
  - lotação desconhecida = sem lotação preenchida;
  - ocupação desconhecida = a casa **nunca teve registos de ocupantes** e ninguém confirmou que está vazia;
  - nesses casos o estado é **«Por confirmar»** (roxo nos pinos, cards e filtros) e as camas não contam como livres, nem nos totais nem na transferência;
  - na ficha há o botão **«Confirmar que está vazia»**: grava a data (`occ_checked`) e fica no histórico. Não pede código, porque é um facto, não um valor. É recusado se houver alguém alojado.
  - Nos totais (painel, delegação, grupo do mapa), a ocupação compara-se **só com as casas com lotação e ocupação conhecidas**. Quem está em casas sem lotação definida (ex.: os hotéis) aparece à parte («+93 em 27 casas sem lotação»). Antes somava-se tudo e dava, por exemplo, 160/126 (127 %).
  - A lotação **pode ser excedida**. O sistema deixa, mas mostra um alerta.
- **Dar entrada** só com um funcionário **que já existe**: a janela pesquisa por nome, profissão ou telefone entre os que estão sem casa (incluindo os pendentes). Para criar alguém usa-se «Funcionários → Novo funcionário». O servidor recusa entradas só com um nome, para evitar repetidos.
- **Inativar funcionário** (30/11/2026): botão «Inativar» na ficha do funcionário (gestor; coordenador na sua delegação; sem código). Se estiver alojado, pede data e motivo e **dá a saída no mesmo passo** (deixa de ser responsável). Os inativos (`workers.active = 0`) saem da lista de Funcionários (filtro «Inativos»), das listas para dar entrada/associar e das contagens; guardam todo o histórico. «Reativar» volta a pô-los nas listas. O servidor recusa entradas e associações de inativos (422).
- **Desconta dos funcionários** (11/12/2026): caixa no formulário do alojamento (`houses.deducts`, 0/1). Marca um alojamento que a empresa paga mas desconta aos funcionários: tarja no topo da ficha (Gestor e Diretor) e etiqueta «desconta» nos cartões. Só informativo: o custo continua nos totais e no custo por pessoa.
- **Viaturas Cartrack no mapa** (14/12/2026, em afinação, **só o master**): caixas «Mostrar: Alojamentos / Viaturas (Cartrack)» no Mapa (um, outro ou ambos). **Ao vivo:** atualiza a cada 10 s e cada carro desliza até à posição nova (com seta do sentido da marcha). **Pesquisa** por matrícula (com ou sem hífens), modelo, cor ou «carrinha»: lista de resultados; clicar leva o mapa até à viatura e abre o balão. O servidor chama `GET /vehicles/status` da Cartrack Fleet API (HTTP Basic com `CARTRACK_USER` + `CARTRACK_KEY`; `CARTRACK_URL` por omissão `https://fleetapi-pt.cartrack.com/rest`), guarda a resposta 8 s (limite de 60 pedidos/min na conta; o mapa faz 6/min) e devolve só matrícula, nome, posição, hora, velocidade, ignição e morada (`GET /api/frota`, 404 para os outros perfis). Ícone de carro, ou de **carrinha de 9 lugares**: a Cartrack não diz os lugares, por isso reconhece-se pelo modelo de `GET /vehicles` (guardado 1 h, também dá a cor), confirmado com a frota real a 17/12/2026 (Vito, Viano, Tourneo Custom, Proace/Proace Verso, Spacetourer, Jumpy, Vivaro, Transporter, Transit/Transit Custom/350E são de 9 lugares; Transit Connect/Courier, Tourneo Courier, Kangoo, Citan e Dokker ficam carro), ou pela lista `CARTRACK_VANS` (matrículas separadas por vírgulas) para as de 9 lugares que o modelo não identifica. Afastado, os carros próximos agrupam-se num só carro com um número; a matrícula aparece a partir do zoom 11 ou ao passar o rato. RGPD: o condutor nunca é enviado. Local: chave em `data/cartrack.env` (ignorado pelo Git) e `node --env-file=data/cartrack.env`. Código em `src/server/cartrack.js`; teste com Cartrack simulada em `test/cartrack.test.js`.
- **Rastreio de viaturas** (`#/rastreioviaturas/<secção>`, 17/12/2026, protótipo local, **master e gestores**; botão «Rastreio de viaturas ↗» no Mapa abre noutro separador). **Página própria**: `side()` troca a lateral pela da frota (`fleetSide`, `body.fleetmode`) com Painel, Alertas (caixa única: combustível + quilometragem + paradas + pico ≥140 + sem cartão), Viaturas, Motoristas, Paradas, Sem cartão, Rotas (pesquisa de viatura; `fvOpenRoute` de qualquer secção grava `mem.fvRoute` e abre Rotas), Combustível, Quilometragem, Configurações (regras de km + combustível de cada viatura, antes janela); contadores na lateral (`fvBadges`, a partir de `fvCache/kmCache/fuCache`). Barra de topo: «← Alojamentos», título, «Atualizado às…», **período global** em menu (Hoje, Este mês, Este ano, Últimos 12 meses, os últimos 12 meses fechados — dia 1 ao último dia — e período livre até 366 dias; memorizado) e «⋯ Mais» (Atualizar agora, Importar combustível, Configurações, Mapa). Secções de operação com faixa compacta de números (`fvStrip`). **Catálogo de alertas** (`src/server/alertas.js`, tabela `fleet_alert_cfg`, coluna `on_` porque «on» é reservada; `GET/POST /api/frota/alertas/config`, master e gestores): pico de velocidade (140 km/h), tempo acima do limite, parada (48 h → `stopH` do resumo), sem sinal (48 h → `silentLimitH`), viagens sem cartão, condução fora de horas (hora de Espanha, `offHours`, contada no resumo como `night/nightKm`), quilometragem e combustível (litros a mais %, janela h, centralina %, lidos por `fuelReport`); cada um liga/desliga; `fvAlertCounts` decide o que aparece em Alertas/Painel e soma para o número da lateral. Painéis com cache devem fazer `await null` antes de verificar `isConnected` (senão ficam em «A carregar…»). Período Hoje/Este mês/Este ano/Últimos 12 meses/mês fechado/Período (até 366 dias) e separadores: **Viaturas** (ranking **L/100 km de depósito a depósito** — litros depois do 1.º abastecimento ÷ km do conta-quilómetros entre o 1.º e o último, precisa de 2 abastecimentos e ≥100 km —, km, viagens, litros, velocidade média em andamento, pico, % do tempo acima do limite da estrada via `road_speeding_duration_seconds` — as «road_speeding_events» contam leituras —, nº de viagens sem cartão); **Motoristas** (nome do cartão de condutor de cada viagem; ordenar por condução = % acima do limite, ou km; clique no cabeçalho; filtro por nome/matrícula e km mínimos; bruscas/100 km; viaturas conduzidas com botão de rota); **Sem cartão** (viagens sem motorista identificado, agrupadas por viatura, com rota — para multas; KPI com % das viagens); **Paradas** (+48 h, «sem sinal» quando a centralina não comunica). **Rota** Dia/Semana/Período (até 31 dias), linha azul por viagem, troços acima do limite a vermelho, motorista ou «sem cartão» por viagem. **Cache na BD por dia UTC** (`fleet_sync` kind `trips`/`fills`/`pts:<MATRÍCULA>`): dia fechado (acabou há +3 h) e copiado depois de fechar nunca se pede de novo; dia em curso no máximo a cada 15 min, ou «Atualizar agora» (`refresh=1`). Viagens em `fleet_trips` (`GET /trips` por dia, gravadas num só `batch`), pontos em `fleet_points` (JSON por matrícula e dia), abastecimentos em `fleet_fills` (`GET /fuel/fills` só aceita 1 dia, ~20 s → segundo plano, a página avisa). 1.ª abertura do mês ~20 s, depois ~0,1 s. Servidor `src/server/frota.js` (`GET /api/frota/resumo`, `GET /api/frota/rota`, 404 para os outros perfis). RGPD: do motorista só o id e o nome do cartão que vêm na viagem (nunca `/drivers`, que tem telefone, carta…); as pessoas sabem que as viaturas são rastreadas e usam cartão de condutor. Moradas/nomes da Cartrack às vezes em UTF-8 lido como Latin-1 → `fixText`. **Combustível** (`src/server/combustivel.js`, `GET/POST /api/frota/combustivel[/importar|/cartao|/cartao/apagar]`): extrato Cepsa/Moeve (.xlsx, folha «data», cabeçalho procurado nas 10 primeiras linhas; hora local do posto ES/PT → UTC) em `fuel_tx` (op UNIQUE → reimportar não duplica; do cartão só a etiqueta e os 4 últimos dígitos, sem «Descrição»). Cartões: **matrícula** (etiqueta = matrícula, conciliação automática), **genérico** FONSECAxx (associação com histórico por data em `fuel_card_links`: frota / funcionário / alugado / nenhum, com sugestão pelos abastecimentos da Cartrack), **administrativo** \d{6,}[A-Z] (secção própria). Abastecimentos do mesmo cartão a <30 min agrupados; alertas pago sem abastecimento (nada na Cartrack ±3 h), litros a mais (>15% e >3 L), acima do depósito (`fuel_capacity` ×1,05), combustível errado (habitual ≥80% de ≥3 transações); <8 L e AdBlue não alertam. Outubro 2026 real: 16 de 21 viaturas batem a 100%; os «sem abastecimento» concentram-se em 5 viaturas (2 delas com a centralina a detetar quase nada → provável sensor). **Quilometragem** (`GET /api/frota/km`, `GET/POST /api/frota/km/regras[/apagar]`, `POST /api/frota/km/tratar`): regras «mais de X km em N dias» (janela móvel, 1–92 dias, ativar/desativar) em `fleet_km_rules`, editadas por master **e** gestores na janela «Configurações da frota»; alerta por viatura e regra; «tratado» exige nota e grava autor/data em `fleet_km_handled` — a contagem dessa regra para essa viatura recomeça nessa data. Copia as viagens dos últimos N dias da regra mais longa (1.ª vez demora). **Decidido (17/12/2026): sem cron.** Em produção (Vercel) a cópia dos abastecimentos só avança com a página do rastreio aberta (repete a cada 20 s); o utilizador prefere assim, manual ao entrar e recarregar — não propor tarefa automática.
- **Frota: cartões, escritório, histórico e PDF** (17/12/2026, publicado):
  - **Cartões administrativos:** o extrato só traz «515798002-»; o cartão identifica-se pelos **4 últimos dígitos** (`515798002-0433`, `cardKey` mantém o hífen) e a **letra** (A…J) define-se à mão (`fuel_cards.alias`, normalizada sem «-»; letra repetida → 409). Podem ficar associados a um **carro, a uma pessoa ou aos dois** (`fuel_card_links.worker_id`, só administrativos; estado `so_pessoa`). Separador «Administrativos»: painel «Por definir» e, depois de definido, lista limpa com «Editar».
  - **Nomes:** «Sem cartão» passou a **«Viagens sem motorista»** (identificador de condutor da Cartrack) e os cartões do extrato são sempre **«cartões de combustível»**. O botão de importar extratos chama-se **«Importar combustível»**.
  - **Histórico da frota** (secção «Histórico», **só master**; `GET /api/frota/historico`, 404 aos outros): tabela `fleet_log`, escrita por `fleetDo` → `fleetBefore`/`logFleet` (`src/server/frotalog.js`) em todas as rotas POST da frota (alertas, regras de km, associações, letras, combustíveis, importações). O passado foi reconstruído uma vez (`settings.fleet_log_rebuilt`).
  - **Associação explícita prevalece** sobre a matrícula impressa num cartão de matrícula.
  - **Importar controlo de frota** (botão só do master; `POST /api/frota/combustivel/escritorio/analisar|aplicar`, `src/server/escritorio.js`): lê o Excel do escritório «CONTROLE FROTA TARJETA» (última folha «ATUALIZADA dd-mm»; secções Administração / Frota própria / Alugada / **Particulares** = carros de funcionários sem rastreio → tipo funcionário; folha «DADOS» liga o n.º completo do cartão aos 4 últimos dígitos). Ficheiro com palavra-passe → 422. Compara com a app e propõe: associar (sugestão da Cartrack = folha, particulares, gralha evidente), já associado, **não coincide**, só a folha indica (fica por associar), sem abastecimentos, sem viatura; administrativos só listados. O master escolhe o que associa. Guarda sempre a folha em `fleet_office_cards` (substituída a cada importação). **Precisa da Cartrack a responder**: sem ela há menos sugestões e menos coincidências (aconteceu na 1.ª importação real).
  - **Gralha evidente** (`isTypo`): duas matrículas que diferem num carácter ou em dois seguidos trocados, desde que **uma delas não exista na frota**, contam como a mesma viatura; associa-se à matrícula real.
  - **Alerta «Não coincide com a informação do escritório»** (`officeMismatches`, em Alertas do Combustível, com «Associar a…»).
  - **Exportar PDF** (master e gestores): janela com logótipo, KPIs e 3 listas — viatura ≠ cartão do escritório; cartão sem nenhuma viatura (com pista da Cartrack); o escritório indica a viatura mas a app não confirma. Imprime → «Guardar como PDF». A CSP bloqueia scripts escritos na janela: o botão e a impressão ligam-se a partir da página principal.
  - **Ecrã:** tabelas de abastecimentos compactas (data por cima do cartão, posto por cima do produto; cabem em 1366 px); em «Todas», seletor **Lista | Por viatura** (uma linha por carro, clicar abre os abastecimentos); Painel › **Maior consumo** com seletor **Carro | Cartão** (por cartão: litros, € e aviso «sem viatura» / «noutra viatura · folha»); período **Hoje / Este mês / meses fechados / período livre**; faixa **«Porque importa»** em cada página de alertas (`FV_RISK`), recolhida por omissão.
- **Rapidez, cache e movimento** (17/12/2026):
  - **Servidor:** viagens, abastecimentos e pontos de rota dos **dias fechados ficam na BD e nunca se voltam a pedir à Cartrack**; só o dia de hoje é atualizado (no máximo a cada 15 min, ou «Atualizar agora»). Que dias faltam vê-se numa **só consulta** (`missingDays`; antes era uma por dia). A ficha das viaturas (`/vehicles`: modelo, depósito) fica em `settings.ct_vehicles` durante 24 h (`useFleetStore`), porque o Vercel perde a memória entre pedidos.
  - **Navegador:** a última resposta do resumo e do combustível fica em IndexedDB (`fvIdb`, base «fonsat-frota»): a página abre logo com «Dados guardados · a atualizar…» e troca pela versão nova quando chega (não troca se houver um detalhe aberto ou um campo com foco). Apagada ao sair da conta (RGPD).
  - **Movimento:** números a contar nos cartões (`countUp`) e entrada suave dos dados do rastreio (`.fvin`), só na 1.ª vez de cada vista; as atualizações em segundo plano trocam sem movimento. Respeita «reduzir movimento».
  - **Barra lateral:** botão «« / »» no topo encolhe para só ícones (contadores em pequeno, nome ao passar o rato) e volta a abrir; memorizado (`mem.sideMin`, `body.sidemin`), só em ecrãs largos.
  - **Painel da frota sem repetições** (17/12/2026): «Alertas por tratar» saiu do Painel (fica só na página Alertas). Cartões só com factos: **Viaturas em uso**, **Quilómetros**, **Motoristas**, **Combustível (sem IVA)** e «Viagens sem motorista» só se esse alerta estiver desligado. O «Consumo médio» saiu.
  - **Variação face ao mês anterior** em cada cartão (`GET /api/frota/comparar`, `fleetCompare` em `src/server/frota.js`; só BD, nunca a Cartrack): o mesmo período um mês antes (mês fechado → mês anterior inteiro; «Este mês» de 1 a hoje → de 1 ao mesmo dia do mês anterior). Só aparece quando o período anterior tem todos os dias copiados (viagens) ou extrato importado (combustível). Combustível e sem motorista: subir = vermelho, descer = verde; km, viaturas e motoristas neutros.
  - **€ sem IVA** = «Montante Operação» ÷ (1 + IVA). O extrato traz «% IMPOSTO» por linha: 21 % em Espanha (e local «-»), 23 % em Portugal (`fuelVat`, pelo país; confirmado em todas as linhas do extrato de outubro). Assume que o «Montante Operação» inclui IVA e não desconta o «Montante desconto» — **validar com a contabilidade**.
- **Telemóvel** (≤560px): quadros de alojamentos/delegações em 2 colunas compactas (opção A), em todos os perfis; os cartões do topo (KPI) ficam 2 por linha.
- **Entrada e saída** têm sempre data e **motivo obrigatório**. O motivo é texto livre com sugestões: início de obra, fim de obra, transferência, férias, fim de contrato…
- **Data de saída = dia em que sai** (como o check-out), a partir de 27/11/2026. Nesse dia a pessoa **já não conta** no alojamento e fica logo disponível para outro. Alojado no dia d ⇔ entrada ≤ d e (sem saída ou saída > d).
  - Antes, a data contava como «último dia lá»: dar saída hoje deixava a pessoa no alojamento até amanhã e bloqueada para outro. Corrigido no servidor, na página e nos scripts, com teste.
  - As saídas que existiam (2, ambas de 27/11) já tinham o significado «saiu hoje» e não foram alteradas.
- **Transferência:** sai do alojamento antigo e entra no novo **no mesmo dia** (a data indicada), com o mesmo motivo, num só passo. Pode ser no próprio dia da entrada (o registo antigo fica com entrada = saída e não conta em nenhum dia); não pode ser antes.
  - Destinos possíveis: só casas **ativas**, nunca a própria casa de origem, e só da delegação do utilizador (o gestor vê todas).
  - A ocupação e as camas livres são calculadas **à data da transferência**: conta quem lá está nesse dia.
  - Casa **cheia ou acima da lotação:** é permitido, mas mostra a ocupação resultante (ex.: «7 pessoas para 6 camas») e pede **confirmação explícita**. O servidor volta a calcular e recusa sem `confirm_over: true`; fica no histórico «acima da lotação, confirmado».
  - Casas com **lotação desconhecida** ficam à parte e nunca contam como disponíveis.
  - Não pede o código do gestor.
- A mesma pessoa **não pode estar em duas casas ao mesmo tempo**.
- **Quartos** (habitaciones) dentro de um alojamento (feito a 26/11/2026). O alojamento continua a ser **um só**: um custo e uma lotação.
  - Cada quarto tem nome e número de camas. Com quartos, **a lotação e o n.º de quartos do alojamento são calculados** (soma das camas) e o formulário já não os muda.
  - Criar, alterar ou apagar quartos muda a lotação, por isso **pede o código do gestor** aos coordenadores. Há «Criar vários» (ex.: Habitación 1 a 14, 3 camas). Um quarto com registos de ocupantes não se apaga.
  - **Ao criar um alojamento** podem acrescentar-se logo os quartos, cada um com as suas camas («Quarto» ou «N quartos de M camas»); a lotação fica calculada. Depois de criado, gerem-se em «Dados».
  - Cada ocupante pode ter quarto: escolhe-se ao **dar entrada** (opcional) e muda-se com **«Quarto»**, que é um movimento e não pede código. Fica no histórico. Numa transferência para outro alojamento, o quarto fica por escolher.
  - A ficha mostra os ocupantes **agrupados por quarto** (ocupação, camas livres, completo) e um grupo «Sem quarto atribuído».
  - Tabela `rooms`, coluna `stays.room_id`. Script `scripts/import-rooms.js` (cria quartos e atribui quartos a quem já lá está; não cria pessoas; quem aparece em dois quartos fica sem quarto).
- **Manutenção: pendências e vistorias** (18/12/2026, **publicado**; escolhas A/A/A + «urgência e prazo»; feito no ramo `manutencao`):
  - Menu **Manutenção** (`#/manutencao`, `public/manutencao.js`, servidor `src/server/manutencao.js`): cartões (por resolver com urgentes e fora do prazo, tratadas, tempo médio de resolução = ocorrência → resolução, gasto em manutenção, vistorias), período (este mês, 3 meses, este ano, tudo), delegação, separadores Pendências / Vistorias, lista com filtros por estado e origem e pesquisa. Número de pendências abertas no menu (vermelho se alguma estiver fora do prazo).
  - **Filtros compactos** (opção A): uma só fila com estado (contagens só quando > 0), pesquisa e botão «Filtros» (período, delegação, origem; contador do que está ativo e «Limpar filtros»). **Lista numa linha por pendência**: tabela de largura fixa (data, alojamento, problema — descrição, origem, prioridade, prazo, estado), texto cortado com «…» e completo no ecrã de detalhe; prazo ultrapassado a vermelho («+N d»). Atenção: `td(v, n)` com 2.º argumento alinha à direita — não passar conteúdo extra aí.
  - **Pendência** (`maint_issues`): data da ocorrência, problema, descrição, prioridade (urgente/normal/baixa) com prazo sugerido (2/15/30 dias, `DUE_DAYS` em `public/checklist.js`, a confirmar), origem (responsável, vistoria, registada à mão), estado aberta → em curso → tratada (data, valor gasto, o que se fez) ou anulada (motivo); reabrir pede motivo. Nada se apaga: `hist` + histórico de edições.
  - **Link do responsável**: caixa «Há algum problema no alojamento?» com texto e até 3 fotos (câmara); cria a pendência logo (origem «Responsável»); reenviar a mesma lista atualiza essa pendência.
  - **Vistoria** (`#/vistoria/<id>`, para telemóvel/tablet; botão «Vistoria» na ficha do alojamento): checklist da folha «Revisión de alojamiento» em **português ou espanhol** (`public/checklist.js`), alojamento escolhido escrevendo o nome. Cruza as **pendências por resolver** desse alojamento: cada uma tem de ser marcada «Resolvida» (fecha com a data da visita) ou «Ainda não» (fica no histórico). Cada «Mal» (descrição obrigatória), cada linha de chaves incompleta e cada problema escrito passa a pendência; «Problema de segurança urgente» torna urgentes as de segurança. **Estado geral automático** (18/12/2026): tudo respondido sem problemas → «Tudo bem»; qualquer problema («Mal», chaves em falta, pendência «ainda não», problema escrito) → «Há problemas a reparar», e o supervisor só pode mudar para «urgente» («Tudo bem» bloqueado). **Sem assinatura não envia.** Ao escolher o alojamento (vistoria e nova pendência) há botões por delegação (opção A), memorizados. PDF com o aspeto da folha da Fonsat (imprimir → «Guardar como PDF»).
  - **Vistoria passo a passo** (18/12/2026, escolhido pelo utilizador: prático e intuitivo no telemóvel/tablet): um ecrã por secção (Dados → Pendências, se houver → Chaves → Segurança → Divisões → Serviços → Outros problemas → Rever e assinar), barra de progresso clicável (verde feito, vermelho com problema), rodapé fixo Anterior/Seguinte, «Tudo bem nesta secção» marca os pontos por responder como Bem. No fim, resumo com «Ir» para o que falta; **Enviar só com tudo respondido e assinado**. Assinatura em **ecrã cheio** (Android tenta ficar deitado), guardada recortada em PNG. **Rascunho no aparelho** (IndexedDB `aloj-vistoria`, chave utilizador:alojamento, inclui fotos e assinatura): ao reabrir pergunta «Continuar / Começar de novo»; apaga-se ao enviar ou após 7 dias. No telemóvel a vistoria esconde o menu da app (`body.vfocus`). Tipo Apartamento/Hotel em dois botões grandes a toda a largura. N.º de ocupantes vem preenchido com as pessoas registadas hoje; se o gestor puser outro número aparece só um **aviso na vistoria** (e no resumo final) para corrigir as entradas/saídas — não cria pendência nem aviso no alojamento (decisão do utilizador, 18/12/2026).
  - **Fotos** reduzidas no telemóvel (JPEG ~1280 px, ≤ ~250 KB) e guardadas na BD (`maint_photos`), lidas por `GET /api/manutencao/foto/:id`; máx. 6 por pendência e 10 por vistoria (limite de ~4,5 MB por pedido no Vercel). A CSP não aceita `blob:`: as fotos leem-se como data URL.
  - Perfis: gestor e master em todas; coordenador e administrativo na sua delegação; o diretor não vê (404).
  - **Testes** (18/12/2026): `test/manutencao.test.js` e `test/manutencao-fluxo.test.js` (no `npm test`) seguem o percurso real — funcionário avisa no link (texto + fotos) → aparece na vistoria do revisor → relatório (`inspectionHtml` em `public/relatorio.js`, função pura testada sem browser: aviso, resposta, nota, fotos, assinatura, PT/ES, texto escapado) → tratar (o que foi feito obrigatório, datas e valor validados, não trata duas vezes) → sai da próxima vistoria; mais robustez do link (foto ilegível não perde a lista, só foto, reenvio, link anulado) e permissões. `test/e2e/manutencao-browser.mjs` repete tudo no Chrome (já com a vistoria passo a passo: «Tudo bem nesta secção» em cada passo, resumo sem nada em falta, assinatura em ecrã cheio) contra o servidor local com dados fictícios (fora do `npm test`; precisa de `puppeteer-core`).
  - O relatório inclui também as **fotos das pendências cruzadas** (ex.: a do funcionário) tiradas até ao momento da vistoria; fotos acrescentadas depois não mudam um relatório já feito.
  - Link do responsável: uma foto ilegível fica de fora (anotada no histórico da pendência) e a lista é guardada na mesma.
- **Responsável do alojamento e lista semanal** (feito a 26/11/2026):
  - Cada alojamento tem um **responsável**, que é um dos ocupantes atuais. Nomeia-se com ★ na lista de ocupantes (é um movimento, não pede código). Aparece **em destaque e primeiro** na lista.
  - Quem sai ou é transferido deixa de ser responsável.
  - **Funcionários → «★ Responsáveis»:** um alojamento com ocupantes por linha (os sem responsável primeiro), com telefone e estado da lista semanal. «Nomear» / «Substituir» escolhem só entre quem está hoje no mesmo alojamento; «Retirar» deixa-o sem responsável. Gestor e coordenador (na sua delegação); administrativo só vê.
  - Todos os ocupantes mostram o **telefone**. Sem telefone, aparece a etiqueta «Sem telefone» e alertas no alojamento: «Sem responsável», «Responsável sem telefone», «N ocupantes sem telefone».
  - **Idioma** de cada funcionário: Espanhol, Português ou vazio (= espanhol), escolhido à mão na ficha.
  - **«Pedir lista (WhatsApp)»**:
    - cria um **link único** (7 dias, só desse alojamento; guarda-se só o hash) e abre o WhatsApp (`wa.me`) com a mensagem escrita, que se pode editar;
    - a mensagem vai no idioma do responsável: «Bom dia» ou «Buenos días» antes das 12h, «Boa tarde» ou «Buenas tardes» depois;
    - número sem indicativo: assume 351 (Porto) ou 34 (resto);
    - quem envia é o utilizador, num clique. **Não há envio automático** (exigiria a WhatsApp Business API).
  - **Página do responsável** (`/lista/<código>`, sem login, `public/lista.html` e `lista.js`):
    - mostra só o nome do alojamento e os nomes dos ocupantes, sem telefones;
    - o responsável marca «Está» ou «Ya no está» e escreve nomes novos e um comentário;
    - limite de pedidos por IP.
  - **Correções** (menu, com o n.º por decidir; também na ficha do alojamento). O responsável **só informa**: nada muda até o gestor ou o coordenador decidir.
    - Cada **saída informada**: «Dar saída» ou «Recusar».
    - Cada **pessoa nova**, com decisão obrigatória:
      - **associar** a um funcionário que já existe (sugestões e uma **lista própria** com nome, profissão e «sem alojamento» / «está em X»; o `<datalist>` antigo no Chrome só mostrava «está em…»). Clicar na caixa escolhe logo «Associar a». Se estiver **noutro alojamento**, aparece «X está no alojamento «Y». Deseja transferi-lo?» → «Sim, transferir» e, ao aplicar, uma confirmação final. A transferência é **hoje** (sai de Y e entra aqui no mesmo dia). Sem confirmação o servidor devolve 422 (`needTransfer`); se Y for de outra delegação, o coordenador recebe 403;
      - **criar** um funcionário novo (fica pendente de completar);
      - **recusar**.
    - «Aplicar decisões» só fica ativo com tudo decidido, e o servidor recusa decisões incompletas (422).
    - «Recusar tudo» = nada muda.
    - Fica registado no pedido (`checkins.decision`) e no histórico o que foi **aceite** e o que foi **recusado** («Tratadas recentemente»).
    - Não pede código.
    - **Desfazer logo a seguir** (30/11/2026): depois de aplicar aparece uma barra com «Desfazer» durante 15 minutos (`UNDO_MIN`). Repõe entradas, saídas, transferências, responsável e funcionários criados (guardado em `checkins.decision.undo`); a lista volta a «por decidir». Só quem aplicou ou o gestor; recusa (409) se entretanto alguém mexeu nesses registos.
    - **Histórico → Confirmações**: tabela das listas respondidas (data, alojamento, estado, quem decidiu, o que disse e o que mudou), com filtro por delegação e estado (`GET /api/checkins/historico`). O administrativo vê só esta aba.
    - **Nota nos cartões** «confirmado por responsável · data», em itálico: verde se respondeu esta semana, cinzento nos últimos 30 dias, nada se for mais antiga.
  - **Mensagem** (curta), por exemplo: «Boa tarde, Bruno. Clica no link e confirma quem está contigo no alojamento «X»: [link] — Se o link não abrir, guarda o meu contacto ou copia o link e cola no navegador.» (ou a versão em espanhol).
  - **Página do responsável:** depois de enviar, fica só o agradecimento («¡Gracias!» ou «Obrigado!»). Se reabrir o link antes da decisão, pode corrigir o que enviou.
  - **«Pedir a todos»** (no título de «Listas semanais» no painel, e em «Ações → Pedir listas aos responsáveis» em cada delegação):
    - fila em sequência com os alojamentos ocupados, com responsável e ainda sem pedido esta semana. Uma opção junta também os que receberam e não responderam;
    - os links são todos criados no início (`POST /api/checkins/bulk`), porque o navegador só deixa abrir o WhatsApp logo no clique;
    - cada passo tem a mensagem editável e os botões «Abrir WhatsApp e seguinte», «Copiar» e «Saltar». Os que não têm telefone ficam no fim, com «Copiar e seguinte»;
    - na prática, 10 responsáveis levam cerca de 1 minuto: um clique aqui e o Enviar no WhatsApp;
    - **envio automático**, por agora, não: exigiria a WhatsApp Business Platform (conta Meta verificada, número próprio, modelos aprovados, custo por mensagem). Estimativa de 26/11/2026, segundo fontes não oficiais e a confirmar na tabela da Meta: ~0,014–0,02 € por mensagem de utilidade, ou seja ~2–3 €/mês com uma mensagem por responsável.
  - **Painel → «Listas semanais»** (semana de segunda a domingo): aplicadas, por aplicar, à espera, por pedir e sem responsável, com o botão «Pedir».
  - **Importante:** o link só funciona no telemóvel do responsável **depois de a aplicação estar publicada** (Vercel). Em `localhost` só abre neste computador.
- **Nada com histórico se apaga:**
  - uma casa com ocupantes ou despesas lançadas não pode ser apagada, nem pelo gestor; **inativa-se**. Só se apaga uma casa criada por engano, ainda sem histórico;
  - um funcionário com registos de alojamento também não se apaga.
- **Pinos no mapa:**
  - as coordenadas mantêm-se enquanto a morada não mudar (editar outros campos não mexe no pino nem volta a pesquisar);
  - um pino **colocado à mão nunca é substituído** sem aviso. Se a morada ou o link mudarem, fica onde está e marcado **«Localização por confirmar»**;
  - um pino automático volta a ser procurado se a morada mudar;
  - os pinos importados que não chegaram ao número da porta (só rua ou localidade) também ficam «por confirmar».
- **Alertas:**
  - lotação excedida;
  - contrato a terminar em 60 dias ou menos, ou já terminado;
  - casa ativa vazia;
  - lotação por preencher;
  - sem localização no mapa;
  - localização por confirmar.
- **Funcionários:** lista própria dos alojamentos, sem ligação à calculadora.
  - Guarda-se o mínimo (RGPD): nome, **profissão**, **telefone** e, se útil, empresa/obra.
  - **Pendente** = funcionário **sem delegação** (e sem casa).
    - Todos os coordenadores veem os pendentes, para lhes poderem dar entrada.
    - Ao dar entrada num alojamento, o pendente passa a ter a delegação desse alojamento.
  - **Alojamento próprio** (`own_housing`): a pessoa não precisa de alojamento da empresa. Marca-se na ficha ou no Excel, e sai da lista «sem alojamento». Dar entrada num alojamento desmarca-o.
  - **Por rever** = sem delegação, sem alojamento e sem alojamento próprio. Aparece um alerta no painel e na lista de funcionários, com o filtro «Por rever».
    - Só o gestor muda a delegação de um funcionário, e pode deixá-lo pendente.
  - Sem NIF nem documentos.

## Dados de cada casa

- Nome do piso (único)
- Edifício (opcional): andares do mesmo prédio têm o mesmo edifício
- Código (opcional, único, ex.: AS-001)
- Delegação
- Região
- Morada (endereço escrito)
- Localização (link do Google Maps)
- Aluguer mensal, dia de vencimento da renda (1 a 31) e despesas fixas mensais
- Lotação máxima e n.º de quartos
- Proprietário
- Início e fim do contrato
- Caução (valor + disponível sim/não)
- Ativa sim/não
- Notas

## Excel: modelo padrão (importar e exportar), feito a 26/11/2026

Um ficheiro com as folhas **«Alojamentos»**, **«Funcionários»** e **«Instruções»**.
- Listas de escolha na delegação e nos campos Sim/Não.
- A **exportação** sai no mesmo formato (exporta-se, completa-se e volta a importar-se). Exportar e reimportar sem mudar nada dá «sem alterações» em todas as linhas.
- **Dentro de cada delegação**, no botão **«Ações ▾»** (menu com «Exportar Excel» e «Importar Excel»), ao lado de «Mapa» e «Novo alojamento». Não há página Excel no menu lateral.
  - Cada ficheiro é de **uma delegação**: exporta os alojamentos e os funcionários dessa delegação. Os pendentes, sem delegação, não entram.
  - Ao importar, uma linha sem delegação fica com a da importação. Uma linha de outra delegação, ou de um alojamento ou funcionário que pertence a outra delegação, dá erro.
  - O coordenador só exporta e importa a sua delegação. O administrativo só exporta as delegações que vê, e não importa.
  - Na janela «Importar» há os links «Descarregar os dados atuais» e «Modelo vazio».
- Código: `src/server/excel.js`, rotas `/api/excel/modelo`, `/api/excel/exportar`, `/api/excel/previsualizar` e `/api/excel/importar`. Testes em `test/excel.test.js`.

**Folha «Alojamentos»**

| Col. | Campo |
|---|---|
| A | Nome do piso* |
| B | Delegação* |
| C | Região |
| D | Morada |
| E | Localização (link) |
| F | Aluguer |
| G | Despesas fixas |
| H | Lotação |
| I | Quartos |
| J | Proprietário |
| K | Início do contrato |
| L | Fim do contrato |
| M | Caução |
| N | Caução disponível |
| O | Ativa |
| P | Notas |
| Q | Código |
| R | Dia de vencimento |
| S | Edifício |

**Folha «Funcionários»** (só dados da pessoa: as entradas nas casas fazem-se na aplicação)

| Col. | Campo |
|---|---|
| A | Nome* |
| B | Profissão |
| C | Telefone |
| D | Delegação (Astúrias, Catalunha, Porto ou **Pendente**) |
| E | Empresa / obra |
| F | Alojamento próprio (Sim/Não) |

**Regras da importação**
- **Pré-visualização obrigatória**, com o resultado de cada linha e o seu número no Excel: nova, preenche vazios, sem alterações, erro ou possível duplicado.
  - Ao gravar, o servidor volta a ler e a validar tudo; nunca confia na pré-visualização.
  - Só se gravam as linhas válidas. As linhas com erro ficam de fora e aparecem listadas.
- **Formato (erros fatais):**
  - o ficheiro não é um .xlsx;
  - falta a folha;
  - falta uma coluna obrigatória;
  - mais de 2000 linhas.
- **Avisos de formato:** colunas em falta ou que não fazem parte do modelo. As colunas reconhecem-se pelo nome, por isso a ordem pode mudar.
- **Erros por linha:**
  - campo obrigatório vazio;
  - número, inteiro ou data inválidos (aceita dd/mm/aaaa, datas do Excel e «1.250,50»);
  - delegação desconhecida (aceita também AST, CAT e POR);
  - Sim/Não inválido;
  - link que não é https;
  - fim do contrato antes do início;
  - nome ou código repetido no ficheiro;
  - código de uma casa com o nome de outra;
  - célula com erro do Excel.
- **Avisos por linha:**
  - lotação 0 («deixe vazio se não souber»);
  - aluguer 0;
  - telefone com letras;
  - diferenças entre o Excel e a aplicação («mantém-se …»).
- **Casas:**
  - reconhecem-se pelo **código** ou, sem código, pelo **nome do piso**. A comparação mantém os algarismos (AS-001 ≠ AS-002, Calle Mayor 7 ≠ 11);
  - se a casa já existir, **só se preenchem os campos vazios**. Nunca se apaga nem substitui, e a delegação e Sim/Não nunca mudam.
- **Funcionários:**
  - reconhecem-se pelo nome (`src/server/names.js`): igual, ou parecido com todas as palavras a bater (fica a nota «nome parecido»);
  - quando falta uma palavra ou há vários candidatos, a linha é um **possível duplicado** e não entra;
  - sem delegação, ficam pendentes (gestor) ou na delegação do coordenador.
- **Coordenadores:**
  - só importam a sua delegação: outra delegação dá erro, e a delegação em branco passa a ser a sua;
  - preencher casas que já existem pede o **código do gestor**.
- Tudo fica no histórico com «(importação Excel)».

## Ecrãs

1. **Painel geral** (gestor e administrativo de todas as delegações). Cartões de resumo: **Alojamentos** (ativos, inativos, por confirmar), Ocupação, Camas livres, Custo mensal, Custo por pessoa. Cartões por delegação com o total de alojamentos.
   Detalhe:
   - um card por delegação: casas, ocupadas/lotação, livres, custo mensal, custo por pessoa, alertas;
   - totais gerais e lista de alertas.
2. **Delegação:**
   - números da delegação e lista de casas, com filtros por região, estado (ativa ou inativa) e ocupação (livres, cheias, acima da lotação, vazias);
   - cada coordenador entra diretamente aqui.
3. **Ficha da casa:**
   - números e alertas;
   - ocupantes de hoje, com «Dar entrada» e, em cada pessoa, «Saída» e «Transferir» (a mesma janela, com um seletor para trocar). Na transferência:
     - escolhe-se primeiro a **região/zona** (começa na da casa atual) e depois a casa;
     - aparecem primeiro as casas **com camas livres** (as com mais camas primeiro), com ocupação e camas livres;
     - abaixo, secções que se expandem: «Cheias ou acima da lotação» e «Lotação desconhecida»;
     - a lógica de escolha está em `public/transfer.js`, testada em `test/transfer.test.js`;
   - dados da casa, com edição e «Ver no mapa»;
   - custos por mês, com acertos;
   - histórico de entradas e saídas, e histórico de edições.
4. **Funcionários:** filtros «Todos · Sem alojamento · Alojamento próprio · Por rever». Lista com nome, profissão, telefone (clicável), delegação («Pendente» se não tiver) e casa atual.
   - Pesquisa por nome, profissão ou telefone.
   - Filtros por **delegação** (incluindo «Pendentes») e **profissão**, e «Sem casa».
5. **Histórico de edições.**
6. **Excel:** descarregar o modelo, exportar, importar com pré-visualização (ver acima).
7. **Utilizadores** (gestor): criar, editar e desativar contas; perfil e delegação; palavra-passe temporária.

## Visual: decidido e feito em 26/11/2026

- **Mais clean:** visual moderno (mais espaço, cantos arredondados, sombras suaves, ícones, menu lateral) e **menos informação à vista**. Os detalhes aparecem ao clicar.
- **Tema claro, escuro ou automático**, com um botão para alternar. A escolha fica guardada no navegador.
- **Casas em cards ou em lista**, com um botão para alternar.
- **Mapa geral com todas as casas** em pinos (OpenStreetMap com Leaflet, sem conta nem chave):
  - pino colocado **automaticamente pela morada** (pesquisa no OpenStreetMap/Nominatim) e ajustável arrastando-o no mapa;
  - só a morada da casa sai para o serviço de pesquisa, nunca nomes de pessoas.
- **Cores pela ocupação** (nos pinos e nos cards): verde = camas livres, amarelo = cheia, vermelho = acima da lotação, cinzento = vazia ou inativa.
- **Mapa geral:**
  - o pino mostra a sigla da delegação (**AST** Astúrias, **CAT** Catalunha, **POR** Porto);
  - o popup mostra nome, delegação, região, ocupação, camas livres, custo mensal, custo por pessoa e o botão «Abrir ficha»;
  - filtros por delegação, região, estado (ativa ou inativa) e ocupação.
- **Localização:**
  - latitude e longitude guardadas na BD;
  - ao criar ou editar uma casa, procura logo a morada;
  - se falhar, o pino coloca-se à mão;
  - a ficha da casa tem o **mini-mapa sempre visível no topo**, com «Editar localização» (arrastar, clicar ou «Procurar pela morada»).
- **Alerta «Sem localização no mapa»** para casas ativas sem pino.
- **Pinos agrupados** (Leaflet.markercluster 1.5.3, copiado em `public/vendor/markercluster/`):
  - casas próximas juntam-se num círculo com o número;
  - o anel do círculo divide-se pelas cores das casas do grupo (verde, amarelo, vermelho, cinzento);
  - ao clicar, o mapa aproxima-se e abre **ao lado a lista das casas do grupo** (ocupação, €/pessoa, «Ficha»);
  - clicar numa casa da lista leva o mapa até ao pino e abre o popup;
  - casas no mesmo prédio abrem em leque.
- **Edifícios:**
  - casas com o mesmo «Edifício» (mesma delegação, sem distinguir maiúsculas) são **andares** de um prédio. Cada andar continua a ser uma casa à parte, com renda, lotação e ocupantes próprios;
  - no mapa ficam **num só pino** (quadrado, com a sigla e o número de andares). O popup mostra a ocupação e o custo totais e a lista dos andares com link para cada ficha;
  - mudar o pino de um andar **move o edifício todo**;
  - o coordenador precisa do código sempre que o **edifício** já tenha pino, mesmo que o andar a partir do qual muda ainda não o tivesse. Isto fecha o caminho «criar um andar novo e pôr-lhe o primeiro pino». Confirmar no mesmo sítio não pede código;
  - **cada andar afetado** fica com o seu registo no histórico («… alterado a partir de «andar»», com a nota de autorização);
  - um andar novo, ou uma casa que passa a ter o edifício, **herda o pino** do edifício sem mexer nos outros;
  - agrupar casas num edifício só com confirmação de que são o mesmo prédio. A Calle Real (AS-001 a AS-003) **não** está agrupada.
  - a ficha mostra o edifício e os links para os outros andares;
  - **nas listas da delegação** (cards e lista), os andares aparecem juntos num **cartão do edifício**, com a ocupação, a lotação e o custo somados e cada andar por baixo (ocupação, camas livres, link para a ficha). Na vista em lista: uma linha do edifício e os andares indentados.
  - Exemplo: CT-005 a CT-008 = «C/ VALLÉS 6, LLEIDA».
- **Filtros do mapa:**
  - **não se guardam entre visitas**: ao abrir a aplicação, o mapa mostra sempre todas as casas ativas;
  - quando há filtros ativos, aparece um aviso com quantas casas estão escondidas e o botão «Mostrar todas»;
  - o coordenador vê um aviso de que só vê a sua delegação.
- **Grupos de pinos:** mostram o número de casas e a **sigla da delegação** (ex.: «8 CAT»), para se distinguirem mesmo quando estão todos cinzentos (vazios).
- **«Confirmar localização»** na ficha, quando o pino está por confirmar. Não pede código, porque o pino não muda de sítio.

## Movimento (animações)

- Discreto e sem repetir: o conteúdo **só entra com animação quando se muda de página** (subida e opacidade curtas, cartões em cascata, barras de ocupação a crescer).
- Redesenhar a mesma página (depois de guardar, mudar o tema…) **não** volta a animar.
- Também animam a abertura de janelas, do menu «Ações» e as mensagens de confirmação (só a primeira vez).
- Desligado para quem tem «reduzir movimento» ativo no sistema (`prefers-reduced-motion`).

## Contrato: importar ao criar e ficheiro guardado (17/12/2026)

- **Novo alojamento → «Importar contrato (PDF ou foto)»**: a aplicação lê o contrato por IA (`src/server/contrato.js`) e **sugere** proprietário, aluguer mensal, caução, morada, início e fim do contrato. O **nome do alojamento nunca é sugerido**: escolhe-o sempre quem cria.
- As sugestões ficam **a amarelo** com o excerto do contrato em que se basearam. Cada uma tem de ser **confirmada (✓) ou corrigida** (escrever no campo conta como corrigir); enquanto houver alguma por confirmar, o alojamento não é criado.
- O **ficheiro fica guardado** com o alojamento (tabela `house_files`, na BD; máx. 3 MB; fotografias reduzidas no browser para JPEG de 2000 px). Nada se apaga: anexar outro fica como versão nova e as anteriores continuam acessíveis. Na ficha (Dados): «Contrato (ficheiro)» e «Anexar / Substituir contrato».
- Quem vê o alojamento vê o contrato (o diretor também, só consulta); anexar segue as regras de alterar alojamentos. Fica no histórico.
- **Ligar a leitura automática:** no Vercel (Production), `ANTHROPIC_API_KEY` (Claude, `claude-opus-5-5`) ou `OPENAI_API_KEY` (OpenAI, Responses API; modelo `OPENAI_MODEL` ou `gpt-6.2-sol`, com `gpt-5.5` de reserva). Se houver as duas, usa a da Anthropic. **Desligada desde 17/12/2026 (decisão do Bruno): por agora o contrato é só anexado.** Para religar: `ALOJ_CONTRATO_IA=on` no Vercel, além da chave. A 17/12 a leitura com a OpenAI falhou (causa por apurar: provavelmente créditos ou acesso ao modelo). Sem nenhuma, o botão passa a «Anexar contrato» (só guarda o ficheiro, sem sugestões). Limite: 30 leituras por utilizador por hora.
- RGPD: o contrato (com dados do senhorio) é enviado ao fornecedor (OpenAI ou Anthropic) para ser lido; na OpenAI vai com `store: false`.
- Rotas: `POST /api/contrato/ler` (sugestões, não grava), `POST /api/houses/:id/contrato` (guarda), `GET /api/ficheiros/:id` (abre).

## Fica para depois

- Permissões finas por utilizador.
- Importar o património de um alojamento por Excel.

## Técnico

- Node ≥ 20, sem framework. O servidor está em `src/server/` e a página em `public/` (JavaScript simples, sem `innerHTML`).
- Base de dados libSQL: ficheiro local em `data/alojamentos.sqlite`, ou Turso em produção (`ALOJ_DB_URL` + `ALOJ_DB_TOKEN`).
- Alojamento no Vercel: `api/index.js` serve todas as rotas `/api/*`, e `public/` é estático.
- **Segurança:**
  - palavras-passe com scrypt;
  - sessão em cookie HttpOnly;
  - CSRF;
  - limite de tentativas de login;
  - CSP só `'self'`, que tem de ser alargada com cuidado para os mosaicos do mapa e a pesquisa de moradas;
  - todas as leituras e escritas filtradas pela delegação do utilizador **no servidor**.
- Testes: `npm test`, com os testes em `test/`.

### Comandos

- `npm start`: arranca em http://localhost:3100.
- `npm run seed:demo -- --reset`: apaga a BD local e cria **dados de teste fictícios** (13 casas, 36 funcionários).
- `node scripts/import-houses.js <ficheiro.json> [--substituir] [--sem-mapa]`: importa casas reais de um JSON preparado.
  - Os ficheiros ficam em `data/import/`, fora do git.
  - `--substituir` apaga primeiro os dados de teste dessa delegação. Só funciona na BD local.
  - Procura os pinos no OpenStreetMap; os que ficam ao nível da rua ou da localidade ficam «por confirmar».
- `node scripts/import-workers.js <ficheiro.md> [--simular] [--comparar-com=asturias,catalunha] [--duvidas=criar]`: importa a lista de funcionários (tabela Markdown: nome | profissão | telefone).
  - **Nunca repete:**
    - compara primeiro os nomes iguais (sem acentos);
    - depois os parecidos (uma letra trocada, apelidos a mais, ordem diferente), sempre o par mais semelhante primeiro;
    - quem já existe recebe o nome da lista, a profissão e o telefone, e mantém a casa e a delegação.
  - Os outros são criados como **pendentes**.
  - **Correr sempre primeiro com `--simular` e rever o relatório.**
- `node scripts/import-stays-by-name.js <ficheiro.json> [--simular]`: dá entrada a funcionários **já existentes** a partir de uma lista «nome → alojamento» de outra origem.
  - Os nomes comparam-se com `src/server/names.js`, o mesmo módulo de `import-workers.js`.
  - Só associa sem ambiguidade. Pseudónimos confirmados à mão vão em `aliases`.
  - Não cria pessoas nem casas. Não mexe em quem já está alojado.
  - A data de entrada é a do registo da origem.
  - Pode correr-se de novo sem repetir nada.
- `node scripts/import-occupants.js <ficheiro.json>`: dá entrada a funcionários nas casas, identificadas pelo código.
  - Reutiliza funcionários com o mesmo nome.
  - Ignora quem já está alojado.
- `ALOJ_PASSWORD=... npm run user:create -- <email> "<nome>" <gestor|coordenador|administrativo> [delegação]`: cria um utilizador ou repõe a palavra-passe (administrativo sem delegação = vê todas).

## Estado (26/11/2026)

- **Feito:**
  - painel, delegações, ficha da casa (com separadores Ocupantes, Custos, Dados e Histórico);
  - entradas, saídas e transferências com motivo, acertos de despesas, funcionários, histórico de edições;
  - perfis gestor/coordenador e dados de teste;
  - visual novo (menu lateral, tema claro/escuro/auto, cards ou lista, formulários em janelas);
  - mapa geral e mapa da casa: pino pela morada, pelo link do Google Maps ou arrastado à mão (este manda sempre).

  - reforço de segurança: sem código por omissão, correções de movimentos com código, nada com histórico se apaga, pinos manuais protegidos;
  - campos Código e Dia de vencimento;
  - pinos agrupados no mapa.

  42 testes a passar.
- **Dados reais** (Astúrias, Catalunha, Porto, hotéis, quartos): o estado das importações e o que falta confirmar estão em `data/import/ESTADO-DADOS.md`. Esse ficheiro **fica fora do git**, porque tem nomes de pessoas (RGPD). Lê-lo antes de mexer em dados reais.
- **Publicado** a 27/11/2026: GitHub `BrunoFonsat/fonsat-alojamentos` (`main` → deploy automático no Vercel), https://fonsat-alojamentos.vercel.app, função em `fra1`, BD no Turso (UE). `vercel.json` encaminha `/api/*` e `/lista/<token>`. Os dados que valem são os do Turso; `data/alojamentos.sqlite` deixou de ser atualizado. O `.env` local (fora do git) tem `ALOJ_DB_URL`/`ALOJ_DB_TOKEN` para scripts.
- O Leaflet 1.9.4 está copiado em `public/vendor/leaflet/` (a CSP só permite scripts do próprio site). Para o atualizar, voltar a copiá-lo de `node_modules/leaflet/dist/`.
- O repositório **não** pode ter nomes, telefones ou outros dados de pessoas reais: os testes usam nomes fictícios e os dados reais ficam em `data/` (no `.gitignore`).

## Como trabalhar neste projeto

- **Fazer perguntas antes de construir** funcionalidades novas, até ter a informação necessária. Não criar páginas provisórias com base em suposições.
- Responder em português de Portugal.
- **Intenção do projeto** (porque existe, que riscos se querem apanhar): `intent.md`. Cada página de alertas da frota tem a faixa «Porque importa» (`FV_RISK` em `public/app.js`), recolhida por omissão: abre com «Mostrar» e volta a recolher ao mudar de secção.
- **Combustível › Alertas** organizado por motivo (opção A, 17/12/2026): secções recolhidas «Não coincide com o escritório», «Centralina não deteta», «Pago sem abastecimento», «Litros a mais», «Acima do depósito», «Combustível diferente» (`fuSec`, colunas alinhadas, só as que têm ocorrências; um abastecimento com 2 motivos aparece nas 2). Exportar PDF, Importar combustível e Importar controlo de frota juntos no botão **«Ações»** (`fuActions`). Nas tabelas o cartão mostra só o nome (FONSECAxx ou a matrícula), sem tipo nem final do número. Alertas e Viagens sem motorista em grelha (`.fvcol-n`, `.fvgsum`).
- **Combustível › Alertas: ℹ e €** (18/12/2026, opções C + B): cada secção tem «ℹ» no título (o que pode significar, o que verificar, de onde vem o valor; nunca acusa: «um alerta é uma diferença entre fontes, não uma prova») e um valor na linha da secção; cada linha tem coluna € e «ℹ» com as pistas desse caso (`INFO`, `hints`, `withInfo` em `fuelPane`). Valores **só do extrato**: «pago sem abastecimento» = valor pago (exato, «em risco»); «litros a mais» e «acima do depósito» = ≈ litros em excesso × preço/L do próprio talão (`fuelAmount` = valor sem AdBlue); «combustível diferente», «escritório» e «centralina» = valor pago envolvido («envolve», não é perda). Linhas sem montante no extrato (`noAmount`) mostram «—» e ficam fora do total. Pistas do servidor para «pago sem abastecimento»: `near` (abastecimento da centralina da mesma viatura até 24 h, fora da janela) e `other` (outra viatura à mesma hora com litros parecidos, mesmo critério das sugestões); `sensors[].cardEur`; `params.sensorPct`. Nas tabelas o motivo usa o nome curto (o completo no `title`).
- **Fora de horas por janelas** (17/12/2026, opção A): `fora_horas.params.windows = [{ name, days: [1..7 = Seg..Dom], from, to }]`; editor em Configurações › Alertas (`winEditor`: nome, 7 botões de dia, das → às, ✕, «+ Adicionar alerta»). `offWindows()` em `alertas.js`: hora de Espanha, conta o início da viagem, a janela que passa da meia-noite pertence ao dia em que começa, «até 00:00» = meia-noite, início = fim = dia inteiro; janelas podem sobrepor-se (a viagem conta em cada uma). Config antiga (das/às + fins de semana) convertida por `legacyWindows`. Resumo devolve `offW` por viatura ([n, km] por janela) e `offTrips` (até 3000, mais recentes, com `w` = janelas). Em Alertas há um bloco por janela; clicar na viatura abre só as viagens dela nessa janela (motorista, moradas curtas `shortAddr`, botão Rota).
- **Fronteiras** (`#/rastreioviaturas/fronteiras`, 17/12/2026): viagens da Cartrack em que o país de partida ≠ chegada (`countryOf` pela última parte da morada: PT, ES, FR, AD ou o nome de outro país; «Location Error» = desconhecido). `GET /api/frota/fronteiras` (só BD, gestores; viagens pelos ids `x` do resumo diário). Ecrã inspirado no esboço do utilizador: 6 cartões (travessias, viaturas, condutores + sem cartão, fora de Portugal e Espanha = por verificar, km, combustível ≈ = km × L/100 km da viatura e ≈ € pelo preço médio dos extratos + abastecido no destino = cartão dessa viatura no país de chegada até 48 h ou até nova travessia), faixas vermelhas para viagens fora de PT/ES (até 3, «Ver rota»), mapa com a rota real de cada viagem (`GET /api/frota/fronteiras/rotas?ids=` até 40: copia os pontos `pts:` em falta com orçamento de 20 s, devolve `pending` que o cliente volta a pedir em lotes de 20; ≈400 pontos por rota; só se desenham as rotas já carregadas, com nota de progresso; vermelho fora de PT/ES), «Passagens por fronteira» (Todos + PT⇄ES, ES⇄FR, ES⇄AD sempre, com 0 a cinzento; `mem.fxSel`; «Trocar sentido») e «Últimas viagens» (15, «Ver todas»; dia da semana, percurso, duração, km, ≈ L, Rota). Sem autorizações (não há esses dados).
- **Períodos longos (até 12 meses) — resumo diário `fleet_day`** (17/12/2026, opção A): uma linha por dia UTC e viatura (JSON: km, segundos, viagens, pico, bruscas, sem motorista, `st` = [id, dia da semana e minuto em hora de Espanha, km, início] para «fora de horas» com qualquer janela, `drv` por motorista, `x` = ids das viagens que mudam de país). Feita por `ensureDays` quando o dia tem viagens copiadas e refeita se a cópia desse dia ou do seguinte for mais recente (marca `fleet_sync` kind `agg`); agrupa pela hora de início (a Cartrack devolve às vezes, na cópia de um dia, viagens do anterior). `periodAggs`: dias UTC inteiros pelo resumo, as pontas do período pelas viagens. `fleetSummary` e `fleetBorders` usam isto; listas «sem motorista» (SQL, mais recentes, até 3000) e «fora de horas» (ids do resumo). Conferido contra o cálculo antigo (novembro): mesmas viagens, sem motorista e fora de horas; só arredondamento de 0,1 km. Comparação «vs mês anterior» não aparece em períodos > 32 dias que não sejam um mês inteiro. Combustível aceita até 12 meses. **Primeira vez num período longo:** as viagens em falta copiam-se aos poucos (~1 s/dia, 20 s por pedido) e os abastecimentos da centralina ~20 s/dia só com a página aberta.
- **Alertas da frota:** cada tipo (combustível, quilometragem, paradas…) aparece **recolhido por defeito**, mesmo com alertas; abre ao clicar e mantém-se aberto na atualização automática (`editing()` espera por `details.fvalert[open]`); recolhe de novo ao mudar de secção. **Cartrack indisponível na importação do controlo de frota:** importa na mesma, com aviso «Motivo: …» (mensagens de `netFail`/`httpFail` em `cartrack.js`) e sem pré-marcar o que só a folha indica.
- Usar dados fictícios em testes. Com dados reais de pessoas, guardar o mínimo necessário (RGPD).
- **Mapa operacional** (`#/mapa`, 17/12/2026, opção A escolhida pelo utilizador): título com selo «Cartrack ao vivo · hora»; linha de filtros (delegação, região, «Limpar filtros»); três cartões com interruptor, recolhidos ao entrar (setinha ▾ abre os filtros de cada um; `mem.mapOpen`, mantém-se aberto ao mudar filtros) — Viaturas (só master: pesquisa matrícula/modelo/cor + estado `mem.fleetSt`), Alojamentos (pesquisa nome/morada `mem.mapHq` sem redesenhar a página, Ativos, Ocupação) e Postos Cepsa / Moeve (`public/postos-moeve.json`, 1 396 postos das listas oficiais (DGEG em Portugal: 240; Geoportal de Gasolineras em Espanha: 1 156, sem Canárias) tirados em 18/12/2026 com `node scripts/atualizar-postos.js` (a lista do OpenStreetMap tinha postos de outras marcas); atualizar à mão). Ao entrar no mapa liga-se tudo; o botão «Viaturas» do Painel (`mem.mapOnly = 'v'`) abre só as viaturas. Sem delegação escolhida abre na Península inteira (`IBERIA`). Mapa claro nos dois temas (`.leaflet-container.soft`, sem inverter; o mapa das Fronteiras usa o mesmo) e mar azul claro pelo filtro SVG `#mapsea` (feColorMatrix que só puxa o azul do que já é azulado). Ecrã inteiro e «Legenda» por cima do mapa. Em todos os mapas (`makeMap`): dois dedos no touchpad movem o mapa; a pinça (wheel com Ctrl) e a roda do rato (deltaY inteiro ≥ 50 sem deltaX) fazem zoom.
- **Painel: variação face ao período anterior** (18/12/2026): `fvCompare` compara com o período anterior do mesmo tamanho — até um mês: o mesmo troço do mês anterior; N meses fechados: os N meses antes (rótulo «vs ago.–set.»); «Este ano»: o mesmo troço do ano passado; outros: o mesmo número de dias antes. Sem dias todos copiados no período anterior não mostra nada. «Viaturas em uso» a verde quando sobe e a vermelho quando desce (os outros cartões como estavam).
- **Período e informação em falta no rastreio** (18/12/2026; aviso discreto: etiqueta «⚠ Falta extrato de <mês>» na barra de topo que abre ao clicar): ao abrir o rastreio (vindo de fora dele) o período volta a «Este mês». O combustível **já não mostra o último extrato** quando o período não tem extrato; em vez disso, aviso «Falta informação de <mês>» no topo (`.fvmiss`, `fvMissing()`, a partir de `stmtMonths` do `GET /api/frota/combustivel`) com «Importar extrato» e «Ver <último mês> (último extrato)». Respostas lentas de outro período (ex.: «Este ano» na primeira cópia) não substituem o período atual: `fvKeyNow()`, `fvNow()`, `fuNow()` — usar estes em vez de `fvCache?.data` / `fuCache?.data`. Quilometragem não depende do período (janelas até hoje) e diz isso.
- **Condutores** (18/12/2026; a secção «Motoristas» do rastreio passou a «Condutores», mesma rota `#/rastreioviaturas/motoristas`, master e gestores): abas **Condução** (o ranking de antes), **Condutores** e **Chaves de identificação** (`mem.cdTab`). `src/server/condutores.js`: `GET /api/frota/condutores` copia da Cartrack `/drivers` e `/drivers/tags` (100 por página — a Cartrack recusa 500) se a cópia tiver mais de 6 h ou com `refresh=1`, e o histórico de cada chave (`/drivers/tags/{id}/history`) só das chaves que mudaram, com orçamento de 15 s (no pedido de uma cópia completa o histórico fica para o pedido seguinte; o cliente volta a pedir enquanto `histPending`). Tabelas `fleet_drivers` (só nome, estado, grupos, telemóvel, n.º e validade da licença, miniatura — sem email, RGPD), `fleet_tags`, `fleet_tag_history`. Fotos: o servidor não tem biblioteca de imagens; o navegador pede a original (`GET …/:id/foto-cartrack`), reduz a JPEG 128 px e grava (`POST …/:id/foto`, ≤ 60 KB, só se a foto da Cartrack não mudou). «N.º interno» = descrição da chave na Cartrack («n.º» só quando é número). Ficha do condutor: chaves atribuídas, perdidas e histórico.
- **Mapa:** seta do sentido da marcha em todas as viaturas com direção conhecida (verde a andar, cinzenta parada); botão ⇱/⇲ no canto do mapa esconde topo e lateral (`body.mapfull`, `mem.mapFull`, volta a falso ao entrar no mapa).
