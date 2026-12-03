# Roteiro até ficar próximo do inertiaui/notifications

Atualizado em 2026-12-02. Este documento é o compromisso: uma etapa só sai daqui se o autor decidir.

**Alvo:** chegar perto da lib do Laravel em recursos. Os nomes, o formato de dados e o motor continuam nossos.

**Mapa de lacunas (fonte dos IDs entre parênteses):** `docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`.

## Decisões que valem para todas as etapas

- **Componentes adaptados da referência.** O código dela é MIT (Protone Media B.V.). Adaptamos os componentes React e os controladores de DOM ao nosso motor (`src/wire.ts`, stores, rotas).
  - O crédito vai no README e num arquivo `NOTICE.md` com a licença dela.
  - Cada arquivo adaptado diz no topo de qual arquivo da referência veio.
- **Dependências novas, só no cliente:** `@inertiaui/vanilla` (posicionamento, tooltip, animação, anúncio para leitor de tela) e `tailwind-merge`.
- **Estilo com Tailwind v4,** como a referência. O app importa `adonis-inertia-notifications/theme.css` (e `shadcn.css`, se usar shadcn) e aponta um `@source` para o build do pacote.
  - Isso substitui o "CSS puro com prefixo" que estava no §9 do design. Adaptar os componentes com as classes originais é o que mantém a aparência próxima da referência.
- **Nomes nossos:** arquivos em snake_case, tokens `--color-inbox-*` e `--color-toast-*`, atributos `data-inbox-*` e `data-toast-*`.
- **React primeiro.** Os controladores de DOM ficam independentes de framework, para o Vue entrar na etapa 8.
- **Cada etapa termina no starter-kit:** o kit usa o que foi entregue, com stories e cenários de navegador. Bug do pacote achado ali é corrigido no pacote, com teste.
- **Branches:** `feat/kit-adoption` (pacote) e `feat/adonis-inertia-notifications` (kit), até o autor lançar e avaliar uma versão. Nada de merge, push ou publicação sem ele pedir.
- **Ao fim de cada etapa:** mostrar o que foi entregue e escrever o plano detalhado da seguinte.

## Etapas

| # | Etapa | O que o usuário passa a ter | Pronto quando | Depende de | Estimativa |
|---|---|---|---|---|---|
| 1 | Base de UI e `<Toaster>` | Tema, ícones, textos traduzíveis e toasts completos: tipos (incluindo "carregando"), progresso, pilha, arrastar, tecla de atalho, `toast.promise`, toasts automáticos de erro de requisição | O kit troca a ponte com o sonner pelo `<Toaster>`; o toast aparece por cima de um modal aberto | — | ~2,5 semanas |
| 2 | Central de notificações | `<NotificationCenter>` (sino + painel) e `<NotificationList>` (página): abas, filtro por categoria, seleção em lote, teclado, "N novas", toast de chegada | O kit apaga o sino e a página dele e usa os componentes; sino e página têm filtros independentes | 1 | ~3 semanas |
| 3 | Ciclo de vida do item | Soneca (também em lote), silenciar conversa (menção atravessa), agrupar ("Sophie e mais 3"), `key` + `once` juntos, alterar/retirar por `key` para todos os destinatários, importar notificações antigas, limite por categoria | Os botões de soneca e silenciar aparecem nos componentes e funcionam no kit | 2 | ~2 semanas |
| 4 | Preferências (opcional por app) e pausa | Tabela categoria × canal, categorias travadas e opt-in, "pausar por 1 h", `<NotificationPreferences>` | O kit tem uma tela de preferências; desligar uma categoria impede o envio; sem categorias na config nada aparece | 2 | ~2 semanas |
| 5 | Alertas do navegador e push | Contagem no título da aba, som, notificação do sistema; push com a aba fechada, lista de dispositivos | Push chega com o app fechado, num navegador de teste | 4 | ~2 semanas |
| 6 | Digests e horário de notificação | Resumo por hora/dia/semana no fuso do usuário; e-mails que esperam o horário permitido; `unlessReadWithin` | Um digest é enviado por um workflow no kit | 4 | ~2,5 semanas |
| 7 | Anúncios | Aviso para todos ou para um público, com validade e estado por usuário | Um anúncio aparece na central de todos os usuários do kit | 2 | ~1,5 semana |
| 8 | Vue | Os mesmos componentes em Vue 3 | Um app Vue de exemplo usa a central | 1–7 | ~2 semanas |

As estimativas são do levantamento, para uma pessoa experiente. Com agentes o tempo de calendário cai. A ordem dos riscos é a mesma da tabela.

## Planos detalhados

- Etapa 1: `docs/superpowers/plans/2026-12-01-etapa-1-base-ui-toaster.md`
- Etapa 2: `docs/superpowers/plans/2026-12-01-etapa-2-central.md`
- Etapa 3: `docs/superpowers/plans/2026-12-02-etapa-3-ciclo-de-vida.md` (levantamento em `docs/superpowers/notes/2026-12-02-etapa-3-levantamento.md`)
- Etapa 4: `docs/superpowers/plans/2026-12-02-etapa-4-preferencias-e-pausa.md` (levantamento em `docs/superpowers/notes/2026-12-02-etapa-4-levantamento.md`); as decisões marcadas com ⚠ foram confirmadas pelo autor em 2026-12-03 (a 18, e-mail do convite no kit, foi implementada na branch do kit sem a resposta do autor e continua em aberto com ele).
- Etapa 5: `docs/superpowers/plans/2026-12-03-etapa-5-alertas-e-push.md` (levantamento em `docs/superpowers/notes/2026-12-03-etapa-5-levantamento.md`); as onze decisões marcadas com ⚠ foram confirmadas pelo autor em 2026-12-03.
- Etapas 6 a 8: escritos quando a anterior terminar.

