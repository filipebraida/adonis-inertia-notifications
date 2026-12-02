# Etapa 2 — Central de notificações (`<NotificationCenter>` e `<NotificationList>`)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o sino com painel e a página de notificações prontos para instalar e usar, com abas, filtro por categoria, seleção em lote, teclado, "N novas" e toast de chegada. O starter-kit apaga o sino e a página dele e passa a usar os componentes.

**Architecture:** Os componentes são adaptados do inertiaui/notifications (MIT) sobre o nosso motor. O store do cliente passa a ter listas independentes por tela ("views"), para o sino e a página não dividirem filtro nem itens. O servidor ganha contagem por categoria e abas configuráveis. Os dois componentes leem do store, e a página usa as rotas JSON com o filtro sincronizado na URL.

**Tech Stack:** o da Etapa 1, mais a API Popover nativa e IntersectionObserver.

**Pré-requisito:** Etapa 1 concluída (tema, ícones, textos, `<Toaster>`, `src/client/ui/`).

**Spec:** `docs/superpowers/roteiro.md` e o mapa de lacunas (itens N10, N11, S1, S2, S5, S6 parcial, G1, R2, R3, I1, Y1).

**Referência (somente leitura), `REF/`:** a mesma da Etapa 1.

## Global Constraints

- Todas as da Etapa 1: branches, TDD, as quatro verificações do pacote, regra de adaptação com crédito, sem servidor no cliente, contrato só em `src/wire.ts`, testes da referência como especificação, regras do kit.
- **Tokens e atributos:** `--color-inbox-*`, `--radius-inbox`, variáveis `--inbox-*`, `data-inbox-*`.
- **Fora desta etapa** (a marcação fica preparada, mas os controles não aparecem): soneca, silenciar e agrupamento com atores (Etapa 3); pausa (Etapa 4); anúncios (Etapa 7). O controle só é renderizado quando a ação está em `allowedActions`. Como o servidor ainda não anuncia `snooze`/`mute`, eles não aparecem.
- **Compatibilidade:** `useNotifications()` sem argumentos continua funcionando, usando a view `'default'`.
- **Nome das ações:** o cliente expõe `remove()`. O servidor e `allowedActions` usam `'delete'`. Os componentes fazem o mapeamento num único lugar.

## Review Focus

1. **Sino e página com filtros independentes:** mudar a aba da página não altera o que o sino mostra, e vice-versa. Uma ação num item aparece nas duas telas (Task 1 e Task 9).
2. **Isolamento continua valendo:** os filtros por categoria e por aba nunca devolvem itens de outro usuário ou tenant, inclusive o filtro por `meta` em Postgres (Task 2).
3. **Teclado e foco:**
   - J/K movem entre os itens; U marca lido ou não lido; E arquiva; X seleciona; Enter abre.
   - As teclas são ignoradas dentro de campos de texto.
   - Quando o item focado sai da lista, o foco vai para o seguinte.
   - Esc fecha o painel e devolve o foco ao sino (Task 4).
4. **Painel e modal:** abrir um modal fecha o painel. O painel nunca fica preso por baixo de um `<dialog>` (Task 9).
5. **Chegadas com o painel rolado:** itens novos não empurram a lista. Aparece o aviso "N novas", que insere os itens ao clicar (Task 4 e Task 7).
6. **Estados desenhados:** carregando, vazio (por filtro), erro com "tentar de novo", erro ao carregar mais, e tudo lido (Tasks 5 a 8).

## Aprendizados da Etapa 1 (valem como requisitos aqui)

Itens encontrados na execução e nas revisões da Etapa 1. Cada um já está atribuído a uma task desta etapa.

