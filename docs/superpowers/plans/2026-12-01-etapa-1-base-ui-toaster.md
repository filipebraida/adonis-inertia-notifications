# Etapa 1 — Base de UI e `<Toaster>`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar a base visual do pacote (tema, ícones, textos) e toasts completos, com um `<Toaster>` pronto para instalar e usar. O starter-kit passa a usá-lo no lugar da ponte com o sonner.

**Architecture:** A camada visual é adaptada do inertiaui/notifications (MIT) sobre o nosso motor. Os controladores de DOM ficam em `src/client/ui/`, sem framework. Os componentes React ficam em `src/client/react/`. O estilo usa Tailwind v4 com tokens próprios e um mapeamento para os tokens do shadcn. No servidor, `Toast` e `ToastAction` ganham as opções que faltam.

**Tech Stack:** React 19, Tailwind v4, `@inertiaui/vanilla` ^1.9, `tailwind-merge` ^3, Japa + happy-dom + Testing Library. No kit, Storybook e Playwright.

**Spec:** `docs/superpowers/roteiro.md` (decisões gerais) e `docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md` (itens Y1, Y2, I1, T1, T3–T10).

**Referência (somente leitura), `REF/`:** `/tmp/claude-1000/-home-filipebraida-Work-workspace-adonis-notifications/028f07db-c272-4cda-9b22-3aca6a8c7b0e/scratchpad/inertiaui-notifications/repo`. Se a pasta não existir, clonar `https://github.com/inertiaui/notifications` (tag 1.1.0) numa pasta vazia do scratchpad. Nunca executar código dela.

## Global Constraints

- **Branches:** `feat/kit-adoption` (pacote) e `feat/adonis-inertia-notifications` (kit). Nada de merge, push ou publicação. Nunca `--no-verify`.
- **Pacote:** TDD. Em cada task ficam verdes `pnpm test`, `pnpm test:pg` (com `PG_PORT=5440`), `pnpm typecheck` e `pnpm build`. Comentários em inglês explicando o porquê. Arquivos em snake_case.
- **Adaptação:**
  - Cada arquivo adaptado começa com `// Adapted from inertiaui/notifications (<caminho na REF>), MIT, © Protone Media B.V.`.
  - O `NOTICE.md` traz a licença da referência.
  - O comportamento e a acessibilidade da referência são mantidos.
  - O que muda: ligação ao nosso motor (`src/wire.ts`, stores, `runAction`, regra de URL), nomes de arquivo, tokens e atributos `data-*`.
- **Tokens:** `--color-toast-*`, `--radius-toast`, variáveis `--toast-*`. Atributos `data-toast-*`.
- **Sem servidor no cliente:** `src/client/**` não importa código de servidor nem `node:`, e não toca o DOM no import.
- **Tipos do contrato** só em `src/wire.ts`. Toda mudança ali atualiza `tests/fixtures/*.json`.
- **Testes da referência como especificação:** portar para Japa os casos de `REF/js/*.test.ts` que se aplicam a cada task. Quando o happy-dom não tiver uma API (Popover, IntersectionObserver), o teste injeta um stub. A verificação real fica para as stories e cenários do kit (Task 8).
- **Kit:** regras do `../adonisjs-starter-kit/AGENTS.md`; suíte com `DB_PORT=5440 REDIS_PORT=6390`; a falha de readiness por disco é conhecida; não mexer no `pnpm dev` do autor (:3333) nem no `.env`.

## Review Focus

1. **Toast com modal aberto:** com um `<dialog>` modal aberto (o `adonis-inertia-modal` do kit), o toast aparece por cima e é clicável (Task 8).
2. **Acessibilidade:** erros são anunciados como "assertive" e os demais como "polite"; `prefers-reduced-motion` troca o deslize por fade; F8 leva o foco à pilha e Esc sai dela (Tasks 5 e 6).
3. **Temporizadores:** pausam com o mouse em cima, com foco e com a aba oculta; nenhum timer sobra depois de fechar ou destruir (Tasks 3 e 5).
4. **URLs e ações:** toda ação de toast passa pela regra de URL (`src/url_rule.ts`) e por `runAction`, inclusive as criadas no navegador (Task 3).
5. **SSR:** importar `./react` e renderizar `<Toaster>` no servidor não lança e não toca o DOM (Task 6).

