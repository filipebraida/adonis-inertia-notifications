# adonis-inertia-notifications — Plano 2a: Núcleo do cliente e tempo real

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fazer o pacote funcionar de ponta a ponta no navegador sem componentes visuais: tempo real via Transmit no servidor, núcleo do cliente independente de framework (caixa de entrada, toasts, tempo real, sincronização entre abas) e hooks React.

**Architecture:** O servidor ganha um `InboxBroadcaster` para o Transmit, ligado automaticamente pelo provider quando o `@adonisjs/transmit` está instalado. O cliente vive em `src/client/core`. São stores externos (`subscribe`/`getSnapshot`) que recebem uma interface `InertiaBindings` (router + http). Assim os testes do núcleo não precisam do Inertia real. Por cima ficam `./react` (hooks com `useSyncExternalStore`) e `./client` (núcleo, para quem quiser ligar outro framework). Componentes visuais são o Plano 2b.

**Tech Stack:** @adonisjs/transmit 3 + @adonisjs/transmit-client 1.1, @inertiajs/core 3 / @inertiajs/react 3, React 19, Japa + happy-dom + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-12-01-adonis-notifications-design.md` (§5.5, §5.6 e §9, que é a revisão de escopo e tem precedência)

## Global Constraints

- Todas as do Plano 1 continuam: Node ≥ 24, ESM, snake_case nos arquivos (inclusive `.tsx`), comentários em inglês explicando o porquê, UUID v7, e as convenções de `package.json`/tsdown do `adonis-modal`.
- Tipos trocados com o servidor vêm só de `src/wire.ts`. O cliente nunca importa código de servidor (`src/inbox`, `src/http`, `@adonisjs/*`), nem em tipo.
- Código em `src/client/**` não importa módulos `node:` e não toca `window`/`document`/`BroadcastChannel` no import. O acesso ao DOM acontece só dentro de funções chamadas no navegador (SSR-safe).
- Sem dependências novas de runtime. Peers opcionais novos: `@adonisjs/transmit ^3.0.0`, `@adonisjs/transmit-client ^1.1.0`, `@inertiajs/core ^3.0.0`, `@inertiajs/react ^3.0.0`, `react ^19.0.0`. Todos também entram como devDependencies.
- Exports novos: `./client` (`build/src/client/core/index`) e `./react` (`build/src/client/react/index`), com entradas no tsdown.
- Canais do Transmit: `notifications/<type>/<id>` sem tenant e `notifications/tenants/<tenant>/<type>/<id>` com tenant, cada segmento com `encodeURIComponent`.
- Mensagens no canal: `{ event: 'arrived', id: string, counts: InboxCounts }` e `{ event: 'changed', change: InboxChange, counts: InboxCounts }`. Esses tipos entram em `src/wire.ts` como `RealtimeMessage`.
- Nome do `BroadcastChannel` entre abas: `adonis-inertia-notifications`.
- Header do uid: `TRANSMIT_UID_HEADER` (`x-transmit-uid`) de `src/wire.ts`.
- Toaster mínimo (spec §9): sem `toast.promise`, som, título da aba ou badge.

## Review Focus

1. **Ação otimista que falha** (500, rede caída): o item e as contagens voltam ao estado anterior e o erro aparece em `state.error`, sem deixar o item "meio lido". Teste no Task 5.
2. **`arrived` com id que já está na lista** (substituição via `key()`): o item é atualizado no lugar, sem duplicar. Teste no Task 5.
3. **Mensagem de tempo real antes de a lista ser carregada:** atualiza só as contagens e não busca o item. Na primeira abertura do painel a lista vem completa. Teste no Task 5.
4. **Duas abas:** uma ação na aba A atualiza a aba B, sem a A receber o próprio eco (exceptUid) e sem contar duas vezes. Teste no Task 6.
5. **Autorização do canal:** o usuário A não assina o canal do usuário B, nem o do mesmo usuário em outro tenant. Teste no Task 2.

---

### Task 1: Pendências do Plano 1

**Files:**
- Modify: `README.md` (exemplo de `resolveNotifiableUsing`), `src/inbox/inbox_manager.ts` (caminho de `key()`), `src/toast/flash.ts`, `src/http/shared_props.ts`, `src/http/routes.ts`, `providers/notifications_provider.ts`
- Create: `src/registry.ts`
- Test: `tests/inbox/inbox_channel.spec.ts` (estender), `tests/build.spec.ts` (estender)

**Interfaces:**
- Produces: `src/registry.ts` com `setActiveManager(m: InboxManager | null)`, `activeManager(): InboxManager | null`, `activeConfig(): ResolvedInboxConfig` (defaults quando não há manager) e `setInboxUrlResolver(fn: (() => string) | null)` / `resolvedInboxUrl(): string`. `shared_props.ts`, `flash.ts` e o provider passam a usar o registry. `flash.ts` e `toast_middleware.ts` deixam de importar `src/http/*`.

- [ ] **Step 1:** Testes:
  - Dois `send()` concorrentes com o mesmo `key('k')` (`Promise.all`) terminam sem erro, com uma linha e o título de um dos dois.
  - Em `tests/build.spec.ts`, o arquivo de build de `toast_middleware` não importa (direta nem transitivamente) `inbox_controller` nem `@vinejs/vine`. Para isso, ler o JS gerado e seguir os imports relativos.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar:
  - `key()`: insert com `onConflict([notifiable_type, notifiable_id, tenant_id, unique_key]).merge([...])`. O merge atualiza type, category, group_key, data e quiet, zera read/seen/archived/result e atualiza updated_at, sem trocar o id. Depois relê a linha.
  - Registry, para quebrar o import `flash → shared_props → routes`.
  - README: `ctx.auth?.use('admin').user ?? null`, com uma frase dizendo que o resolver precisa funcionar sem auth (páginas de erro).
- [ ] **Step 4:** Rodar os focados e depois `pnpm test`. Esperado: PASS.
- [ ] **Step 5:** Commit `fix: concurrent key() upserts, lighter toast middleware, README resolver example`.

### Task 2: Broadcaster do Transmit e autorização do canal

**Files:**
- Create: `src/realtime/transmit_broadcaster.ts`, `src/realtime/channels.ts`
- Modify: `src/wire.ts` (`RealtimeMessage`), `providers/notifications_provider.ts`, `src/types.ts` (opção `realtime`), `src/define_config.ts`, `stubs/config/inbox.stub`, `package.json` (peers/devDeps)
- Test: `tests/realtime/transmit_broadcaster.spec.ts`, `tests/realtime/channels.spec.ts`

**Interfaces:**
- Consumes: `InboxBroadcaster`, `NotifiableRef`, `manager.targetFor(ctx)`, `manager.setBroadcaster`.
- Produces:
  ```ts
  // src/wire.ts
  export type RealtimeMessage =
    | { event: 'arrived'; id: string; counts: InboxCounts }
    | { event: 'changed'; change: InboxChange; counts: InboxCounts }
  // src/realtime/channels.ts
  export function channelName(target: NotifiableRef): string
  export const CHANNEL_PATTERNS: readonly ['notifications/:type/:id', 'notifications/tenants/:tenant/:type/:id']
  // src/realtime/transmit_broadcaster.ts
  export interface TransmitLike { broadcast(channel: string, payload: any): void; broadcastExcept(channel: string, payload: any, uid: string | string[]): void; authorize<P extends Record<string, string>>(channel: string, cb: (ctx: HttpContext, params: P) => boolean | Promise<boolean>): void }
  export class TransmitBroadcaster implements InboxBroadcaster { constructor(transmit: TransmitLike) }
  export function authorizeInboxChannels(transmit: TransmitLike, manager: InboxManager): void
  ```
  - Config: `realtime?: 'auto' | false`, padrão `'auto'`.
  - No `boot()` do provider, com `'auto'` e `app.container.hasBinding('transmit')`: resolve o transmit, chama `manager.setBroadcaster(new TransmitBroadcaster(transmit))` e `authorizeInboxChannels(transmit, manager)`. Sem Transmit, nada acontece e nada é importado. O import é dinâmico, porque o pacote é peer opcional.
  - A autorização compara os params decodificados com `await manager.targetFor(ctx)`: type, id e tenant (ausente = `null`) precisam bater. Erro no resolver = `false`.

- [ ] **Step 1:** Testes:
  - `channelName({ type: 'users', id: '7', tenantId: null })` → `'notifications/users/7'`.
  - Com tenant `'org/1'` → `'notifications/tenants/org%2F1/users/7'`.
  - Broadcaster com `TransmitLike` fake: `arrived` publica `{ event: 'arrived', id, counts }` no canal certo; `changed` com `exceptUid` chama `broadcastExcept`, e sem uid chama `broadcast`.
  - `authorizeInboxChannels` com fake: os callbacks registrados nos dois padrões aceitam o próprio usuário e recusam outro id, outro type, outro tenant, nenhum usuário e um resolver que lança (Review Focus 5).
  - Provider: com um binding `transmit` fake no container, o broadcaster fica ligado e `shareInbox` devolve `channel: 'notifications/users/1'`. Sem binding, `channel: null`. Com `realtime: false`, `channel: null` mesmo com binding.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar. A chave do container do `@adonisjs/transmit` é `'transmit'`; confirmar no provider dele em node_modules.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: Transmit broadcaster with channel authorization`.

### Task 3: Bindings do Inertia e cliente HTTP do núcleo

**Files:**
- Create: `src/client/core/inertia.ts`, `src/client/core/http.ts`, `src/client/core/index.ts`
- Modify: `tsconfig.json` (DOM libs e jsx, como no `adonis-modal`), `bin/test.ts` (happy-dom + `.spec.tsx`), `package.json` (export `./client`, tsdown)
- Test: `tests/client/http.spec.ts`, `tests/client/helpers.ts`

**Interfaces:**
- Produces:
  ```ts
  // inertia.ts
  export interface HttpResponseLike { status: number; headers: Record<string, string>; data: unknown }
  export interface InertiaBindings {
    onFlash(listener: (flash: Record<string, unknown>) => void): () => void
    onPage(listener: (props: Record<string, unknown>) => void): () => void   // first page + every navigate/success
    onHttpResponse(listener: (res: HttpResponseLike) => void): () => void    // responses from Inertia's http client
    visit(url: string, opts: { method?: string; data?: Record<string, unknown> | null }): void
    request(method: 'get' | 'post', url: string, data?: Record<string, unknown>, headers?: Record<string, string>): Promise<HttpResponseLike>
  }
  export function createInertiaBindings(router: typeof import('@inertiajs/core').router, http: typeof import('@inertiajs/core').http): InertiaBindings
  // http.ts
  export class InboxHttp {
    constructor(bindings: InertiaBindings, opts: { baseUrl: () => string; uid: () => string | null })
    list(q: { filter?: string; category?: string; cursor?: string | null; perPage?: number }): Promise<ListResponse>
    counts(): Promise<CountsResponse>; item(id: string): Promise<ItemResponse>
    act(id: string, action: 'read' | 'unread' | 'archive' | 'unarchive' | 'delete' | 'complete', body?: object): Promise<ChangeResponse>
    bulk(action: 'read' | 'seen' | 'archive', body?: { before?: string; category?: string }): Promise<ChangeResponse>
    batch(action: string, ids: string[]): Promise<ChangeResponse>
  }
  export class InboxHttpError extends Error { status: number; body: unknown }
  // tests/client/helpers.ts
  export function fakeBindings(): InertiaBindings & { emitFlash; emitPage; emitHttpResponse; requests: Array<{ method; url; data; headers }>; respond(fn: (req) => HttpResponseLike | Promise<HttpResponseLike>): void }
  ```
  - `request` usa o cliente `http` do Inertia 3 (que cuida do XSRF), sempre com `Accept: application/json`.
  - `InboxHttp` acrescenta `TRANSMIT_UID_HEADER` quando `uid()` não é `null`.
  - Status fora de 2xx → `InboxHttpError`.
  - Confirmar em `node_modules/@inertiajs/core/types/{router,http,types}.d.ts` os nomes exatos dos eventos (`flash`, `navigate`, `success`) e dos interceptors do `http`.

- [ ] **Step 1:** Testes com `fakeBindings`:
  - `list({ filter: 'unread', cursor: 'c' })` monta `GET <base>?filter=unread&cursor=c`.
  - `act(id, 'read')` faz `POST <base>/<id>/read`.
  - O uid vai no header quando existe e não vai quando é `null`.
  - Uma resposta 404 rejeita com `InboxHttpError` de `status` 404.
  - `baseUrl` é lido a cada chamada, porque a prop pode mudar.
  - Um teste de `createInertiaBindings` com router/http fakes no formato do Inertia 3 confirma que `onPage` dispara no `navigate` e no `success`.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: client core Inertia bindings and inbox HTTP client`.

### Task 4: Store de toasts

**Files:**
- Create: `src/client/core/store.ts` (helper genérico de store externo), `src/client/core/toast_store.ts`, `src/client/core/actions.ts`
- Test: `tests/client/toast_store.spec.ts`, `tests/client/actions.spec.ts`

**Interfaces:**
- Consumes: `InertiaBindings`, `ToastData`, `ActionData`, `TOASTS_HEADER`.
- Produces:
  ```ts
  export interface ExternalStore<T> { subscribe(fn: () => void): () => void; getSnapshot(): T; getServerSnapshot(): T }
  export interface ToastState { toasts: ToastData[] }
  export interface ToastApi {
    store: ExternalStore<ToastState>
    show(t: Partial<ToastData> & { title: string }): string     // returns id
    success(title: string, opts?: { description?: string; duration?: number | null }): string
    info(...): string; warning(...): string; error(...): string
    dismiss(id?: string): void                                  // no id = all
    pause(id: string): void; resume(id: string): void
  }
  export function createToastApi(opts?: { max?: number }): ToastApi   // max visible, default 5
  export function connectToastSources(api: ToastApi, bindings: InertiaBindings, flashKey: string): () => void
  export function runAction(action: ActionData, bindings: InertiaBindings): void
  ```
  - A expiração usa a `duration` de cada toast (`null` = persistente), com `pause`/`resume` para o hover.
  - Um toast com o mesmo `id` de outro já visível substitui o anterior.
  - Passando de `max`, o mais antigo sai.
  - `connectToastSources` lê `flash[flashKey].toasts` em cada evento flash e o header base64 (UTF-8) das respostas do http.
  - `runAction`:
    - `event` → `window.dispatchEvent(new CustomEvent(event, { detail: payload }))`;
    - `external` ou `newTab` → `window.open(url, newTab ? '_blank' : '_self', 'noopener')`;
    - senão → `bindings.visit(url, { method, data })`.
    - `url` `null` sem `event` não faz nada.

- [ ] **Step 1:** Testes:
  - O `flash` vindo do servidor (fixture `tests/fixtures/toast.json` dentro de `{ notifications: { toasts: [...] } }`) aparece no store.
  - O header `X-Notifications-Toasts` com acentos é decodificado.
  - A duração expira com timers falsos e é respeitada no `pause`.
  - `duration: null` nunca expira.
  - `max: 2` descarta o mais antigo.
  - O mesmo id substitui.
  - `dismiss()` sem id limpa tudo.
  - Os quatro ramos de `runAction`.
  - `getServerSnapshot` devolve um estado vazio estável (mesma referência).
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: client toast store`.

### Task 5: Store da caixa de entrada

**Files:**
- Create: `src/client/core/inbox_store.ts`
- Test: `tests/client/inbox_store.spec.ts`

**Interfaces:**
- Consumes: `InboxHttp`, `InertiaBindings`, `ExternalStore`, wire types, `RealtimeMessage`.
- Produces:
  ```ts
  export interface InboxState {
    ready: boolean                         // shared prop seen
    url: string; channel: string | null; allowedActions: string[]
    counts: InboxCounts; revision: string | null
    items: InboxItem[]; loaded: boolean; nextCursor: string | null
    filter: 'all' | 'unread' | 'archived'; loading: boolean; error: InboxHttpError | Error | null
  }
  export interface InboxApi {
    store: ExternalStore<InboxState>
    hydrate(prop: InboxSharedProp | null): void       // from the shared prop
    load(filter?: InboxState['filter']): Promise<void> // replaces items
    loadMore(): Promise<void>
    read(id: string): Promise<void>; unread(id: string): Promise<void>
    archive(id: string): Promise<void>; unarchive(id: string): Promise<void>
    remove(id: string): Promise<void>; complete(id: string, action?: number): Promise<void>
    markAllRead(): Promise<void>; markAllSeen(): Promise<void>
    receive(msg: RealtimeMessage, origin?: 'realtime' | 'tab'): Promise<void>
    onChange(listener: (msg: RealtimeMessage) => void): () => void   // local changes, for cross-tab relay
  }
  export function createInboxApi(http: InboxHttp): InboxApi
  ```
  Regras:
  - **`hydrate`:**
    - Com `revision` igual ao atual, não faz nada.
    - Com revision diferente e lista carregada, recarrega a página atual em segundo plano.
    - `null` zera o estado (logout).
  - **Ações otimistas:**
    - Aplicam a mudança local no item e nas contagens, chamam o HTTP e, no sucesso, adotam `counts` do servidor.
    - Na falha, restauram o snapshot anterior e põem o erro em `error` (Review Focus 1).
    - `read` também preenche `seenAt` local.
    - `archive` e `remove` tiram o item da lista quando o filtro não é `archived`.
  - **`markAllRead`/`markAllSeen`** mandam `before` = id do item mais novo carregado, para não marcar o que chegou depois.
  - **`receive` com `arrived`:**
    - Adota `counts`.
    - Se `loaded` e o filtro aceita itens novos, busca `item(id)` e insere no topo, ou substitui no lugar se o id já existe (Review Focus 2).
    - Se não está `loaded`, só atualiza as contagens (Review Focus 3).
  - **`receive` com `changed`:** aplica `change.action` aos ids presentes (read/unread/seen/archive/unarchive/complete/update/delete/retract) e adota `counts`. Para `update`/`complete`, rebusca os itens afetados que estão na lista.
  - **Transições locais:** toda ação local bem-sucedida emite `onChange` com `{ event: 'changed', change, counts }`, para a sincronização entre abas.

- [ ] **Step 1:** Testes com `fakeBindings` + `InboxHttp`, usando as fixtures `list_response.json`, `inbox_item.json` e `shared_prop.json`:
  - Cada regra acima, incluindo os três itens do Review Focus deste task.
  - `loadMore` concatena e para em `nextCursor: null`.
  - Chamadas concorrentes de `load` não intercalam: vence a última.
  - `markAllRead` manda `before`.
  - `hydrate(null)` limpa o estado.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: client inbox store with optimistic actions`.

### Task 6: Tempo real no cliente e sincronização entre abas

**Files:**
- Create: `src/client/core/realtime.ts`, `src/client/core/cross_tab.ts`
- Test: `tests/client/realtime.spec.ts`, `tests/client/cross_tab.spec.ts`

**Interfaces:**
- Consumes: `InboxApi`, `RealtimeMessage`.
- Produces:
  ```ts
  export interface RealtimeAdapter {
    subscribe(channel: string, onMessage: (msg: RealtimeMessage) => void): () => void
    uid(): string | null
    onReconnect?(listener: () => void): () => void
  }
  export function transmitAdapter(transmit: { uid: string; subscription(ch: string): { create(): Promise<void>; delete(): Promise<void>; onMessage<T>(cb: (m: T) => void): () => void }; on(ev: 'connected', cb: () => void): void }): RealtimeAdapter
  export function connectRealtime(inbox: InboxApi, adapter: RealtimeAdapter): () => void   // follows state.channel; resubscribes when it changes; refreshes counts on reconnect
  export function connectCrossTab(inbox: InboxApi, opts?: { name?: string }): () => void
  export function startPolling(inbox: InboxApi, ms: number): () => void   // refreshes counts while document.visibilityState === 'visible'
  ```
  - `connectRealtime` assina quando `state.channel` deixa de ser `null` e desassina quando muda ou vira `null`.
  - Ao reconectar, chama `counts()` e, se a lista estiver carregada, recarrega a página atual.
  - `connectCrossTab` usa `BroadcastChannel('adonis-inertia-notifications')`:
    - publica o que `inbox.onChange` emite;
    - repassa o que recebe para `inbox.receive(msg, 'tab')`;
    - não reemite o que veio de outra aba (sem loop).
    - Sem `BroadcastChannel` no ambiente, é no-op.
  - `transmitAdapter` deve chamar `subscription.create()` e `delete()`. Confirmar a API em `@adonisjs/transmit-client` 1.1 (`build/index.d.ts`).

- [ ] **Step 1:** Testes:
  - Adapter fake: a troca de canal reassina e um canal `null` desassina.
  - Uma mensagem `arrived` chega ao store.
  - O reconnect refaz as contagens.
  - Cross-tab com dois `BroadcastChannel` do happy-dom (ou um fake em memória com duas "abas"): ação na aba A → a aba B aplica a mudança sem HTTP; a aba A não reaplica; ninguém conta em dobro (Review Focus 4).
  - Polling só roda com a página visível.
  - `transmitAdapter` com objeto fake no formato do transmit-client.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: client realtime adapter, cross-tab sync and polling`.

### Task 7: `initNotifications` e hooks React

**Files:**
- Create: `src/client/core/init.ts`, `src/client/react/index.ts`, `src/client/react/use_notifications.ts`, `src/client/react/use_toasts.ts`
- Modify: `src/client/core/index.ts`, `package.json` (export `./react`, tsdown, peers)
- Test: `tests/client/init.spec.ts`, `tests/client/react/hooks.spec.tsx`

**Interfaces:**
- Consumes: tudo dos Tasks 3–6.
- Produces:
  ```ts
  // core/init.ts
  export interface InitOptions { flashKey?: string; sharedProp?: string; realtime?: RealtimeAdapter | null; poll?: number | false; crossTab?: boolean; maxToasts?: number }
  export interface NotificationsClient { inbox: InboxApi; toast: ToastApi; destroy(): void }
  export function initNotifications(bindings: InertiaBindings, opts?: InitOptions): NotificationsClient   // idempotent: second call returns the same client
  export function getNotificationsClient(): NotificationsClient | null
  // react
  export function initNotifications(opts?: InitOptions): NotificationsClient   // builds bindings from @inertiajs/core router + http
  export function useNotifications(): InboxState & Omit<InboxApi, 'store' | 'hydrate' | 'receive' | 'onChange'>
  export function useToasts(): { toasts: ToastData[] } & Omit<ToastApi, 'store'>
  export const toast: Pick<ToastApi, 'show' | 'success' | 'info' | 'warning' | 'error' | 'dismiss'>   // proxies to the active client; no-op before init
  export { transmitAdapter, runAction } from '../core/index.js'
  ```
  - Padrões de `InitOptions`: `flashKey 'notifications'`, `sharedProp 'inbox'`, `crossTab true`, `poll false`, `maxToasts 5`.
  - A hidratação lê `props[sharedProp]` em cada `onPage`.
  - Os hooks usam `useSyncExternalStore` com `getServerSnapshot`.
  - Chamar um hook antes do `initNotifications` lança um erro claro ("call initNotifications() before createInertiaApp").

- [ ] **Step 1:** Testes:
  - `initNotifications` com `fakeBindings`: a prop da página hidrata a caixa; o flash vira toast; a segunda chamada devolve o mesmo client; `destroy()` solta todos os listeners.
  - React (Testing Library): um componente com `useNotifications()` mostra `counts.unread` e atualiza quando uma mensagem `arrived` chega por um adapter fake.
  - Um componente com `useToasts()` lista os toasts e some depois de `dismiss`.
  - `renderToString` de um componente com os dois hooks não lança, mesmo sem `window` (simular apagando os globals do happy-dom no teste, ou usando `react-dom/server` antes do registro).
  - Hook sem init lança a mensagem esperada.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: initNotifications and React hooks`.

### Task 8: Validação no playground e README

**Files:**
- Modify: `README.md` (seção Client: init, hooks, Transmit, polling, ponte com sonner), `CHANGELOG.md`
- Playground (git-ignored): `playground/` do Plano 1

- [ ] **Step 1:** No playground:
  - `pnpm build && pnpm pack`, reinstalar o tarball e `node ace add @adonisjs/transmit`.
  - Ligar `initNotifications({ realtime: transmitAdapter(new Transmit({ baseUrl: window.location.origin })) })` antes do `createInertiaApp`.
  - Montar um sino descartável (cerca de 80 linhas, sem commit) com `useNotifications` + `useToasts`.
- [ ] **Step 2:** Verificar no navegador (Chrome via `claude-in-chrome` ou o browser embutido, se disponíveis; senão `curl` + um script com `@adonisjs/transmit-client` em Node) e anotar cada resultado no relatório:
  - uma notificação enviada por uma rota de teste aparece em tempo real com a contagem certa;
  - marcar como lida numa aba atualiza a outra;
  - o toast de um redirect aparece uma vez;
  - um usuário logado não consegue assinar o canal de outro (400 do Transmit).
- [ ] **Step 3:** README: seção Client com o setup do `app.tsx`, a tabela de `useNotifications`/`useToasts`, Transmit vs polling, um exemplo de sino com shadcn em cerca de 30 linhas, a ponte com o sonner em cerca de 10 linhas e a nota de SSR. O CHANGELOG ganha a entrada "Unreleased".
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm build`. Esperado: tudo verde.
- [ ] **Step 5:** Commit `docs: client setup, hooks and realtime`.
