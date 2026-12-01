# adonis-inertia-notifications — Plano 1: Servidor

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o lado servidor completo do pacote: fundação no molde do `adonis-modal`, caixa de entrada (tabela, model, mixin, canal `inbox` do Facteur, manager, rotas JSON, prop compartilhada) e toasts no servidor, tudo testado com Japa.

**Architecture:** Pacote único ESM para AdonisJS v7. Um provider registra o `InboxManager` no container (`inbox.manager`), os macros (`router.notifications`, `ctx.toast`) e o middleware de toasts. O Facteur envia; o canal `inbox` grava via Lucid numa tabela própria. O formato trocado com o cliente é definido por fixtures JSON em `tests/fixtures/`, que os Planos 2 e 3 também consomem.

**Tech Stack:** AdonisJS 7, Lucid 22, @adonisjs/inertia 5, @adonisjs/session 8, @adonisjs/i18n (opcional), @facteurjs/core 2.3 + @facteurjs/adonisjs 2.1, Japa 5, better-sqlite3, tsdown, TypeScript 6.

**Spec:** `docs/superpowers/specs/2026-12-01-adonis-notifications-design.md`

**Sequência de planos:** Plano 1 (este) = servidor. Plano 2 = núcleo do cliente + React + tempo real (Transmit). Plano 3 = Vue + release 1.0. Cada plano é escrito quando o anterior terminar.

## Global Constraints

- Nome npm: `adonis-inertia-notifications`. Autor "Filipe Braida", licença MIT (`LICENSE.md`).
- Node `>=24.0.0`, `"type": "module"`, peers `@adonisjs/core ^7.0.0`, `@adonisjs/lucid ^22.0.0`, `@adonisjs/inertia ^5.0.0`, `@adonisjs/session ^8.0.0`, `@facteurjs/adonisjs ^2.1.0`, `@facteurjs/core ^2.3.0`, `@vinejs/vine ^4.0.0`; opcionais: `@adonisjs/assembler ^8.0.0`, `@adonisjs/i18n`.
- Toolchain copiada do `../adonis-modal`: scripts do `package.json`, tsdown inline, `tsc --emitDeclarationOnly`, ESLint `configPkg()`, Prettier `@adonisjs/prettier-config`, `.npmrc` com `package-lock=false`, `checks.yml` (lint, typecheck, test; Node 24; ubuntu + windows) e `release.yml` (tag `v*`, OIDC).
- Arquivos em snake_case (regra do ESLint), inclusive `.tsx`.
- Config do app: `config/inbox.ts`, chave `inbox`. **Não** usar `notifications`: é a chave do Facteur.
- Binding no container: `'inbox.manager'`.
- Tabela padrão: `inbox_notifications`. `notifiableType` padrão: `'users'`. Prefixo de rotas padrão: `/_notifications`. Prop compartilhada padrão: `inbox`. Chave de flash padrão: `notifications`. Header de toasts em JSON: `X-Notifications-Toasts`.
- `per_page` padrão 20, máximo 100. `batch` aceita no máximo 100 ids.
- Placeholders ICU `{name}`.
- Dependências de desenvolvimento além das do `adonis-modal`: `@adonisjs/lucid`, `better-sqlite3`, `@facteurjs/core`, `@facteurjs/adonisjs`, `@vinejs/vine`, `@adonisjs/i18n`, `supertest`, `tempura`, `copyfiles`. Dependência de runtime: `uuid`.
- IDs: UUID v7 (pacote `uuid`, `v7()`). A ordenação e o cursor usam o próprio id, que é ordenado por tempo.
- `tenant_id` é guardado como string não nula, `''` quando não há tenant. O serializer devolve `null`. Motivo: índice único funciona igual em SQLite e Postgres.
- Comentários explicam o porquê, em prosa, como no `adonis-modal`.

## Review Focus

1. **Acesso a item de outro usuário ou de outro tenant:** toda rota com `:id` responde 404, inclusive `open`, `complete` e `batch` (ids alheios são ignorados, sem erro). Testes no Task 8.
2. **`shareInbox` sem usuário autenticado** (página 404 renderizada antes do auth): devolve o prop como `null`, sem lançar. Teste no Task 9.
3. **Envio sem `.from(this)` nem `.type()`:** o canal lança `E_INBOX_MISSING_TYPE` com mensagem que cita os dois métodos, e nada é gravado. Teste no Task 6.
4. **`GET /:id/open` com `url` perigosa** (`javascript:`, `//evil.com`): redireciona para `/`, nunca para a url. Teste no Task 8.
5. **Toast enfileirado e resposta de render na mesma requisição:** aparece uma vez só (no render) e não reaparece na próxima requisição. Teste no Task 10.