---

### Task 1: Fundação de UI — dependências, tema, ícones, textos

**Files:**
- Create: `src/client/ui/cn.ts`, `src/client/ui/icons.ts`, `src/client/ui/icon_resolver.ts`, `src/client/ui/translations.ts`, `theme.css`, `shadcn.css`, `NOTICE.md`
- Modify: `package.json` (deps `@inertiaui/vanilla`, `tailwind-merge`; `files`; exports `./theme.css`, `./shadcn.css`), `README.md` (créditos), `src/client/core/index.ts`
- Test: `tests/client/ui/{translations,icon_resolver,cn}.spec.ts`, `tests/build.spec.ts` (estender)
- Fonte na REF: `js/cn.ts`, `js/icons.ts`, `js/iconResolver.ts`, `js/translations.ts`, `react/theme.css`, `react/shadcn.css`; testes `translations.test.ts`, `iconResolver.test.ts`, `tailwind.test.ts`

**Interfaces (Produces):**
```ts
export function cn(...classes: Array<string | false | null | undefined>): string        // tailwind-merge aware of our tokens
export const icons: Record<string, string>                                              // built-in icon paths
export function setIconResolver(fn: ((icon: string, context: 'toast' | 'inbox') => unknown) | null): void
export function resolveIcon(icon: string, context: 'toast' | 'inbox'): unknown
export function setTranslations(map: Partial<Record<TranslationKey, string | ((values: Record<string, unknown>) => string)>>): void
export function trans(key: TranslationKey, values?: Record<string, unknown>): string
export type TranslationKey = /* every key of the default English table */
```
- A tabela padrão de textos é em inglês. Nesta etapa entram só as chaves de toast e as gerais; as da central entram na Etapa 2. O placeholder é `{name}`, como no resto do pacote (a referência usa `:name`).
- `theme.css` traz só os tokens e regras de toast. O bloco da central entra na Etapa 2.
- `shadcn.css` mapeia os tokens para `--popover`, `--border`, `--primary`, `--destructive` e `--radius`.

- [ ] **Step 1:** Testes.
  - `trans` devolve o texto padrão, aplica `{name}` e respeita `setTranslations` com string e com função.
  - `resolveIcon` usa o resolver quando existe e cai no ícone embutido.
  - `cn` resolve conflito entre duas classes de cor dos nossos tokens.
  - O pacote construído contém `theme.css` e `shadcn.css`, e o `package.json` os exporta.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Adaptar os arquivos e renomear os tokens.
- [ ] **Step 4:** Verde nas quatro verificações.
- [ ] **Step 5:** Commit `feat: UI foundation (theme tokens, icons, translations)`.

### Task 2: Contrato e servidor dos toasts (T1, T4)

**Files:**
- Modify: `src/wire.ts`, `src/toast/toast.ts`, `src/toast/toast_action.ts`, `src/toast/toast_queue.ts`, `src/toast/flash.ts` (tradução), `tests/fixtures/toast.json`, `README.md`, `CHANGELOG.md`
- Test: `tests/toast/{toast,toast_action,toast_flow}.spec.ts`
- Fonte na REF: `src/Toast.php`, `src/ToastAction.php`, `docs/toasts/options.md`, `docs/toasts/actions.md`

