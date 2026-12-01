# Adoção no adonisjs-starter-kit — Plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar a camada de notificações feita à mão do `../adonisjs-starter-kit` pelo `adonis-inertia-notifications` e usar o kit (Postgres, Transmit, i18n, Storybook) como primeira validação real do pacote.

**Architecture:** O kit recebe o pacote como dependência local "injetada" do pnpm. O pnpm copia o build e resolve React e Inertia a partir do kit, então não existem duas cópias do React. O Facteur troca o canal `database` pelo `inbox`. As rotas, a contagem, o hook de canal e a autorização do Transmit feitos à mão saem. O sino e a página passam a usar `useNotifications`, mantendo o visual shadcn e as chaves de i18n do kit. Problemas do pacote achados no caminho são corrigidos no pacote, cada um com teste.

**Tech Stack:** AdonisJS 7, Postgres 18, Redis, Transmit, Facteur 2, Inertia 3 + React 19, shadcn (`@workspace/ui`), Japa, Storybook.

**Design (aprovado na conversa, 2026-12-01):** troca completa, sem migração de dados (o kit é template); dependência local injetada; seguir o `AGENTS.md` do kit.

## Global Constraints

- **Regras do kit** (`../adonisjs-starter-kit/AGENTS.md`), que valem em toda tarefa do kit:
  - copiar o exemplo mais próximo e manter o diff mínimo;
  - nunca `eslint-disable`;
  - identificadores e comentários em inglês, e texto visível só via i18n em `en` e `pt`;
  - comentário só para um porquê não óbvio;
  - `pnpm ace codegen` depois de mexer em controllers, transformers, policies, páginas ou traduções;
  - `app/core/database/schema.ts` e `.adonisjs/` são gerados e nunca editados à mão;
  - "pronto" significa `pnpm typecheck && pnpm lint`, depois o spec mais estreito, depois `pnpm test`.
- **Branch do kit:** `feat/adonis-inertia-notifications`. Commits só com autorização do autor. Nunca `--no-verify`, `push` ou `--force`.
- **Pacote:** `../adonis-notifications`. Toda correção ali segue as regras dos Planos 1 e 2a: TDD, comentários de porquê, `pnpm test && pnpm typecheck && pnpm build` verdes. Depois disso, `pnpm build` no pacote e `pnpm install` no kit para reinjetar.
- **Dependência no kit:** `apps/web/package.json` → `"adonis-inertia-notifications": "file:../../../adonis-notifications"`. No `package.json` da raiz (ou em `pnpm-workspace.yaml`, onde o pnpm 10 aceitar) vai `dependenciesMeta["adonis-inertia-notifications"].injected = true`.
- **Não usar o `pnpm dev` do autor em `:3333`.** Validação manual roda com outro `PORT` e um banco próprio (`DB_DATABASE=app_notifications_e2e`).

## Review Focus

1. **Postgres:** `key()`/`once()` (upsert), `complete` (`COALESCE`), `markAll` e `prune` rodam de verdade no Postgres. Pelo menos um spec do kit exercita cada um (Task 3).
2. **Autorização de canal:** sai o `transmit.authorize('notifications/users/:id')` do kit, e o do pacote (`notifications/:type/:id`) não conflita nem deixa brecha. O spec de realtime do kit continua provando "só o próprio canal" (Task 3).
3. **Duas cópias de React/Inertia:** os hooks do pacote funcionam no app. Um teste de story ou de navegador renderiza o sino com dados reais (Tasks 4 e 6).
4. **Toasts:** o `useFlashToasts` do kit (sonner, `flash.error`/`success`) e os toasts do pacote não aparecem duplicados nem somem (Task 4).
5. **Shutdown:** o fix `app.terminating(() => transmit.closeAllStreams())` continua no kit (Task 3).

---

### Task 1: Pacote — `transmitAdapter` aceita instância preguiçosa; CHANGELOG

**Files (pacote):** `src/client/core/realtime.ts`, `tests/client/realtime.spec.ts`, `README.md`, `CHANGELOG.md`

**Interfaces:**
- Produces: `transmitAdapter(transmit: TransmitLike | Promise<TransmitLike> | (() => Promise<TransmitLike>)): RealtimeAdapter`.
  - `uid()` devolve `null` até a instância resolver.
  - `subscribe` espera a instância antes de criar a assinatura.
  - Dispor antes da resolução não assina nada.

- [ ] **Step 1:** Testes:
  - Com uma `Promise` adiada, `subscribe` só chama `subscription().create()` depois de resolver, e `uid()` é `null` antes e o uid real depois.
  - Com uma função fábrica, a fábrica é chamada uma vez só.
  - Dispor antes de resolver não cria assinatura.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** README, seção Realtime: exemplo com `transmitAdapter(() => getTransmitSingleton())`. Também corrigir as duas linhas paradas do CHANGELOG: os exports do `./client` e "`poll` 0/false/null desliga; NaN ou negativo lança".
