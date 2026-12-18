# Intenção do projeto · Fonsat Alojamentos e Frota

Este documento explica **porque** a aplicação existe e **que problemas resolve**. O detalhe de **como** funciona (regras, ecrãs, rotas, tabelas) está no `CLAUDE.md`. Quando houver dúvida sobre o que construir, a pergunta é sempre: *isto ajuda a responder às perguntas abaixo?*

---

## 1. Para que serve

A Fonsat cede mão de obra especializada à construção em Portugal e Espanha (delegações Astúrias, Catalunha e Porto). Para isso tem duas despesas grandes e difíceis de controlar à distância:

1. **Alojamentos** para os funcionários deslocados (casas, andares, quartos, hotéis).
2. **Viaturas e combustível** usados pelas equipas.

As duas têm o mesmo problema de fundo: a informação está espalhada (folhas de Excel do escritório, mensagens, extratos do fornecedor, plataforma da Cartrack) e **ninguém consegue cruzá-la a tempo**. A aplicação junta essas fontes num só sítio e **cruza-as**, para que as diferenças apareçam sozinhas.

> Objetivo central: **saber o que se passa, quanto custa e onde há risco, sem depender de alguém se lembrar de avisar.**

---

## 2. Alojamentos: o problema principal

### Perguntas a que tem de responder (em tempo real, ou pelo menos todas as semanas)

| Pergunta | Onde se responde |
|---|---|
| **Quem entrou e quem saiu?** Desde quando e porquê? | Entradas, saídas e transferências, sempre com data e motivo; histórico. |
| **Que camas tenho livres?** Em que alojamento e em que quarto? | Lotação, ocupação e camas livres por alojamento, delegação e quarto; mapa com cores. |
| **Quanto me custa por mês?** Por alojamento, por delegação e no total. | Custo mensal = aluguer + despesas (com acertos). |
| **Quanto custa cada funcionário?** | Custo por pessoa = custo mensal ÷ pessoas alojadas hoje. |
| **Que património tenho em cada alojamento?** | Património (camas, eletrodomésticos…), investimentos e carências, com histórico. |
| **Que contratos terminam e que cauções tenho?** | Datas de contrato, alertas a 60 dias, cauções. |

### Como se garante que a informação é verdadeira

- **Lista semanal do responsável:** cada alojamento tem um responsável (um dos ocupantes), que confirma por um link no telemóvel quem lá está. O responsável **só informa**; o gestor ou coordenador decide.
- **Nada com histórico se apaga:** inativa-se. Cada alteração fica registada (quem, quando, antes e depois).
- **«Por confirmar» em vez de adivinhar:** se não se sabe a lotação ou a ocupação, a app diz isso em vez de mostrar camas livres que podem não existir.
- **Sem duplicados:** pessoas reconhecem-se pelo nome com tolerância a gralhas e apelidos em falta; na dúvida, pergunta-se.

### Quem vê o quê

- **Gestor e master:** tudo. **Coordenador:** a sua delegação. **Administrativo:** altera como o coordenador, sem histórico.
- **Diretor:** só consulta, com a informação mínima sobre pessoas (RGPD), centrado em custos, ocupação e património.

---

## 2b. Manutenção dos alojamentos: problemas que não se perdem

*(Publicado a 18/12/2026.)*

### O problema

Os alojamentos estão longe do escritório. Uma torneira a pingar, um esquentador com cheiro a gás ou chaves que faltam são contados por mensagem a alguém, e depois ninguém sabe se foi resolvido, quanto custou nem há quanto tempo está por resolver. As vistorias eram feitas em papel (folha «Revisión de alojamiento» das Astúrias), sem fotos e sem ligação aos avisos anteriores.

### Perguntas a que tem de responder

| Pergunta | Onde se responde |
|---|---|
| **Que problemas estão por resolver, e onde?** Quais são urgentes ou estão fora do prazo? | Menu «Manutenção»: pendências com data, prioridade, prazo e estado, numa linha cada; número no menu (vermelho se houver atrasos). |
| **Quanto tempo demoramos a resolver?** | Tempo médio de resolução (da ocorrência à resolução). |
| **Quanto gastamos em manutenção?** | Valor gasto por pendência tratada, somado por período e delegação. |
| **O alojamento está em bom estado?** | Vistoria com checklist (segurança, divisões, serviços, chaves), fotos e assinatura; relatório em PDF. |
| **O que o funcionário avisou foi mesmo resolvido?** | A vistoria seguinte mostra cada pendência aberta e obriga a dizer «Resolvida» ou «Ainda não». |