---

### Task 1: Fundação do pacote

**Files:**
- Create: `package.json`, `tsconfig.json`, `eslint.config.js`, `.npmrc`, `.editorconfig`, `.prettierignore`, `.gitignore` (inclui `build`, `coverage`, `playground`, `tests/tmp`), `pnpm-workspace.yaml` (só `allowBuilds` para `better-sqlite3`), `LICENSE.md`, `README.md` (título, uma frase, seção Credits citando inertiaui/notifications como inspiração), `CHANGELOG.md`, `bin/test.ts`, `index.ts`, `stubs/main.ts`, `.github/workflows/checks.yml`, `.github/workflows/release.yml`
- Test: `tests/smoke.spec.ts`

**Interfaces:**
- Produces: `stubsRoot` (de `stubs/main.ts`, `import.meta.dirname`), reexportado por `index.ts`. Scripts `quick:test`, `test`, `lint`, `typecheck`, `build`.

- [ ] **Step 1:** `git init`, branch `main`.
- [ ] **Step 2:** Copiar `package.json`, `tsconfig.json`, `eslint.config.js`, `bin/test.ts`, workflows e `.npmrc` do `../adonis-modal`, trocando nome, descrição, keywords, repositório, `files` e `exports`. Exports neste plano: `.`, `./types` (`build/src/types`), `./notifications_provider` (`build/providers/notifications_provider`), `./toast_middleware` (`build/src/toast/toast_middleware`), `./services/main` (`build/services/main`), `./commands` (`build/commands/main`). Entradas do tsdown iguais aos exports. `bin/test.ts` sem happy-dom por enquanto (entra no Plano 2). Adicionar `copy:templates` (`copyfiles "stubs/**/*.stub" build`) como `postcompile`, como no `adonis-auditing`.
- [ ] **Step 3:** Escrever `tests/smoke.spec.ts`: `test('exports stubsRoot')` com `assert.isString(stubsRoot)`.
- [ ] **Step 4:** `pnpm install && pnpm test`. Esperado: lint ok, 1 teste PASS.
- [ ] **Step 5:** `pnpm typecheck && pnpm build`. Esperado: sem erros, `build/index.js` existe.
- [ ] **Step 6:** Commit `chore: scaffold package`.

### Task 2: Config, provider e service

**Files:**
- Create: `src/types.ts`, `src/define_config.ts`, `src/errors.ts`, `src/inbox/inbox_manager.ts` (esqueleto: construtor + `config`), `providers/notifications_provider.ts`, `services/main.ts`
- Modify: `index.ts`
- Test: `tests/helpers.ts`, `tests/define_config.spec.ts`, `tests/provider.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/types.ts
  export interface InboxConfig {
    table?: string; notifiableType?: string; routePrefix?: string; sharedProp?: string
    flashKey?: string; perPage?: number; maxPerPage?: number; pruneAfterDays?: number
    actions?: { unread?: boolean; archive?: boolean; delete?: boolean; complete?: boolean }
  }
  export type ResolvedInboxConfig = Required<Omit<InboxConfig, 'actions'>> & { actions: Required<NonNullable<InboxConfig['actions']>> }
  export type ToastType = 'success' | 'info' | 'warning' | 'error'
  export interface NotifiableRef { type: string; id: string; tenantId: string | null }
  ```
  `defineConfig(config: InboxConfig): ResolvedInboxConfig` com defaults: `table 'inbox_notifications'`, `notifiableType 'users'`, `routePrefix '/_notifications'`, `sharedProp 'inbox'`, `flashKey 'notifications'`, `perPage 20`, `maxPerPage 100`, `pruneAfterDays 90`, todas as `actions` `true`.
  `class InboxManager { constructor(config: ResolvedInboxConfig, db: Database, emitter: EmitterService); readonly config: ResolvedInboxConfig }`.
  Augmentation em `src/types.ts`: `ContainerBindings { 'inbox.manager': InboxManager }`.
  `services/main.ts`: `export default inbox` (padrão `app.booted` do `adonis-auditing`).
  `src/errors.ts`: `E_INBOX_MISSING_TYPE`, `E_INBOX_INVALID_CONFIG` via `createError` de `@adonisjs/core/exceptions`.
  `tests/helpers.ts`: `setupApp(opts?: { inbox?: InboxConfig; providers?: ProviderNode[] }): Promise<{ app, db }>` e `teardownApp(app)`, no molde do `../adonis-auditing/tests/helpers.ts` (SQLite `:memory:`, Lucid, migrations de `tests/migrations`), registrando também session, i18n e inertia.