- **SSR (Task 7 e Task 9):** todo componente que renderiza por portal precisa existir também na entrada de SSR, na mesma posição da árvore. Sem isso os `useId` do React mudam nas páginas hidratadas. A validação roda em build de desenvolvimento, onde o aviso aparece.
- **Host por portal (Tasks 7 e 8):** o painel segue a técnica do `<Toaster>`: elemento criado em `useState`, `createPortal`, anexado no layout effect, nunca renderizado em JSX.
- **Esc e modais (Task 4):** quando o controlador trata o Esc, ele também chama `stopPropagation()`. O `adonis-inertia-modal` fecha num listener de `document` que não olha `defaultPrevented`.
- **Seletores não suportados (Task 4):** `matches(':modal')` e `:popover-open` ficam protegidos por try/catch.
- **Classes do Tailwind (Tasks 5 a 8):** literais completas, e o código do cliente fica sob `build/src/client` (o teste de build confere).
- **Testes de componente (Tasks 5 a 8):** o título começa com um rótulo só para leitor de tela, então `getByText(título)` não casa. Expor `data-inbox-title` (e `data-toast-title` no toast) no texto do título e documentar. A entrada usa `@starting-style`: esperar com `waitFor` antes de `toBeVisible`.
- **Temporizadores falsos (Task 4):** os testes do controlador usam timers falsos instalados e restaurados no `setup`, sem esperas reais.
- **Contrato (Task 2):** enviar `data` só quando definido, como já acontece com `duration`. Campo sempre presente e vazio causou um bug de deduplicação na Etapa 1.
- **Opções em tempo de execução (Task 1 ou 7):** `configure({ errorToasts })` no cliente, para uma story não precisar destruir e recriar o cliente.
- **Toasts do servidor (Task 9):** em páginas logadas só `ctx.toast` vira toast. Um `session.flash('error' | 'success')` solto só aparece nos formulários de visitante.
- **Entrega do toast de chegada (Task 7):** o header de toasts só vai para quem lê headers (fetch/XHR). Stream de eventos, imagens e navegações guardam o toast para a próxima página.
- **Instalação em monorepo (Task 9):** os `@import` e o `@source` ficam no CSS do app (`apps/web/app/core/ui/css/app.css` no kit), não no pacote de UI compartilhado.

---

### Task 1: Store — listas por tela e ações que faltam

**Files:**
- Modify: `src/client/core/inbox_store.ts`, `src/client/core/inbox_reducers.ts`, `src/client/core/http.ts`, `src/client/core/init.ts`, `src/client/react/use_notifications.ts`, `src/client/react/client.ts`
- Create: `src/client/core/inbox_view.ts` (se a divisão deixar o store mais claro)
- Test: `tests/client/inbox_store.spec.ts`, `tests/client/inbox_views.spec.ts`, `tests/client/react/hooks.spec.tsx`

**Interfaces (Produces):**
```ts
export interface InboxViewState { filter: InboxFilter; category: string | null; items: InboxItem[]; loaded: boolean; nextCursor: string | null; loading: boolean; error: InboxHttpError | Error | null; pending: InboxItem[] /* arrivals held behind the "N new" pill */ }
export interface InboxView {
  store: ExternalStore<InboxViewState>
  load(opts?: { filter?: InboxFilter; category?: string | null }): Promise<void>
  loadMore(): Promise<void>; clearError(): void
  holdArrivals(hold: boolean): void; showPending(): void
}
export interface InboxApi {
  // shared by every view: ready, url, channel, allowedActions, counts, revision, categories
  store: ExternalStore<InboxSharedState>
  view(name?: string): InboxView                       // created on first use; 'default' when omitted
  read|unread|archive|unarchive|remove|complete(id, ...): Promise<void>   // applied to every view
  markAllRead(scope?: { category?: string | null }): Promise<void>; markAllSeen(): Promise<void>; archiveAll(scope?): Promise<void>
  batch(action: 'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete', ids: string[]): Promise<void>   // chunks of 100
  open(item: InboxItem): void                          // read (not awaited) + visit item.url through runAction rules
  onArrival(listener: (item: InboxItem) => void): () => void
  hydrate, receive, onChange, refresh                  // as today
}
// React
useNotifications(opts?: { view?: string }): InboxSharedState & InboxViewState & actions
```
- Uma ação otimista, uma mensagem de tempo real e uma recarga valem para todas as views. Cada view decide se o item entra, pelo filtro e pela categoria dela.
- O buffer durante carregamentos e os tombstones passam a ser por view. As contagens continuam únicas, ordenadas por `at`.
- Erro de ação: fica no estado compartilhado (`actionError`) ou em cada view afetada. Escolher o que deixar os componentes mais simples, e documentar.