**Interfaces (Produces):**
```ts
// wire.ts
export type ToastType = 'default' | 'info' | 'success' | 'warning' | 'error' | 'loading' | (string & {})
export interface ToastData {
  id: string; type: ToastType; title: string; description: string | null
  duration: number | null | undefined        // undefined = client default, null = persistent
  actions: ActionData[]; icon: string | null; image: string | null
  progress: number | null                    // 0..1
  dismissible: boolean; position: ToastPosition | null; toaster: string | null
  data: Record<string, unknown>
}
export type ToastPosition = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'
export interface ActionData { /* existing fields */ preserveScroll: boolean; preserveState: boolean; only: string[] | null; keepOpen: boolean; altText: string | null; result: string | null }
// Toast
Toast.loading(title); Toast.make(title, type?)
.icon(name) .image(src) .progress(n) .with(data) .dismissible(flag = true) .position(p) .toaster(name)
static configureUsing(fn: ((toast: Toast) => void) | null): void     // defaults applied to every new toast
// ToastAction
.preserveScroll() .preserveState() .only(keys) .keepOpen() .altText(text) .result(text)
// ToastQueue (ctx.toast)
.loading(title, opts?)
```
- `title` e `description` aceitam chave de tradução ou texto literal, pela mesma regra do inbox (`hasMessage` → traduz; senão interpola). A tradução acontece quando o toast é entregue (flash ou header), no locale da requisição.
- `ToastType` aceita tipos próprios, como `'deployment'`.
- O campo `result` da ação passa a existir aqui; a central só o usa na Etapa 2.

- [ ] **Step 1:** Testes.
  - `toJSON` de um toast com todas as opções bate com a fixture atualizada.
  - `Toast.loading` gera `type: 'loading'` e duração persistente por padrão.
  - `configureUsing` aplica os padrões e `configureUsing(null)` os remove.
  - Um título que é chave i18n sai traduzido no flash.
  - As opções novas da ação aparecem no JSON.
  - Um `progress` fora de 0..1 é limitado ao intervalo.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Verde, incluindo os testes do cliente que usam a fixture.
- [ ] **Step 5:** Commit `feat!: toast options (loading, progress, icon, position, action flags)`.

### Task 3: Store de toasts completo (T3, T5, T6, T9)

**Files:**
- Modify: `src/client/core/toast_store.ts` (reescrito sobre a referência), `src/client/core/actions.ts`, `src/client/core/init.ts` (opções), `src/client/react/use_toasts.ts`, `src/client/react/index.ts`
- Test: `tests/client/toast_store.spec.ts` (reescrever/estender), `tests/client/toast_api.spec.ts`
- Fonte na REF: `js/toastStore.ts`, `js/toast.ts`, `js/flash.ts`, `js/actions.ts`; testes `toastStore.test.ts`, `toast.test.ts`, `flash.test.ts`

**Interfaces (Produces):**
```ts
export interface ToastOptions { /* every ToastData field, optional */ onClose?: (reason: ToastCloseReason) => void; onRemove?: () => void; politeness?: 'polite' | 'assertive' }
export type ToastCloseReason = 'timeout' | 'dismiss' | 'action' | 'replaced' | 'overflow' | 'swipe'
export interface ToastApi {
  store: ExternalStore<ToastState>              // ToastState: { toasts: VisibleToast[]; queued: number }
  show(title: string, opts?: ToastOptions): string
  default|info|success|warning|error|loading(title: string, opts?: ToastOptions): string
  update(id: string, patch: Partial<ToastOptions> & { title?: string; type?: ToastType }): void
  dismiss(id?: string, reason?: ToastCloseReason): void
  promise<T>(p: Promise<T> | (() => Promise<T>), msgs: { loading: string; success: string | ((v: T) => string); error: string | ((e: unknown) => string) }): { id: string; unwrap(): Promise<T> }
  track(visit: { onStart?; onProgress?; onSuccess?; onError?; onFinish? }, msgs): object   // wraps Inertia visit callbacks, shows upload progress
  fromHeaders(headers: Headers | Record<string, string>): void
  pause(id: string, reason?: string): void; resume(id: string, reason?: string): void
  timer(id: string): { remaining: number; paused: boolean } | null
}
export interface ToastSettings { limit: number; overflow: 'queue' | 'drop-oldest' | 'hide'; durationScale: number; autoDismiss: boolean; persistentErrors: boolean; removeDelay: number; defaultDuration: number | ((toast: ToastData) => number) }
```
- `InitOptions` ganha `toasts?: Partial<ToastSettings>`. O `maxToasts` continua aceito como apelido de `limit`.
- Toasts iguais (mesmo tipo, título e descrição, sem `id`) viram um só com contador `count` ("×2").
- Prioridade na fila: erro > aviso > toasts com ação > demais.
- A duração padrão segue a regra da referência, por tamanho do texto (5 a 12 s).
- `useToasts()` passa a expor `update`, `promise`, `timer` e `state`.