- [ ] **Step 1:** Testes: `defineConfig({})` devolve exatamente os defaults acima; `defineConfig({ perPage: 50, actions: { delete: false } })` mantém os outros defaults; `perPage > maxPerPage` lança `E_INBOX_INVALID_CONFIG`. No provider: `await app.container.make('inbox.manager')` é instância de `InboxManager` e `manager.config.table === 'inbox_notifications'`; sem `config/inbox` registrado o provider usa os defaults.
- [ ] **Step 2:** `pnpm quick:test --files tests/define_config.spec.ts tests/provider.spec.ts`. Esperado: FAIL (módulos inexistentes).
- [ ] **Step 3:** Implementar os arquivos. O provider registra o singleton em `register()`, lendo `app.config.get('inbox', {})` e passando por `defineConfig` quando o valor não tiver sido resolvido.
- [ ] **Step 4:** Rodar de novo. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: config, provider and inbox service`.

### Task 3: Migration e model

**Files:**
- Create: `stubs/make/migration/inbox_notifications.stub`, `src/inbox/models/inbox_notification.ts`, `tests/migrations/1_create_inbox_notifications_table.ts` (mesmo conteúdo do stub, sem cabeçalho Edge)
- Test: `tests/inbox/model.spec.ts`, `tests/stubs.spec.ts`

**Interfaces:**
- Produces: tabela com as colunas da spec §5.3 mais as reservadas `snoozed_until`, `collapses_until` (timestamp null) e `collapsed` (json null). `id` string PK; `tenant_id` string not null default `''`; `quiet` boolean default false; `data` json not null. Índices: único `(notifiable_type, notifiable_id, tenant_id, unique_key)`; `(notifiable_type, notifiable_id, tenant_id, archived_at, id)`; `(notifiable_type, notifiable_id, read_at)`.
  `InboxNotification` (BaseModel): camelCase das colunas, `data: InboxData` e `result: InboxResult | null` com `prepare/consume` JSON tolerantes (string ou objeto, como no `sae`). `static table` vem de `inbox.config.table`: o provider faz `InboxNotification.table = config.table` no `boot()`.
  ```ts
  export interface InboxData {
    title: string; titleValues: Record<string, unknown>; body: string | null; bodyValues: Record<string, unknown>
    icon: string | null; image: string | null; url: string | null; actions: ActionData[]
    actor: { name: string; avatar: string | null } | null; toast: ToastType | null; meta: Record<string, unknown>
  }
  export interface ActionData { label: string; url: string | null; method: 'get' | 'post' | 'put' | 'patch' | 'delete'; data: Record<string, unknown> | null; external: boolean; newTab: boolean; event: string | null; payload: Record<string, unknown> | null }
  export interface InboxResult { action: number | null; message: string | null; completedAt: string }
  ```
  `InboxData` e `ActionData` vivem em `src/types.ts`.

- [ ] **Step 1:** Testes: criar e reler um `InboxNotification` preserva `data` e `result` como objetos; `consume` aceita `data` vinda como string JSON; a tabela tem as colunas reservadas (`db.connection().schema.hasColumn`); inserir duas linhas com o mesmo `(type, id, tenant '', unique_key 'k')` lança erro de unicidade. Em `tests/stubs.spec.ts`: renderizar o stub da migration com tempura (como em `../typst-report-adonisjs/tests/stubs.spec.ts`) e verificar que o destino é `database/migrations/<timestamp>_create_inbox_notifications_table.ts` e o corpo contém `inbox_notifications`.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar o stub, a migration de teste e o model.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: inbox_notifications table and model`.

### Task 4: InboxMessage e ToastAction

**Files:**
- Create: `src/inbox/inbox_message.ts`, `src/toast/toast_action.ts`
- Test: `tests/inbox/inbox_message.spec.ts`, `tests/toast/toast_action.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  class ToastAction {
    static make(label: string): ToastAction
    url(href: string): this; post(href: string, data?: object): this; put(...); patch(...); delete(...)
    external(): this; openUrlInNewTab(): this; event(name: string, payload?: object): this
    toJSON(): ActionData
  }
  class InboxMessage {
    static make(title: string, values?: Record<string, unknown>): InboxMessage
    body(text: string, values?: Record<string, unknown>): this
    url(href: string): this; action(a: ToastAction): this; actions(a: ToastAction[]): this
    icon(name: string): this; image(src: string): this; actor(a: { name: string; avatar?: string | null } | { toInboxActor(): { name: string; avatar?: string | null } }): this
    category(c: string): this; group(g: string): this; key(k: string): this; once(k: string): this
    with(meta: Record<string, unknown>): this; toast(t: ToastType): this; quiet(): this
    type(id: string): this; from(notification: object): this; useTransaction(trx: TransactionClientContract): this
    getType(): string | null; getCategory(): string | null; getGroup(): string | null
    getUniqueKey(): { key: string; mode: 'key' | 'once' } | null; isQuiet(): boolean; getTransaction(): TransactionClientContract | null
    toData(): InboxData
  }
  ```
  `from(n)` lê `n.constructor.options.identifier ?? n.constructor.name` para o tipo e `options.category` para a categoria, sem sobrescrever o que `.type()` ou `.category()` já definiram.