- [ ] **Step 1:** Testes.
  - Duas views com filtros diferentes carregam e paginam de forma independente.
  - `read` num item atualiza as duas.
  - Um `arrived` entra na view "all" e na "unread", e não entra na "archived".
  - `holdArrivals(true)` guarda as chegadas em `pending`, e `showPending()` as insere no topo.
  - `batch` com 250 ids faz 3 requisições e é otimista com rollback.
  - `archiveAll` manda `before`.
  - `open` chama `read` e `visit`.
  - `onArrival` dispara uma vez por item.
  - A suíte antiga do store continua verde pela view padrão.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar, mantendo os mecanismos atuais (seq, epoch, buffer, tombstones, `at`), agora por view onde fizer sentido.
- [ ] **Step 4:** Verde nas quatro verificações.
- [ ] **Step 5:** Commit `feat!: independent inbox views, batch, archiveAll, open and arrival hooks`.

### Task 2: Servidor — categorias, abas e contagem por categoria (N10, N11)

**Files:**
- Modify: `src/types.ts`, `src/define_config.ts`, `stubs/config/inbox.stub`, `src/inbox/inbox_manager.ts`, `src/http/validators.ts`, `src/http/inbox_controller.ts`, `src/http/shared_props.ts`, `src/wire.ts`, `tests/fixtures/{shared_prop,list_response}.json`
- Test: `tests/inbox/inbox_manager.spec.ts`, `tests/http/{routes,shared_props}.spec.ts`

**Interfaces (Produces):**
```ts
// config
categories?: Record<string, { label: string }>                 // order = display order
categoryFilter?: boolean                                        // chips in the header; default false
tabs?: Array<{ key: string; label: string; category?: string | string[]; meta?: Record<string, string | number | boolean> }>
selectable?: boolean                                            // batch selection; default true
// wire: InboxSharedProp gains
categories: Array<{ key: string; label: string; unread: number }>
categoryFilter: boolean; tabs: Array<{ key: string; label: string; unread: number }>; selectable: boolean
// list route: ?tab=<key> (category + meta match), ?category=<key>; unknown tab or category → 422
```
- O filtro por `meta` usa `data->'meta' @>` em Postgres e `json_extract` nos outros bancos, com igualdade simples por chave.
- As contagens por categoria e por aba saem de uma única consulta agrupada, com o mesmo escopo de usuário e tenant.
- Os rótulos passam pelo i18n quando forem chaves.

- [ ] **Step 1:** Testes.
  - Contagem por categoria, que ignora itens arquivados e lidos.
  - Aba com `category` e com `meta`.
  - Isolamento entre usuários e entre tenants nos filtros novos (Review Focus 2).
  - Aba ou categoria desconhecida devolve 422.
  - A prop bate com a fixture.
  - Rodar também em Postgres.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Verde (SQLite e Postgres).
- [ ] **Step 5:** Commit `feat: categories, tabs and per-category counts`.

### Task 3: Resultado declarado na ação e "visto" por item (S1, S2)

**Files:**
- Modify: `src/client/core/actions.ts`, `src/client/core/inbox_store.ts`, `src/http/inbox_controller.ts` (se preciso), `src/inbox/serializer.ts`
- Create: `src/client/ui/seen_tracker.ts`
- Test: `tests/client/{actions,seen_tracker}.spec.ts`, `tests/http/routes.spec.ts`
- Fonte na REF: `js/actions.ts`, `js/notificationCenter.ts` (`trackSeen`), `actionResults.test.ts`