- [ ] **Step 1:** Portar os casos aplicáveis de `toastStore.test.ts` e `toast.test.ts` com temporizadores injetados: update, promise com `unwrap`, track com progresso, dedupe e contador, motivos de fechamento, fila nos três modos de `overflow`, prioridade, `persistentErrors`, `fromHeaders`, pausa por motivo.
- [ ] **Step 2:** Rodar. Esperado: FAIL.
- [ ] **Step 3:** Adaptar. Manter as fontes atuais (flash e header) e a regra de URL em `runAction`. `runAction` passa a respeitar `preserveScroll`, `preserveState`, `only` e `keepOpen`.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: full client toast API (update, promise, track, queue)`.

### Task 4: Toasts de erro de requisição (T7)

**Files:**
- Modify: `src/client/core/inertia.ts` (`onHttpException`, `onNetworkError`), `src/client/core/init.ts`, `src/client/ui/translations.ts` (textos por status)
- Test: `tests/client/error_toasts.spec.ts`, `tests/client/inertia.spec.ts`
- Fonte na REF: `js/flash.ts` (bloco de erros), `docs/toasts/configuration.md`

**Interfaces (Produces):**
- `InitOptions.errorToasts?: false | Partial<Record<403 | 419 | 429 | 500 | 503 | 'network' | 'default', string | false>>`.
  - O padrão é ligado, com os textos da tabela de traduções.
  - `false` desliga tudo; `false` num status desliga só aquele.
- Conferir no dist do `@inertiajs/core` 3.11 os nomes dos eventos (`httpException`, `networkError`) e se dá para cancelar o diálogo de erro padrão do Inertia. Quando der, o toast substitui o diálogo.

- [ ] **Step 1:** Testes.
  - Uma resposta 500 de uma visita gera um toast de erro com o texto padrão.
  - 419 usa o texto próprio.
  - Com `errorToasts: false` nada aparece.
  - Um erro de rede gera um toast.
  - Erros das rotas do inbox não geram toast, porque o store já expõe `error`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: error toasts for failed requests`.

### Task 5: Controlador do Toaster

**Files:**
- Create: `src/client/ui/toaster.ts`
- Test: `tests/client/ui/toaster.spec.ts`
- Fonte na REF: `js/toaster.ts`, `js/overlay.ts` (animação), `toaster.test.ts`

**Interfaces (Produces):**
```ts
export interface ToasterSettings { position: ToastPosition; expand: boolean; swipe: boolean; hotkey: string | false; aboveModals: boolean; offset?: string; gap?: string }
export function createToasterController(api: ToastApi, host: () => HTMLElement | null, settings: () => ToasterSettings): { mount(): () => void; onToastElement(id: string, el: HTMLElement | null): void }
```
Responsabilidades, como na referência:
- medir a pilha e publicar as variáveis CSS;
- arrastar para fechar;
- pausar com hover, com foco e com a aba oculta (retomando no mínimo 1 s depois);
- F8 leva o foco à pilha, e Esc passa ao próximo toast;
- com `aboveModals`, mover o host para dentro do `<dialog>` modal mais alto (ou popover) e voltar quando ele fecha;
- anunciar pelo `createAnnouncer`;
- respeitar `prefers-reduced-motion`.

- [ ] **Step 1:** Portar os casos de `toaster.test.ts` que rodam no happy-dom: pausa e retomada, tecla de atalho, foco, mudança de host quando um `dialog[open]` modal aparece e some, e `mount()` devolvendo um disposer que remove todos os listeners.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: toaster DOM controller`.

### Task 6: `<Toaster>` em React

**Files:**
- Create: `src/client/react/toaster.tsx`, `src/client/react/parts.tsx`, `src/client/react/classes.ts` (parte dos toasts)
- Modify: `src/client/react/index.ts`, `theme.css`
- Test: `tests/client/react/toaster.spec.tsx`
- Fonte na REF: `react/src/Toaster.tsx`, `react/src/parts.tsx`, `react/src/classes.ts`

**Interfaces (Produces):**
```tsx
<Toaster position? name? expand? swipe? hotkey? aboveModals? limit? labels? icons? iconResolver? classes?
  components?={{ [type: string]: ComponentType<{ toast: VisibleToast }> }}
  renderToast?={(toast, parts) => ReactNode} renderIcon?={(toast) => ReactNode} />