- [ ] **Step 1:** Testes: `toData()` de uma mensagem completa bate com `tests/fixtures/inbox_data.json` (criar a fixture neste passo, com todos os campos de `InboxData`); `make('T')` sem mais nada gera defaults `null`/`[]`/`{}`; `from()` com classe `class InvoicePaid { static options = { name: 'x', category: 'billing' } }` dá tipo `'InvoicePaid'` e categoria `'billing'`; `options.identifier = 'invoice-paid'` tem precedência sobre o nome da classe; `.type('a').from(n)` mantém `'a'`; chamar `.key()` depois de `.once()` deixa o último (`mode: 'key'`); `ToastAction.make('Ver').post('/x', { a: 1 }).toJSON()` dá `{ method: 'post', url: '/x', data: { a: 1 }, ... }`; `actor({ toInboxActor })` usa o retorno do método.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: InboxMessage and ToastAction builders`.

### Task 5: Serializer e tradução

**Files:**
- Create: `src/inbox/serializer.ts`, `tests/fixtures/inbox_item.json`, `tests/fixtures/inbox_counts.json`
- Test: `tests/inbox/serializer.spec.ts`

**Interfaces:**
- Consumes: `InboxNotification`, `InboxData` (Task 3).
- Produces:
  ```ts
  export interface InboxItem {
    id: string; type: string; category: string | null; group: string | null
    title: string; body: string | null; icon: string | null; image: string | null; url: string | null
    actions: ActionData[]; actor: { name: string; avatar: string | null } | null; toast: ToastType | null
    meta: Record<string, unknown>; readAt: string | null; seenAt: string | null; archivedAt: string | null
    result: InboxResult | null; createdAt: string
  }
  export interface InboxCounts { unread: number; unseen: number }
  export type Translator = { hasMessage(key: string): boolean; formatMessage(key: string, values?: object): string; formatRawMessage(msg: string, values?: object): string } | null
  export function serializeItem(row: InboxNotification, translator: Translator): InboxItem
  export function interpolate(text: string, values: Record<string, unknown>): string
  ```
  `InboxItem` e `InboxCounts` também vão para `src/types.ts`. Datas em ISO 8601 UTC.

- [ ] **Step 1:** Testes: uma linha conhecida serializa exatamente para `tests/fixtures/inbox_item.json`; com translator cujo `hasMessage('invoices.paid')` é true, `title` vem de `formatMessage('invoices.paid', titleValues)`; se for false, vem de `formatRawMessage(title, titleValues)`; com translator `null`, `interpolate('Fatura {number} paga', { number: 7 })` dá `'Fatura 7 paga'`, e um placeholder sem valor fica intacto (`'{x}'`); `body` nulo continua `null`.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: inbox item serializer with read-time translation`.

### Task 6: Canal `inbox` do Facteur

**Files:**
- Create: `src/inbox/inbox_channel.ts`
- Modify: `src/inbox/inbox_manager.ts` (método `store`), `index.ts` (exportar `inboxChannel`, `InboxMessage`, `ToastAction`)
- Test: `tests/inbox/inbox_channel.spec.ts`, `tests/fixtures/notifications/invoice_paid_notification.ts`

**Interfaces:**
- Consumes: `InboxMessage` (Task 4), `InboxManager` (Task 2).
- Produces:
  ```ts
  export interface InboxTargets { notifiableId: string; notifiableType?: string }
  export class InboxChannel implements Channel<{}, InboxMessage, InboxNotification | null, InboxTargets> { name = 'inbox'; send(params: ChannelSendParams<InboxMessage, InboxTargets>): Promise<InboxNotification | null> }
  export function inboxChannel(): ConfigProvider<InboxChannel>  // resolve 'inbox.manager' do container
  // InboxManager
  store(target: NotifiableRef, message: InboxMessage): Promise<InboxNotification | null>
  setBroadcaster(b: InboxBroadcaster | null): void
  export interface InboxBroadcaster { arrived(target: NotifiableRef, payload: { id: string; counts: InboxCounts }): void; changed(target: NotifiableRef, payload: { change: InboxChange; counts: InboxCounts }, exceptUid?: string): void }
  export interface InboxChange { action: 'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'complete' | 'delete' | 'update' | 'retract'; ids: string[] }
  ```
  O canal importa `kTargetSymbol` de `@facteurjs/core` (confirmar o subpath de export no `package.json` do Facteur) e augmenta `NotificationChannels` em `@facteurjs/core/types` com `inbox: InboxChannel`.
  Regras do `store`:
  - sem tipo → lança `E_INBOX_MISSING_TYPE` ("Call .from(this) or .type(id) on the InboxMessage").
  - `tenantId` do Facteur → string; `undefined` → `''`.
  - `once(k)` com linha existente → devolve `null`, não grava, não publica.
  - `key(k)` com linha existente → atualiza `data`, `category`, `group_key`, `type`, zera `read_at`, `seen_at`, `archived_at`, `result`; mantém o `id`.
  - com transação → grava nela; publica em `trx.after('commit')`. Sem transação → publica logo após gravar.
  - `quiet` → grava, não publica.
  - publicar = `broadcaster?.arrived(target, { id, counts })`. Neste plano o broadcaster é `null`; o Plano 2 liga o Transmit.