### Como se garante que a informação é verdadeira

- **Quem lá vive avisa:** no link semanal o responsável pode descrever um problema e tirar foto; vira logo pendência.
- **Cruzar avisos e vistorias:** quem faz a vistoria vê os avisos por resolver e confirma no local. Cada «Mal», chave em falta ou problema escrito passa a pendência.
- **Nada se trata sem dizer como:** marcar como tratada pede a data, o valor e o que foi feito; tudo fica no histórico.
- **O estado geral não se escolhe à sorte:** é automático; «Tudo bem» só sem nenhum problema marcado.
- **Assinatura obrigatória** do supervisor na vistoria.
- **Ocupantes:** a vistoria vem com o número de pessoas registadas hoje; se quem conta no local vir outro número, aparece um aviso para corrigir as entradas/saídas (só na vistoria, não no alojamento; decisão de 18/12/2026).

### Pensado para o telemóvel e o tablet

A vistoria faz-se no local, de pé, muitas vezes com uma mão. Por isso é **passo a passo** (um ecrã por secção, com barra de progresso), com botões grandes, «Tudo bem nesta secção» para avançar depressa, resumo final com o que falta, **assinatura em ecrã cheio** e **rascunho guardado no aparelho** (se a página fechar ou faltar rede, continua onde estava). Em português ou espanhol. Na lista de Manutenção, os filtros cabem numa só fila e cada pendência ocupa uma linha, com o texto completo ao abrir.

---

## 3. Viaturas e combustível: prevenir roubos e uso indevido

### O problema

O combustível é pago com cartões de empresa. Sem cruzar dados, ninguém sabe se o que se paga entrou mesmo no depósito da viatura certa. Os casos que queremos apanhar:

| Risco | Exemplo | Como a app deteta |
|---|---|---|
| **Cartão que abastece outro carro** | Cartão da carrinha usado no carro particular de alguém. | O extrato diz que se pagou combustível, mas a centralina Cartrack dessa viatura não detetou nenhum abastecimento à mesma hora (±3 h): «pago sem abastecimento detetado na viatura». |
| **Litros a mais** | Pagou 60 L, entraram 35 L no depósito. | Extrato vs. centralina: mais de 15 % e mais de 3 L acima do detetado; ou mais litros do que o depósito leva. |
| **Combustível errado** | Gasolina paga para uma viatura a gasóleo. | Combustível habitual da viatura (configurado ou aprendido pelos extratos). |
| **Cartão em mais de um carro sem avisar** | O mesmo cartão aparece em viaturas diferentes. | Associação cartão → viatura com histórico por data; sugestões pela Cartrack; alerta quando os abastecimentos coincidem com outra viatura. |
| **Cartão que desaparece e ninguém sabe** | Cartão perdido ou levado continua a ser usado. | Cartões com abastecimentos sem viatura associada («Por associar»); cartões que não estão no controlo do escritório. |
| **Informação falsa ou errada do escritório** | O controlo de frota diz que o cartão está na viatura A, mas os abastecimentos batem com a viatura B. | Importar o «controlo de frota» do escritório e comparar com a app: «não coincide com a informação do escritório»; PDF com as diferenças. |
| **Centralina avariada ou desligada** | Sensor de combustível que não deteta nada. | «Centralina não deteta abastecimentos» (menos de 30 % detetados); essas viaturas não geram falsos alertas. |

> **Agora conseguimos cruzar as três fontes: Cartrack (o que a viatura fez), extratos de combustível (o que se pagou) e controlo do escritório (o que se diz).** Quando as três batem, está tudo bem. Quando não batem, é aí que se olha.

### Outros riscos da frota

| Página | Porque importa |
|---|---|
| **Viagens sem motorista identificado** | Multas, portagens e coimas sem saber a quem imputar; acidentes sem condutor identificado (seguro, responsabilidade); uso fora do horário, passeios sem autorização; condução por quem não está autorizado. |
| **Velocidade (Motoristas)** | Multas e pontos na carta; risco de acidente; mais consumo e desgaste; imagem da empresa. |
| **Quilometragem** | Uso particular; excesso de km nos contratos de aluguer (custo no fim); manutenção antecipada. |
| **Paradas / sem sinal** | Viatura a pagar aluguer e seguro sem trabalhar; centralina desligada para esconder uso; furto ou avaria não comunicada. |
| **Consumo L/100 km** | Consumo muito acima do normal pode ser combustível desviado, condução agressiva ou avaria. |