- [ ] **Step 5:** `pnpm test && pnpm typecheck && pnpm build`. Commit `feat: transmitAdapter accepts a lazily loaded Transmit`.

### Task 2: Kit — instalar e configurar o pacote no servidor

**Files (kit, `apps/web/`):**
- Modify: `package.json` (dependência), `../../package.json` ou `../../pnpm-workspace.yaml` (injected), `adonisrc.ts` (provider e commands, via configure), `start/kernel.ts` (toast middleware depois do session, via configure), `config/notifications.ts` (Facteur), `app/auth/models/user.ts`, `app/users/notifications/user_welcome_notification.ts`
- Create: `config/inbox.ts` (via configure), migration do `inbox_notifications` em `app/notifications/database/migrations/`, que é o lugar de migrations do módulo no kit (o configure publica em `database/migrations/`; mover para lá)

**Interfaces:**
- Consumes: `inboxChannel()`, `withInbox()` e `InboxMessage` do pacote.
- Produces:
  - Facteur `channels: { inbox: inboxChannel(), transmit? }`. O canal `transmit` do Facteur sai, porque o pacote já publica no Transmit.
  - O `databaseAdapter` fica, por causa das preferências (`notification_preferences`).
  - User: `compose(..., withInbox())` e `notificationTargets() { return { inbox: { notifiableId: String(this.id) } } }`.
  - `UserWelcomeNotification`: `deliverBy: { inbox: true }`. O `asInboxMessage()` monta `InboxMessage.make(title).body(body).url(link).from(this)`, com os textos já traduzidos que o workflow passa hoje (diff mínimo).

- [ ] **Step 1:** Instalar a dependência injetada e `pnpm install`. Conferir que `node_modules/adonis-inertia-notifications` no app é uma cópia e não um symlink para o repositório, e que só existe um `react` resolvido.
- [ ] **Step 2:** `pnpm ace configure adonis-inertia-notifications`. Mover a migration para o módulo `notifications`. Aplicar os passos que o configure imprimir.
- [ ] **Step 3:** Ajustar `config/notifications.ts`, o User e a notificação de boas-vindas.
- [ ] **Step 4:** Rodar o spec existente do workflow de boas-vindas (`grep -rn send_welcome app/**/tests`), adaptado para afirmar uma linha em `inbox_notifications` com o título esperado e `notifiable_id` do usuário. Esperado: PASS em Postgres.
- [ ] **Step 5:** `pnpm typecheck && pnpm lint`. Commit (se autorizado) `feat(notifications): deliver in-app notifications through adonis-inertia-notifications`.

### Task 3: Kit — rotas, prop compartilhada e remoção da camada feita à mão

**Files (kit, `apps/web/`):**
- Modify: `app/notifications/routes.ts`, `app/core/middleware/inertia_middleware.ts`, `app/notifications/tests/functional/notifications/{notifications,realtime}.spec.ts`
- Delete:
  - `app/notifications/{models/notification.ts, transformers/, controllers/mark_*, actions/, queries/, policies/, validators/, database/factories/notification.ts}`;
  - a migration `create_notifications_table`, só se o `databaseAdapter` do Facteur não precisar dela (conferir no código do adapter; se precisar, fica e a decisão vai para o relatório).
- Keep: `controllers/notifications_controller.ts`, reduzido a renderizar a página.

**Interfaces:**
- **Rotas:** `router.notifications({ middleware: [middleware.auth()] })`, com o prefixo padrão `/_notifications`. A página continua em `GET /notifications` (`notifications.index`). Sai o `transmit.authorize` do kit; ficam o `transmit.registerRoutes` com auth e o fix de shutdown.
- **Prop:** `inertia_middleware.share()` troca `unseenNotifications` por `...shareInbox(ctx)`, e `flash()` ganha `...flashToasts(ctx)`.
- **Specs reescritos sobre as rotas do pacote** e no Postgres. Cobrem: sem auth → 401/redirect; listar só o próprio usuário; `POST /:id/read` (marca vista também); id alheio → 404; `POST /seen`; `POST /read` com `before`; a página `/notifications` renderiza; `key()` duas vezes concorrentes mantém uma linha; `complete` grava `result` e marca lida; `inbox:prune` apaga lidas antigas (Review Focus 1).
- **Realtime spec:** o usuário verifica o próprio canal (`notifications/users/<id>`) e não o de outro, via `transmit.getManager().verifyAccess` (Review Focus 2).