- [ ] **Step 1:** Testes, com um `Facteur` real de `@facteurjs/core` (`channels: { inbox: <canal resolvido> }`, `discoverer.searchDirectory` apontando para `tests/fixtures/notifications/`): enviar `InvoicePaidNotification` para `{ id: 1, notificationTargets: () => ({ inbox: { notifiableId: '1' } }) }` grava uma linha com `type 'InvoicePaidNotification'`, `notifiable_type 'users'`, `tenant_id ''`; `.tenant('org-9')` grava `tenant_id 'org-9'`; mensagem sem `.from()`/`.type()` faz o envio falhar com `E_INBOX_MISSING_TYPE` e a tabela continua vazia; `once('k')` duas vezes → 1 linha; `key('k')` duas vezes com títulos diferentes → 1 linha, título novo, mesmo id, `read_at` nulo; com um broadcaster fake, `quiet()` não chama `arrived`, e um envio normal chama com `counts` corretos; dentro de `db.transaction`, `arrived` só é chamado após o commit e nunca após rollback.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: Facteur inbox channel`.

### Task 7: Consultas, mixin e operações do manager

**Files:**
- Create: `src/inbox/inbox_query.ts`, `src/inbox/mixins/with_inbox.ts`
- Modify: `src/inbox/inbox_manager.ts`, `index.ts` (exportar `withInbox`)
- Test: `tests/inbox/inbox_manager.spec.ts`, `tests/inbox/with_inbox.spec.ts`

**Interfaces:**
- Consumes: `store`, `InboxBroadcaster`, `InboxChange` (Task 6); `serializeItem`, `InboxCounts` (Task 5).
- Produces (todos no `InboxManager`):
  ```ts
  query(target: NotifiableRef): ModelQueryBuilderContract<typeof InboxNotification>   // já escopado por type/id/tenant
  counts(target: NotifiableRef): Promise<InboxCounts>
  list(target: NotifiableRef, opts: { filter?: 'all' | 'unread' | 'archived'; category?: string; cursor?: string; perPage?: number }): Promise<{ rows: InboxNotification[]; nextCursor: string | null }>
  find(target: NotifiableRef, id: string): Promise<InboxNotification | null>
  mark(target: NotifiableRef, ids: string[], action: 'read' | 'unread' | 'seen' | 'archive' | 'unarchive' | 'delete', exceptUid?: string): Promise<string[]>  // ids afetados
  markAll(target: NotifiableRef, action: 'read' | 'seen' | 'archive', opts: { before?: string; category?: string }, exceptUid?: string): Promise<number>
  complete(target: NotifiableRef, ref: { id: string } | { key: string }, result: { action?: number | null; message?: string | null }, exceptUid?: string): Promise<boolean>
  update(target: NotifiableRef, key: string, message: InboxMessage | ((data: InboxData) => InboxData)): Promise<boolean>
  retract(target: NotifiableRef, key: string): Promise<boolean>
  resolveContextUsing(resolver: (ctx: HttpContext) => string | number | null | undefined | Promise<...>): void
  targetFor(ctx: HttpContext): Promise<NotifiableRef | null>   // null sem auth.user
  prune(olderThanDays?: number): Promise<number>
  ```
  Semântica:
  - `all` = não arquivadas; `unread` = `read_at` nulo e não arquivadas; `archived` = arquivadas. Ordem `id desc`; o cursor é o último id da página; a página seguinte usa `id < cursor`.
  - `perPage` limitado a `config.maxPerPage`.
  - `counts`: `unread` = `read_at` nulo e não arquivadas; `unseen` = `seen_at` nulo e não arquivadas.
  - `read` também preenche `seen_at` se estiver nulo. `unread` zera só `read_at`.
  - `markAll` com `before` afeta só `id <= before`, o que protege itens que chegaram depois de o cliente carregar a lista.
  - Toda operação que muda algo chama `broadcaster?.changed(target, { change, counts }, exceptUid)`.
  - `prune` apaga linhas com `read_at` ou `archived_at` mais antigos que N dias (padrão `config.pruneAfterDays`).
  - `targetFor`: `type` = `config.notifiableType`, `id` = `String(ctx.auth.user.id)`, `tenantId` = resultado do resolver convertido para string, ou `null`.
  `withInbox()` (mixin no padrão `withAuditable` do `adonis-auditing`) adiciona à instância: `inbox(): ModelQueryBuilderContract` (equivale a `manager.query` com o próprio id e tenant `''`) e `inboxCounts(): Promise<InboxCounts>`.

- [ ] **Step 1:** Testes: com 25 itens, `list` com `perPage: 10` devolve 10 + `nextCursor`, e a terceira página devolve 5 + `null`; `perPage: 500` vira 100; filtros `unread` e `archived` devolvem os conjuntos certos; `category` filtra; itens de outro usuário e de outro tenant nunca aparecem em `list`, `find`, `counts` e `mark`; `mark(['<id de outro usuário>'], 'read')` devolve `[]`; `markAll('read', { before: idDoMeio })` não toca itens mais novos; `read` preenche `seen_at`; `complete` por `{ id }` e por `{ key }` grava `result` com `completedAt` ISO; `update('k', fn)` altera `data` sem mexer em `read_at`; `retract('k')` apaga; `prune(30)` apaga só lidas ou arquivadas há mais de 30 dias; `targetFor` sem usuário devolve `null`; com `resolveContextUsing(() => 7)` dá `tenantId '7'`. No mixin: `user.inboxCounts()` bate com `manager.counts`.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: inbox queries, operations and withInbox mixin`.