Cada uma destas páginas mostra no topo uma faixa **«Porque importa»** (recolhida; abre com «Mostrar») com estes riscos, para quem trata o alerta perceber o que está em jogo.

### Fontes de dados

- **Cartrack** (API da frota): posição, viagens, motorista (cartão de condutor), velocidade, abastecimentos detetados pela centralina. A cópia dos dados é feita ao abrir o rastreio (decisão: **sem tarefa automática**).
- **Extratos de combustível** (Cepsa/Moeve, Excel): importados à mão no botão «Importar combustível»; reimportar não duplica.
- **Controlo de frota do escritório** (Excel «CONTROLE FROTA TARJETA»): importado pelo master; diz que cartão está em que viatura. Serve para comparar, não para mandar: a app associa automaticamente só o que coincide com o que ela própria deteta (e as viaturas de funcionários, sem rastreio), e lista o resto.

### Tipos de cartão de combustível

- **Com matrícula:** o cartão é da própria viatura.
- **Genérico** (FONSECAxx): roda entre viaturas; associa-se com histórico por data.
- **Administrativo** (515798002 + letra): identificado pelos 4 últimos dígitos; pode estar associado a um carro, a uma pessoa ou aos dois; resolve-se à mão.

Atenção à confusão: **cartão de condutor** (identifica o motorista na Cartrack) ≠ **cartão de combustível** (paga o abastecimento).

---

## 4. Princípios que guiam as decisões

1. **Cruzar em vez de confiar.** Nenhuma fonte é verdade sozinha; o valor está nas diferenças.
2. **Mostrar o risco, não só o número.** Cada alerta diz o que pode estar a acontecer e o que fazer.
3. **Nada se perde.** Histórico de tudo; desativar em vez de apagar; quem mudou o quê fica registado (na frota, só o master vê o histórico).
4. **A pessoa decide.** A app sugere (associações, gralhas evidentes, sugestões fortes), mas não altera dados reais sem confirmação; o que não coincide fica para revisão.
5. **Simples de usar todas as semanas.** Período por mês (dia 1 ao último dia) ou período livre; tabelas que cabem no ecrã; PDF com o logótipo para levar a reuniões.
6. **RGPD.** Guardar o mínimo de dados pessoais; nada de dados reais no código nem nos testes; o Diretor vê só o necessário; da Cartrack não se guardam dados pessoais do motorista além do nome do cartão de condutor.
7. **Protótipo primeiro.** Mudanças são vistas e aprovadas num protótipo local com dados fictícios ou uma cópia; só depois se publicam, com cópia de segurança da base de dados.

---

## 5. Como se mede o sucesso

- Todas as semanas, para cada alojamento, sabe-se **quem lá está** (lista do responsável aplicada) e **quantas camas estão livres**.
- O **custo por pessoa** de cada alojamento está sempre atualizado e comparável com o limite definido pelo Diretor.
- **Todos os cartões de combustível** têm viatura (ou pessoa) associada, ou estão sinalizados.
- Os abastecimentos **conferem com a Cartrack** numa percentagem alta; os que não conferem são poucos, explicados ou tratados.
- O controlo do escritório e a app **coincidem**; as diferenças são corrigidas na origem.
- **Nenhum problema de alojamento fica sem resposta:** poucas pendências fora do prazo, tempo médio de resolução a descer e o gasto em manutenção conhecido por alojamento e delegação.
- Cada alojamento tem **vistorias regulares**, assinadas, com PDF.
- Nenhum alerta fica esquecido: o número na lateral desce porque se trata, não porque se esconde.

---

## 6. Fora do âmbito (por agora)

- Envio automático de mensagens (WhatsApp Business API).
- Tarefas automáticas em segundo plano para copiar dados da Cartrack.
- Prazos por prioridade da manutenção (sugestão atual: urgente 2, normal 15, baixa 30 dias): por confirmar.
- Ligação à calculadora de custo por hora (`fonsat-custos`), que é um projeto separado.