- [ ] **Step 1:** Reescrever os specs como acima. Rodar. Esperado: FAIL, porque as rotas antigas ainda respondem e as novas não existem.
- [ ] **Step 2:** Aplicar rotas, middleware e remoções. `pnpm ace codegen`.
- [ ] **Step 3:** Rodar os specs do módulo. Esperado: PASS. Qualquer falha que venha do pacote → corrigir no pacote com teste, rebuild e reinstall.
- [ ] **Step 4:** `pnpm typecheck && pnpm lint && pnpm test`. Esperado: tudo verde.
- [ ] **Step 5:** Commit (se autorizado) `refactor(notifications): replace the hand-rolled inbox with the package`.

### Task 4: Kit — cliente: init, sino, página e toasts

**Files (kit, `apps/web/`):**
- Modify: `app/core/ui/app/app.tsx` (init antes do `createInertiaApp`), `app/core/ui/components/notification_bell.tsx`, `app/notifications/ui/pages/index.tsx`, `app/core/ui/hooks/use_flash_toasts.ts`, `app/core/resources/lang/{en,pt}/core.json` (só se precisar de chave nova), `apps/storybook/stories/screens/notifications.stories.tsx`
- Delete: `app/core/ui/hooks/use_notifications_channel.ts`

**Interfaces:**
- **`app.tsx`:** `initNotifications({ realtime: transmitAdapter(() => getTransmitSingleton()) })`. Depende do Task 1.
- **Sino:** mesmo visual. Os dados vêm de `useNotifications()`:
  - abrir faz `load()` + `markAllSeen()`;
  - clicar num item faz `read(id)` + `router.visit(item.url)`;
  - "marcar tudo" faz `markAllRead()`;
  - o badge mostra `counts.unseen`.
- **Página:** mesmo visual, com agrupamento por dia e filtro "não lidas". Os dados vêm de `useNotifications()` (`load(filter)`, `loadMore`). O controller só renderiza a página, e a lista vem do store (Review Focus 3).
- **Toasts:** `use_flash_toasts.ts` continua mostrando `flash.error`/`success` e passa a mostrar também os toasts do pacote via `useToasts()` → sonner, com dedupe por id (a ponte do README). Nada aparece duplicado (Review Focus 4).
- **Story:** os estados vazio, com itens e carregando, montados com um client do pacote alimentado por dados fixos. Se o pacote não tiver como injetar um client de teste, criar no pacote um helper exportado com teste e anotar no relatório.

- [ ] **Step 1:** Implementar. `pnpm ace codegen`, `pnpm typecheck && pnpm lint`.
- [ ] **Step 2:** `pnpm test:stories`. Esperado: verde, com a story do sino/página renderizando itens.
- [ ] **Step 3:** Commit (se autorizado) `feat(notifications): bell and page on the package hooks`.

### Task 5: Kit — skill `notifications`

**Files (kit):** `packages/skills/notifications/SKILL.md`

- [ ] **Step 1:** Reescrever a skill para o novo fluxo:
  - criar uma notificação com `make:inbox-notification`;
  - `asInboxMessage().from(this)`;
  - `key`/`once`/`useTransaction`;
  - enviar de um workflow;
  - ler com os hooks;
  - realtime automático;
  - testes com o Facteur fake;
  - link para o README do pacote.

  Manter o formato das outras skills do kit.
- [ ] **Step 2:** Commit (se autorizado) `docs(skills): notifications through adonis-inertia-notifications`.

### Task 6: Validação real

- [ ] **Step 1:** Servidor descartável. `DB_DATABASE=app_notifications_e2e`, `PORT=3344`, `node ace migration:fresh --seed`, e subir o app.
- [ ] **Step 2:** Rodar com Playwright (Chromium headless) e anotar evidências:
  1. Dois usuários logados em duas abas cada.
  2. Disparar um welcome por uma rota ou um comando de dev. Esperado: aparece em tempo real nas abas do destinatário, com badge certo, e nada aparece nas do outro.
  3. Marcar como lida numa aba. Esperado: atualiza a outra, sem contagem dobrada.
  4. "Marcar tudo". Esperado: badge 0 nas duas abas.
  5. Página `/notifications`: agrupamento, filtro e "carregar mais".
  6. Toast de um redirect com `ctx.toast` aparece uma vez.
  7. Desligar o servidor com abas abertas. Esperado: o processo encerra (fix de shutdown).
- [ ] **Step 3:** Para cada falha: corrigir no pacote com teste reproduzindo, ou no kit se o problema for do kit. Repetir.
- [ ] **Step 4:** Relatório final com as evidências e a lista de atritos de uso do pacote, que alimenta o Plano 2b e a `0.1.0`.