**Interfaces (Produces):**
```ts
export function runItemAction(inbox: InboxApi, item: InboxItem, index: number, bindings: InertiaBindings): Promise<void>
// runs the action; when it declares `result`, completes the item with that text on success
export function createSeenTracker(inbox: InboxApi, opts?: { threshold?: number; dwell?: number }): { observe(el: Element, id: string): () => void; dispose(): void }
// item visible ≥ 50% for ≥ 1 s → batched POST /batch { action: 'seen' }
```
- [ ] **Step 1:** Testes.
  - Uma ação com `result` chama `complete(id, index)` depois do sucesso, e a mensagem gravada é o texto de `result`.
  - Sem `result`, não completa.
  - O rastreador marca como visto só depois de 1 s de visibilidade (IntersectionObserver e relógio injetados) e agrupa os ids numa requisição.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: declarative action results and per-item seen tracking`.

### Task 4: Controlador da central (painel, foco, teclado, chegadas)

**Files:**
- Create: `src/client/ui/notification_center.ts`, `src/client/ui/overlay.ts` (tooltip)
- Test: `tests/client/ui/notification_center.spec.ts`
- Fonte na REF: `js/notificationCenter.ts`, `js/overlay.ts`, `notificationCenter.test.ts`

**Interfaces (Produces):**
```ts
export function createNotificationCenterController(opts: { trigger: () => HTMLElement | null; panel: () => HTMLElement | null; placement?: Placement; onOpenChange?: (open: boolean) => void; onEnd?: () => void /* load more */ }): { mount(): () => void; open(): void; close(): void }
export function handleListKeydown(event: KeyboardEvent, handlers: { read; archive; select; open; snooze? }): void
export function keepFocus(list: HTMLElement): () => void          // moves focus to the next item when the focused one leaves
export function bellLabel(counts: InboxCounts, labels): string    // "Notifications, 3 new"
```
- O painel usa `popover="auto"` e é posicionado com `positionTopLayerPopover`/`autoUpdateTopLayerPopover` do `@inertiaui/vanilla`.
- Em telas estreitas vira uma folha inferior, por CSS.
- Fecha quando o foco sai dele e quando há navegação do Inertia.

- [ ] **Step 1:** Portar os casos de `notificationCenter.test.ts` que rodam no happy-dom, com stub de `showPopover`/`hidePopover`: teclas (inclusive ignorar dentro de campos e com Ctrl/Alt/Meta), `keepFocus`, `bellLabel`, o disposer removendo listeners, e `onEnd` disparando quando a sentinela entra na tela (IntersectionObserver injetado).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: notification center DOM controller`.

### Task 5: Componentes de item — `NotificationItem`, `ItemGroup`, `Tooltip`

**Files:**
- Create: `src/client/react/notification_item.tsx`, `src/client/react/item_group.tsx`, `src/client/react/tooltip.tsx`
- Modify: `src/client/react/classes.ts`, `src/client/ui/translations.ts`, `theme.css`
- Test: `tests/client/react/notification_item.spec.tsx`
- Fonte na REF: `react/src/NotificationItem.tsx`, `ItemGroup.tsx`, `Tooltip.tsx`, `classes.ts`

**Interfaces (Produces):**
```tsx
<NotificationItem item now selectable? selected? onSelect? allowedActions labels? classes? icons? iconResolver? locale? onItemClick? onAction? />
<ItemGroup items group? renderItem? ... />     // G1: items sharing a group key collapse under "Show N more"
```
- A marcação e o ARIA são os da referência:
  - `data-read`, `data-archived`, `data-selected`;
  - prefixo "Unread:" só para leitores de tela;
  - título como link quando há `url`;
  - `<time title=absoluta>` com o tempo relativo;
  - bloco de resultado **ou** ações, com a primeira ação em destaque e `aria-busy` enquanto roda;
  - controles com rótulo "Arquivar: {título}" e tooltip mostrando a tecla.