## Estado

| Etapa | Estado |
|---|---|
| Servidor, núcleo do cliente, hooks, adoção no kit | Feito (nas branches; pacote com 419 testes em SQLite e em Postgres) |
| 1 | Feito (nas branches; pacote com 657 testes em SQLite e em Postgres; kit com `<Toaster>` na raiz e no `ssr.tsx`, sem sonner, toasts do servidor só por `ctx.toast` (o 429 do limiter incluído), 314/315 testes (só a readiness por disco falha) e 61 stories verdes sem fuso forçado; navegador 35/35 em `run-etapa1-final3.log`: os 33 cenários anteriores + o 23 (204 via fetch e useHttp) + o 24 (navegação para resposta não-Inertia, texto e download), e a primeira carga em build de desenvolvimento sem hydration mismatch) |
| 2 | Feito (nas branches; pacote com 1251 testes em SQLite e em Postgres (1248 também em MySQL 8, banco novo na leva final de correções; os 3 testes acrescentados depois não rodaram em MySQL), que também trouxe: recarga em segundo plano que preserva as páginas carregadas, chave de identidade do inbox no prop compartilhado, textos e locale por requisição no `<NotificationsProvider>`, `scrollRoot` e detecção do elemento que rola, props de página tipadas sem cast, `perPage`, `archiveAll({ onlyRead })`, chips de categoria como subconjunto, toast de ação falha sem lista na tela, cliques de itens customizados; kit com `<NotificationCenter>` nos dois layouts e `<NotificationList>` na página, textos pt/en dados uma vez pelo provider (`NotificationsRoot`) nas duas entradas, SSR de `/notifications`, do dashboard e da ajuda, aviso in-app de pedido de redefinição de senha na categoria `account`, ícones Lucide, 319/320 testes (só a readiness por disco falha) e 69 stories verdes; navegador 68/68 em `run-etapa2-final.log`: os 59 cenários anteriores + W1–W8 e W1b (lista profunda com recarga e reconexão, wrapper `overflow-x-hidden`, teclado e seleção na página, falha de "carregar mais", pt-BR de ponta a ponta, troca de usuário sem realtime, RTL, tooltip), hidratação sem aviso em build de desenvolvimento em inglês e em pt-BR) |
| 3 | Feito (nas branches; pacote em `017b4d2` com 1766 testes em SQLite, em Postgres e em MySQL 8; kit em `caa3b01` com a migração de criação atualizada (sem migração de alteração), título do aviso de convite no plural por `{count}` (nomes uma vez só), 335/336 testes (só a readiness por disco falha) e 74 stories verdes; navegador 116/116 em `run-etapa3-final.log` (Chromium), e na rodada D 8/8 em `run-round-d.log` e `run-round-d-2.log` (C1, S5, S6 de novo e o novo C7: sem tempo real, a página 2 carregada depois de uma chegada não anunciada traz o item novo ao topo pelo aviso "1 nova"; em inglês e em pt-BR). Os 116 de `run-etapa3-final.log`: os 106 cenários anteriores (68 da Etapa 2 + S1–S19 em inglês e em pt-BR) + 5 novos por idioma (10): sondagem sem tempo real com linha trocada de `id` na página 2, lista retida com "N novas", conversas silenciadas pelo cliente (`GET`/`DELETE /mutes` com corpo), concluir no instante da troca de `id` (404 sem erro velho), adiar com o mouse (foco na próxima linha, anel de foco no Tab); contraste ≥ 4,5 com fundo composto (hora da opção sob o mouse: 5,68 claro, 6,82 escuro); não verificado: Firefox; WebKit (o build do Playwright não abre sem bibliotecas do sistema); Safari real no macOS/iOS (a correção de adiar com o mouse não foi verificada lá); leitor de tela real; toque em aparelho real) |
| 4 | Feito (nas branches; pacote em `edf6b26` com 2179 testes em SQLite e em Postgres (1 pulado) e 2180 em MySQL 8; kit em `55e34b6` com a tabela de preferências (canais "No app" e "E-mail"; `account` travada, `team` com os dois) numa seção Notificações de `/settings` com ajuda (se a leitura das preferências falhar, a página abre e a tabela carrega no navegador), a pausa no menu do sino e da página, o aviso de convite também por e-mail pelo canal `mail` do Facteur com `withInboxRules()` (no idioma do admin; o e-mail é retentado no canal com `.retries(5)` e `.continueOnError()`, sem falhar o passo nem duplicar o aviso), o aviso de redefinição de senha `critical` e com toast, a migração de criação igual ao stub atual (com `inbox_preferences`), e a correção do build de produção que não levava os templates de e-mail dos módulos, agora coberta por um teste; 353/354 testes (só a readiness por disco falha) e 81 stories verdes; navegador (Chromium), num worktree separado do kit, 46/46 nos cenários da etapa em inglês e em pt-BR (o N11b, SSR de `/settings` só no harness, pela leitura do diff: o único mismatch é o seletor de tema), 116/116 na suíte das Etapas 1 a 3 e 8/8 nas quatro verificações da leva final (as linhas "pausadas até" e "Adiada até" sem salto na hidratação, um Escape fecha o painel depois de escolher a pausa pelo teclado, a tabela troca de idioma sem recarregar, e-mail falhando com o aviso no app uma vez só) (`kit-e2e/etapa4/evidence.md`, seção "Final fix wave"); não verificado: Firefox; WebKit/Safari; leitor de tela real (só a árvore de acessibilidade do Chromium); toque real; alto contraste real do Windows (só a emulação do Chromium)) |
| 5–8 | No roteiro |