```
- A marcação e os atributos ARIA são os da referência: `section` com rótulo "(F8)", um `ol` por posição, `li` com `data-toast-id`, `data-type` e `data-state`, `role="progressbar"` e duas regiões "live" só para leitores de tela.
- `name` permite vários toasters. Um toast com `toaster: 'x'` vai para o que tiver `name="x"`.

- [ ] **Step 1:** Testes com Testing Library.
  - Um toast aparece com título, descrição, ação e botão de fechar.
  - O tipo de erro sai na região "assertive".
  - `components` troca a renderização por tipo.
  - `renderToast` recebe as partes.
  - Clicar na ação chama `runAction` e fecha o toast, a não ser que a ação tenha `keepOpen`.
  - `renderToString` sem `window` não lança.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Adaptar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: <Toaster> component`.

### Task 7: Ajudas de teste para apps (T10)

**Files:**
- Create: `src/testing/main.ts`, `src/testing/toasts.ts`
- Modify: `package.json` (export `./testing`), `README.md`
- Test: `tests/testing/toasts.spec.ts`

**Interfaces (Produces):**
```ts
export function readToasts(response: { headers: Record<string, string | string[] | undefined>; body?: unknown }): ToastData[]   // header + Inertia flash payload
export function assertToast(assert: Assert, response, expected: Partial<ToastData> | ((t: ToastData) => boolean)): void
export function assertNoToasts(assert: Assert, response): void
```
Servem tanto para respostas JSON (header) quanto para respostas Inertia (`flash.notifications.toasts`).

- [ ] **Step 1:** Testes: os três helpers contra respostas reais das rotas de teste (JSON e Inertia).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Verde.
- [ ] **Step 5:** Commit `feat: testing helpers for toasts`.

### Task 8: Kit — `<Toaster>` no lugar do sonner, validação no navegador, documentação

**Files (kit):** CSS de entrada (imports de `theme.css`/`shadcn.css` e `@source`), layout onde fica o Toaster, `app/core/ui/hooks/use_flash_toasts.ts` (o que sobrar), stories, `packages/skills/notifications/SKILL.md`
**Files (pacote):** `README.md` (seção Toasts completa, instalação do tema), `CHANGELOG.md`, `docs/superpowers/roteiro.md` (estado)

- [ ] **Step 1:** Reinjetar o pacote: build, `pnpm install` no kit e limpeza dos caches do Vite.
  - No CSS do kit: `@import 'adonis-inertia-notifications/theme.css'`, `@import 'adonis-inertia-notifications/shadcn.css'` e `@source` apontando para `node_modules/adonis-inertia-notifications/build/src/client`.
  - Montar `<Toaster />` no layout.
  - `flash.error`/`flash.success` do kit passam a usar `toast.error`/`toast.success` do pacote, e o sonner sai do fluxo de notificações. Remover a dependência só se nada mais no kit a usar.
- [ ] **Step 2:** Stories no kit: todos os tipos, com ação, com progresso, pilha com 5 ou mais, e erro de requisição. `pnpm test:stories` verde.
- [ ] **Step 3:** Cenários de navegador (Playwright, servidor descartável como nas rodadas anteriores). Repetir os 12 cenários existentes e acrescentar:
  - **(13)** com um modal do `adonis-inertia-modal` aberto, um toast aparece por cima, é clicável e fecha (Review Focus 1);
  - **(14)** F8 foca a pilha e Esc sai dela;
  - **(15)** o toast pausa com o mouse em cima;
  - **(16)** uma resposta 500 gera um toast de erro;
  - **(17)** `toast.promise` vai de "carregando" a "sucesso".
- [ ] **Step 4:** Verificações finais nos dois repositórios, README e CHANGELOG, e `roteiro.md` com a Etapa 1 marcada como feita. Commits nos dois repositórios.
- [ ] **Step 5:** Relatório com as evidências e a lista de atritos encontrados, que alimenta o plano da Etapa 2.