- Os controles vêm de `allowedActions`: lido/não lido, arquivar/desarquivar, excluir.
- O clique no item usa `inbox.open(item)`. As ações usam `runItemAction`.

- [ ] **Step 1:** Testes.
  - Renderização completa de um item da fixture.
  - Item lido e não lido.
  - Com `result`, as ações somem.
  - Um controle ausente de `allowedActions` não aparece.
  - `onItemClick` com `preventDefault()` impede a navegação.
  - Um grupo com 3 itens mostra 1 mais "Show 2 more".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: notification item components`.

### Task 6: `InboxHeader` e `SelectionBar`

**Files:**
- Create: `src/client/react/inbox_header.tsx`, `src/client/react/selection_bar.tsx`
- Test: `tests/client/react/{inbox_header,selection_bar}.spec.tsx`
- Fonte na REF: `react/src/InboxHeader.tsx`, `SelectionBar.tsx`

**Interfaces (Produces):**
```tsx
<InboxHeader variant="panel" | "page" titleId view="..." labels? classes? renderTab? />   // title, "mark all as read", "more actions" menu (archive all), tabs, category chips
<SelectionBar view="..." selected onChange labels? classes? />                              // select all (indeterminate), "N selected", batch buttons, clear
```
- **Abas:** Todas, Não lidas e Arquivadas, mais as abas da config, cada uma com sua contagem.
  - No painel: `role="tablist"` com setas, Home e End.
  - Na página: links com `aria-current`.
- **Chips de categoria** quando `categoryFilter` está ligado.
- **Ações em lote:** vêm de `allowedActions` e do filtro atual (arquivar ↔ desarquivar).
- **Pausa:** o grupo do menu fica fora (Etapa 4).

- [ ] **Step 1:** Testes.
  - Troca de aba por clique e por seta chama `view.load`.
  - "Marcar tudo" fica desabilitado com zero não lidas.
  - "Arquivar tudo" só aparece com `archive` permitido.
  - Selecionar tudo fica indeterminado numa seleção parcial.
  - Um botão de lote chama `inbox.batch` com os ids.
  - A seleção é limpa quando o filtro muda.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: inbox header and selection bar`.

### Task 7: `<NotificationCenter>` e toast de chegada (R2)

**Files:**
- Create: `src/client/react/notification_center.tsx`
- Modify: `src/client/core/init.ts` (`arrivalToasts`), `src/client/react/index.ts`, `theme.css`, `shadcn.css`
- Test: `tests/client/react/notification_center.spec.tsx`, `tests/client/init.spec.ts`
- Fonte na REF: `react/src/NotificationCenter.tsx`

**Interfaces (Produces):**
```tsx
<NotificationCenter href? badge?="count"|"dot"|"none" count?="unseen"|"unread" maxCount?={99} placement? open? onOpenChange? labels? classes? icons? iconResolver? locale?
  onItemClick? onAction?
  renderItem? renderEmpty? renderTrigger? renderBadge? renderHeader? renderTab? renderLoading? renderError? renderFooter? />
// InitOptions
arrivalToasts?: 'requested' | 'all' | 'none'     // default 'requested': only items whose message asked for .toast()
```
- Usa a view `'center'`.
- Ao abrir: `load()` se ainda não carregou, e `markAllSeen()`.
- O rastreador de "visto" e o `holdArrivals` ficam ligados enquanto o painel está aberto e rolado.
- Abrir o painel fecha os toasts de chegada.
- O `id` do toast de chegada é o id do item, o que evita duplicar com um toast vindo do flash.