### Task 8: Rotas HTTP

**Files:**
- Create: `src/http/routes.ts`, `src/http/inbox_controller.ts`, `src/http/validators.ts`, `src/http/safe_url.ts`
- Modify: `providers/notifications_provider.ts` (macro `Router.macro('notifications', ...)` no `boot()`), `src/types.ts` (augment `Router`)
- Test: `tests/http/routes.spec.ts`, `tests/fixtures/list_response.json`

**Interfaces:**
- Consumes: operações do manager (Task 7), `serializeItem` (Task 5).
- Produces: `router.notifications(opts?: { prefix?: string; middleware?: MiddlewareFn[] }): RouteGroup`, com rotas nomeadas `notifications.*`:

  | método e caminho | resposta 200 |
  |---|---|
  | `GET /` (`filter`, `category`, `cursor`, `per_page`) | `{ items: InboxItem[], nextCursor, counts }` |
  | `GET /counts` | `{ counts }` |
  | `GET /:id` | `{ item, counts }` |
  | `POST /:id/read`, `/unread`, `/archive`, `/unarchive`, `/delete` | `{ change, counts }` |
  | `POST /:id/complete` (`action?`, `message?`) | `{ change, counts }` |
  | `POST /read`, `/seen`, `/archive` (`before?`, `category?`) | `{ change, counts }` |
  | `POST /batch` (`action`, `ids` ≤ 100) | `{ change, counts }` |
  | `GET /:id/open` | redirect 302 para `item.url` segura, ou `/` |

  - `:id` precisa ser UUID; caso contrário, 404.
  - Ação desabilitada em `config.actions` → 404.
  - Sem `auth.user` → 401.
  - Id de outro usuário ou tenant → 404.
  - `exceptUid` vem do header `X-Transmit-Uid`, se existir.
  - Validação com VineJS (`@vinejs/vine` peer, já presente nos apps); erro → 422.
  - `safeUrl(url: string | null): string`: aceita caminho começando com `/` (mas não `//`) ou `http:`/`https:`; qualquer outra coisa → `'/'`.

- [ ] **Step 1:** Testes, via servidor HTTP real do app de teste (`app.container.make('server')` + `supertest`, ou o padrão de integração usado em `../adonis-modal/tests/modal_integration.spec.ts`), com um middleware fake que define `ctx.auth.user`: o `GET /` bate com o formato de `tests/fixtures/list_response.json`; `per_page=101` → 422; id alheio em `GET /:id`, `POST /:id/read`, `/:id/complete` e `/:id/open` → 404; `batch` com 101 ids → 422; `batch` misturando ids próprios e alheios → 200, `change.ids` só com os próprios; `config.actions.delete = false` → `POST /:id/delete` 404; `open` com `url` `javascript:alert(1)` e com `//evil.com` → `Location: /`; `open` com `/invoices/1` → `Location: /invoices/1` e o item fica lido; sem usuário → 401.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: inbox HTTP routes`.

### Task 9: Prop compartilhada e página cheia

**Files:**
- Create: `src/http/shared_props.ts`
- Modify: `index.ts` (exportar `shareInbox`), `src/inbox/inbox_manager.ts` (`page`)
- Test: `tests/http/shared_props.spec.ts`, `tests/fixtures/shared_prop.json`

**Interfaces:**
- Consumes: `targetFor`, `counts`, `list` (Task 7).
- Produces:
  ```ts
  export interface InboxSharedProp { url: string; channel: string | null; allowedActions: string[]; unread: number; unseen: number; latestIds: string[]; revision: string | null }
  export function shareInbox(ctx: HttpContext): Record<string, AlwaysProp<InboxSharedProp | null>>   // chave = config.sharedProp
  // InboxManager
  page(ctx: HttpContext, opts?: { filter?: 'all' | 'unread' | 'archived' }): Promise<{ filter: string; notifications: ScrollProp<...> }>
  ```
  - `url` = `config.routePrefix`.
  - `channel` = `null` neste plano (o Plano 2 preenche).
  - `allowedActions` = ações habilitadas em `config.actions`.
  - `latestIds` = até 5 ids mais novos não arquivados.
  - `revision` = maior `updated_at` (ISO) do destinatário, ou `null`.
  - Sem usuário → o prop vale `null` e nenhuma consulta roda.
  - `page` usa `inertia.scroll` com o paginador por cursor do Task 7. O construtor ajusta ao formato que `inertia.scroll` espera no `@adonisjs/inertia` 5.0.6 (ler `props.d.ts`).

- [ ] **Step 1:** Testes: com usuário e 3 itens não lidos, `shareInbox(ctx)` resolvido bate com `tests/fixtures/shared_prop.json` (ids e datas como placeholders checados por regex); sem `ctx.auth`, ou com `auth.user` indefinido, o valor é `null` e não lança; `sharedProp: 'notificationsInbox'` muda a chave; `page(ctx)` devolve `filter: 'all'` e um scroll prop com a primeira página.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: shared inbox prop and full-page helper`.

### Task 10: Toasts no servidor

**Files:**
- Create: `src/toast/toast.ts`, `src/toast/toast_queue.ts`, `src/toast/toast_middleware.ts`, `src/toast/flash.ts`, `tests/fixtures/toast.json`
- Modify: `providers/notifications_provider.ts` (`HttpContext.getter('toast', ..., true)`), `src/types.ts` (augment `HttpContext`), `index.ts` (exportar `Toast`, `flashToasts`)
- Test: `tests/toast/toast.spec.ts`, `tests/toast/toast_flow.spec.ts`

**Interfaces:**
- Consumes: `ToastAction` (Task 4), `config.flashKey`.
- Produces:
  ```ts
  export interface ToastData { id: string; type: ToastType; title: string; description: string | null; duration: number | null; actions: ActionData[] }
  class Toast { static make(title: string, type?: ToastType): Toast; static success/info/warning/error(title: string): Toast
    description(t: string): this; duration(ms: number | null): this; persistent(): this; id(id: string): this; action(a: ToastAction): this; toJSON(): ToastData }
  class ToastQueue { success(title: string, opts?: { description?: string }): Toast; info(...); warning(...); error(...); push(t: Toast): Toast; drain(): ToastData[]; isEmpty(): boolean }
  // ctx.toast: ToastQueue (um por requisição)
  export function flashToasts(ctx: HttpContext): Record<string, { toasts: ToastData[] }> | {}
  export default class ToastMiddleware { handle(ctx: HttpContext, next: NextFn): Promise<void> }
  ```
  - `duration` padrão 5000; `persistent()` → `null`.
  - `id` padrão: UUID v7.
  - `flashToasts` junta, nesta ordem, os toasts da sessão (`session.flashMessages.get(flashKey)`) e os da fila (`drain()`). Sem nenhum toast devolve `{}`.
  - Middleware, depois de `await next()`, se a fila não estiver vazia:
    - resposta 3xx, ou 409 com header `X-Inertia-Location` → `session.flash(flashKey, drain())`;
    - resposta JSON fora de visita Inertia (sem header `X-Inertia`) → header `X-Notifications-Toasts` com `JSON.stringify(drain())` codificado em base64;
    - qualquer outro caso → descarta.