- [ ] **Step 1:** Testes.
  - O sino mostra o badge (número, "99+" ou ponto) e o `aria-label` de `bellLabel`.
  - Abrir carrega a lista e marca como vistas.
  - Os estados de carregando, vazio por filtro e erro com "tentar de novo".
  - Os render props substituem cada parte.
  - Uma chegada com `toast: 'success'` vira toast em `'requested'`, e não vira em `'none'`.
  - `renderToString` sem `window` não lança.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: <NotificationCenter> and arrival toasts`.

### Task 8: `<NotificationList>` (página)

**Files:**
- Create: `src/client/react/notification_list.tsx`
- Test: `tests/client/react/notification_list.spec.tsx`
- Fonte na REF: `react/src/NotificationList.tsx`

**Interfaces (Produces):**
```tsx
<NotificationList view?="page" syncUrl?={true} loadMore?="scroll"|"button" groupByDay?={true} labels? classes? ... render props as in the center />
```
- Lê o filtro e a categoria de `?filter=`/`?category=` na montagem e mantém a URL em dia com `router.replace`, sem ir ao servidor.
- Agrupa por dia (Hoje, Ontem, data) quando `groupByDay` está ligado.
- Carrega mais por sentinela ou por botão.
- Se um "carregar mais" falha, mostra o erro e oferece "tentar de novo" para a página seguinte, sem descartar o que já carregou.
- Decisão registrada: a lista vem do store (rotas JSON), e não da prop de rolagem do `inbox.page()`. É o que mantém as ações otimistas e o tempo real funcionando na página. O `inbox.page()` continua existindo no servidor para quem quiser renderizar a primeira página pelo Inertia.

- [ ] **Step 1:** Testes.
  - Um link direto `?filter=unread` carrega a aba certa.
  - Trocar de aba atualiza a URL.
  - Agrupamento por dia, com relógio injetado.
  - "Carregar mais" por botão e por sentinela.
  - Erro no "carregar mais", com retry que preserva as páginas.
  - Seleção em lote na página.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: <NotificationList> page component`.

### Task 9: Kit — componentes no lugar do sino e da página, validação, documentação

**Files (kit):** `app/core/ui/components/notification_bell.tsx` (apagar), `app/notifications/ui/pages/index.tsx` (fica só com layout e `<NotificationList>`), layout (monta `<NotificationCenter>`), textos pt-BR via `labels`/`setTranslations` a partir do i18n do kit, `config/inbox.ts` (uma categoria e uma aba de exemplo), stories, `packages/skills/notifications/SKILL.md`
**Files (pacote):** `README.md` (seção Components: instalação, props, personalização, teclado, acessibilidade), `CHANGELOG.md`, `docs/superpowers/roteiro.md`

- [ ] **Step 1:** Reinjetar o pacote. Trocar o sino e a página pelos componentes. Remover o contorno da lista única (`load('all')` no sino) e o código que sobrar. Textos em pt-BR e inglês vêm do i18n do kit.
- [ ] **Step 2:** Stories no kit: sino fechado e aberto, vazio, carregando, erro, com categorias, seleção em lote, e a página nas três abas. `pnpm test:stories` verde.
- [ ] **Step 3:** Cenários de navegador. Repetir os 17 existentes, adaptados aos componentes, e acrescentar:
  - **(18)** sino na aba "Não lidas" e página na aba "Todas" ao mesmo tempo; ler um item atualiza as duas (Review Focus 1);
  - **(19)** teclado: J/K, U, E, X, Enter, Esc (Review Focus 3);
  - **(20)** seleção em lote com 3 itens → arquivar;
  - **(21)** abrir um modal fecha o painel (Review Focus 4);
  - **(22)** com o painel rolado, uma chegada mostra "1 nova" e entra ao clicar (Review Focus 5);
  - **(23)** filtro por categoria e aba configurada;
  - **(24)** uma chegada com `.toast()` mostra o toast, e abrir o painel o fecha.
- [ ] **Step 4:** Medir e registrar no relatório quantas linhas o kit deixou de ter em relação ao sino e à página próprios. Verificações finais nos dois repositórios. `roteiro.md` com a Etapa 2 marcada como feita. Commits.
- [ ] **Step 5:** Relatório com as evidências e os atritos, que alimenta o plano da Etapa 3.