- [ ] **Step 1:** Testes:
  - `Toast.success('Salvo').description('ok').toJSON()` bate com `tests/fixtures/toast.json`, com o id checado por regex.
  - `persistent()` dá `duration: null`.
  - Fluxo com rotas reais e session em memória:
    - rota que faz `ctx.toast.success('A')` e redireciona: a requisição seguinte, ao chamar `flashToasts`, recebe `[A]`, e a outra depois dela recebe `{}`.
    - rota que faz `ctx.toast.success('B')` e chama `flashToasts` na própria requisição (simulando o render): recebe `[B]`, e a requisição seguinte recebe `{}` (Review Focus 5).
    - rota JSON com toast: o header `X-Notifications-Toasts` decodifica para `[toast]`.
    - rota sem toast: não há header nem flash.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: server-side toasts`.

### Task 11: `configure`, stubs e comandos

**Files:**
- Create: `configure.ts`, `stubs/config/inbox.stub`, `stubs/make/notification.stub`, `commands/make_inbox_notification.ts`, `commands/inbox_prune.ts`, `commands/main.ts`
- Modify: `index.ts` (exportar `configure`)
- Test: `tests/configure.spec.ts`, `tests/commands.spec.ts`, `tests/stubs.spec.ts` (estender)

**Interfaces:**
- Consumes: `stubsRoot`, `defineConfig`, `InboxManager.prune`.
- Produces:
  - `configure(command: Configure)`, que:
    1. publica `config/inbox.ts`;
    2. publica a migration com `app.migrationsPath(<timestamp>_create_inbox_notifications_table.ts)`;
    3. faz `updateRcFile`: `addProvider('adonis-inertia-notifications/notifications_provider')` e `addCommand('adonis-inertia-notifications/commands')`;
    4. faz `registerMiddleware('router', [{ path: 'adonis-inertia-notifications/toast_middleware' }])`;
    5. imprime, via `command.logger`, os próximos passos com os trechos exatos: canal no `config/notifications.ts` do Facteur (`inbox: inboxChannel()`), `withInbox()` e `notificationTargets` no User, `router.notifications({ middleware: [middleware.auth()] })` em `start/routes.ts`, `...shareInbox(ctx)` no `share()` e `...flashToasts(ctx)` no `flash()` do middleware Inertia.
  - `node ace make:inbox-notification <name>` gera `app/notifications/<snake>_notification.ts`. A classe estende `Notification` do `@facteurjs/core`, com `static options = { name, deliverBy: { inbox: true } }` e um `asInboxMessage()` que termina em `.from(this)`.
  - `node ace inbox:prune [--days=N]` chama `prune` e imprime a quantidade apagada.
  - `commands/main.ts` é um índice estático (`getMetaData`, `getCommand`) no formato do `../adonis-auditing/commands/main.ts`.

- [ ] **Step 1:** Testes:
  - `configure.spec.ts` no molde de `../adonis-modal/tests/configure.spec.ts`, com app temporário em `tests/tmp`. Verifica que existem `config/inbox.ts` e uma migration `*_create_inbox_notifications_table.ts`, que `adonisrc.ts` contém o provider e os comandos, e que `start/kernel.ts` contém `toast_middleware`.
  - `stubs.spec.ts`: renderizar `make/notification.stub` com `name: 'InvoicePaid'` gera um arquivo com `asInboxMessage` e `.from(this)`.
  - `commands.spec.ts`: `inbox:prune --days=30` com 2 linhas antigas lidas e 1 nova apaga 2.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Rodar. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: configure hook, stubs and ace commands`.

### Task 12: Verificação no playground e README

**Files:**
- Create: `playground/` (git-ignored; app Adonis 7 que instala o pacote via `pnpm pack`, como no `adonis-modal`)
- Modify: `README.md`

- [ ] **Step 1:** `pnpm build && pnpm pack`. No playground: `node ace add ../adonis-inertia-notifications-<versão>.tgz`, `node ace migration:run`, e seguir os passos que o `configure` imprimiu. Esperado: o comando termina sem erro e a migration cria `inbox_notifications`.
- [ ] **Step 2:** No playground, criar uma notificação com `node ace make:inbox-notification InvoicePaid`, enviar via Facteur numa rota de teste e conferir:
  - `curl` autenticado em `GET /_notifications` lista o item;
  - `POST /_notifications/:id/read` zera `unread` em `counts`;
  - uma página Inertia recebe o prop `inbox`;
  - um `ctx.toast.success` antes de um redirect aparece no `flash` da página seguinte.
  Anotar no PR qualquer divergência.
- [ ] **Step 3:** README em inglês, no estilo do `adonis-modal`: Why, Requirements, Install (`node ace add`), Setup (os trechos do `configure`), Server API (tabelas de `InboxMessage`, `Toast`, manager e rotas), Configuration, Credits (inspiração: inertiaui/notifications), License. Marcar o cliente como "coming in the next release".
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm build`. Esperado: tudo verde.
- [ ] **Step 5:** Commit `docs: README for server API`.
