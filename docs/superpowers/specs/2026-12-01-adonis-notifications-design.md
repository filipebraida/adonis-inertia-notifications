# adonis-inertia-notifications — Design

Data: 2026-12-01
Status: rascunho para aprovação (revisado após análise do código do Facteur, Inertia e Transmit)

## 1. Intenção

Criar uma lib própria de notificações para AdonisJS v7 + Inertia. O [inertiaui/notifications](https://github.com/inertiaui/notifications) (Laravel, MIT) serve só como base de ideias e de estrutura: quais recursos existem, como as peças se dividem, como a API do desenvolvedor se lê. Nomes, formato de dados e código são nossos, pensados para o Adonis, o Facteur e os apps do autor. O molde de pacote é o `adonis-inertia-modal`.

**Por quê:** cinco apps (`peticao-ia`, `sae`, `adonisjs-starter-kit`, `guild`, `id-verde`) usam o Facteur para enviar notificações e reimplementam à mão a mesma camada de "caixa de entrada" (model, migrations, 4–5 endpoints, prop compartilhada, hook do Transmit, sino React de ~250 linhas). Essas cópias já divergiram em nomes de canal, prop e rota, e uma delas (`peticao-ia`) não autoriza o canal SSE: qualquer usuário logado pode assinar o canal de outro. O pacote passa a ser dono dessa camada.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos (v1, "núcleo")**
- Toasts disparados do servidor (flash do Inertia) e do cliente.
- Caixa de entrada: armazenar, listar (com paginação por cursor), contar (não vistas / não lidas), marcar vista/lida/não lida, arquivar, excluir, ações por item.
- Entrega via **canal `inbox` do Facteur** (`asInboxMessage()`).
- Prop compartilhada com contagens, lista carregada sob demanda via JSON.
- Tempo real via `@adonisjs/transmit`, com canal autorizado pelo próprio pacote e payload real (item + contagens), mais sincronização entre abas.
- Componentes prontos React (`<Toaster>`, `<NotificationCenter>`, `<NotificationList>`) + hooks headless; Vue na sequência, no mesmo pacote.
- Suporte a tenant/contexto (`tenantId` do Facteur), necessário para o `guild`.

**Não-objetivos da v1** (fases posteriores, ver §7): preferências com UI, digests, horário de notificação, pausa, anúncios, Web Push, `collapse`/`unlessReadWithin`, snooze, mute.

**Anti-objetivos**
- Reimplementar o sistema de notificações (definição, envio, canais externos): isso é do Facteur.
- Exigir que cada app copie componentes ou rotas: o problema atual.
- Canal de tempo real sem autorização, ou nome de canal definido pelo app sem validação.
- Copiar código, nomes ou formato de dados do original por fidelidade. Vale o que fizer sentido para o Adonis e para os apps.

## 3. Restrições

- AdonisJS v7 (`@adonisjs/core ^7`, `assembler ^8`, `lucid ^22`, `inertia ^5`), Inertia.js v3, React 19, Vue 3, Node ≥ 24, ESM.
- `@facteurjs/adonisjs ^2.1` / `@facteurjs/core ^2.3` como peer.
- `@adonisjs/transmit ^3` opcional; sem ele, as contagens atualizam a cada visita Inertia ou por polling.
- Lucid não tem relações polimórficas: o destinatário é guardado como `notifiable_id` (texto), igual ao Facteur.
- Tailwind v4 no app (os componentes usam utilitários + tokens no padrão shadcn).

## 4. Abordagens consideradas

**Envio**
- **A — Em cima do Facteur (escolhida).** O pacote registra um canal `inbox` no Facteur. É a mesma ideia do original, que entra como canal no sistema de notificações do Laravel. A migração dos apps é direta, e preferências por categoria, `critical`, `deliverBy.if`, `shouldSend` e fila ficam com o Facteur.
- B — Sistema próprio (`Notification` com `via()`, registro de canais, fila). Controle total, mas duplica o Facteur. Descartada.
- Verificado no código do Facteur 2.3: um canal é `{ name, send(params) }` na config. O Facteur chama `notification[`as${Capitalized}Message`]`, o que dá `asInboxMessage()`. `send` recebe `{ to, message, targets, tenantId }`. Limitações: `send()` não recebe a classe da notificação nem uma transação, e não existe atraso por canal. O tipo e a transação são resolvidos pelo pacote (§5.3). O atraso por canal (`unlessReadWithin`) fica para a fase 7.

**Frontend**
- **A — Componentes prontos (escolhida)**, como no `adonis-inertia-modal`: núcleo TS independente de framework + hooks + componentes estilizados, personalizáveis por `classes`, slots e render props.
- B — Núcleo headless + componentes via registry shadcn: volta a copiar código em cada app. Descartada.
- C — Só headless: o mesmo problema de hoje. Descartada.

## 5. Design

### 5.1 Pacote e layout

Pacote único (sem workspaces), modelado no `adonis-modal`, com `adonis-auditing` como referência de config, mixin e migration. Nome: **`adonis-inertia-notifications`** *(decisão minha, para espelhar `adonis-inertia-modal`; trocar se preferir `@filipebraida/...`)*.

```
index.ts  configure.ts  styles.css
providers/notifications_provider.ts
services/main.ts                     # inbox manager via container
commands/ (make:inbox-notification, inbox:prune) + commands/main.ts
stubs/{main.ts, config/notifications.stub, make/migration/inbox_notifications.stub, make/notification.stub}
src/
  define_config.ts  types.ts  augment.ts
  inbox/ (inbox_message.ts, inbox_channel.ts, inbox_manager.ts, models/inbox_notification.ts, mixins/with_inbox.ts, serializer.ts)
  toast/ (toast.ts, toast_action.ts, flash.ts)
  http/ (routes.ts, controllers/*, shared_props.ts)
  realtime/ (transmit_broadcaster.ts, authorize.ts)
  client/core/   # stores, http, realtime, cross-tab, config, icons, i18n
  client/react/  # Toaster, NotificationCenter, NotificationList, NotificationItem, hooks
  client/vue/    # mesmos nomes, render functions
tests/ (server, client, fixtures/*.json)
```

Exports: `.`, `./types`, `./notifications_provider`, `./services/main`, `./commands`, `./react`, `./vue`, `./styles.css`. Toolchain igual ao `adonis-modal`: tsdown + `tsc --emitDeclarationOnly`, Japa + c8 + happy-dom, ESLint `configPkg()`, Prettier `@adonisjs/prettier-config`, `checks.yml`/`release.yml` (tag, OIDC). Playground git-ignored com app Adonis 7, como no modal.

### 5.2 API do desenvolvedor (servidor)

```ts
// config/facteur.ts
import { inboxChannel } from 'adonis-inertia-notifications'
channels: { inbox: inboxChannel(), mail: channels.mail() }
// inboxChannel() devolve um config provider, como os canais do @facteurjs/adonisjs

// app/notifications/invoice_paid_notification.ts
export default class InvoicePaidNotification extends Notification<User, { invoice: Invoice }> {
  static options = { name: 'Fatura paga', category: 'billing', deliverBy: { inbox: true, mail: true } }

  asInboxMessage() {
    return InboxMessage.make('Fatura {number} paga', { number: this.params.invoice.number })
      .body('Pago no cartão.')
      .url(router.makeUrl('invoices.show', [this.params.invoice.id]))
      .action(ToastAction.make('Enviar recibo').post(`/invoices/${id}/receipt`))
      .icon('receipt').actor(this.params.payer).toast('success')
      .from(this)
  }
}

await facteur.notification(InvoicePaidNotification).params({ invoice }).to(user).send()

// Model
class User extends compose(BaseModel, withInbox()) {
  notificationTargets() { return { inbox: { notifiableId: String(this.id) } } }
}
await user.inbox().unread().paginate(...)    // query scoped
await user.inboxCounts()                      // { unread, unseen }
```

`InboxMessage` v1: `make(title, replacements?)`, `body`, `url`, `action(s)`, `icon`, `image`, `actor`, `category`, `group`, `key` (upsert), `once` (idempotente), `with(meta)`, `toast(type)`, `quiet`. Também tem `type(id)` e `useTransaction(trx)`. Fora da v1: `collapse`, `unlessReadWithin`, `mention`.

**Tipo e transação** *(decisão minha)*:
- **Tipo.** O Facteur não passa a notificação para `send()`. Escutar `facteur:message:sending` não serve: o Facteur não espera o evento, e o emitter do Adonis entrega aos ouvintes de forma assíncrona, então o `send` do canal pode rodar antes. O tipo vem de `.from(this)`, que lê `identifier` (ou o nome da classe) e `category` de `static options`, ou de `.type(id)` explícito. Sem nenhum dos dois, o canal falha com erro claro. É o mesmo padrão do canal `database` do Facteur, que exige `.setType()`. Fora do pacote: abrir um PR no Facteur para passar a notificação ao `send()`, o que tornaria o `.from(this)` opcional.
- **Transação.** `.useTransaction(trx)` grava dentro da transação e só publica no Transmit em `trx.after('commit')`.

**Toasts no servidor.** Macro `ctx.toast` no `HttpContext`:
```ts
ctx.toast.success('Salvo', { description }).action(ToastAction.make('Ver').url(u))
return response.redirect().back()
```
- No `@adonisjs/inertia` 5, o campo `flash` da página é alimentado pelo método `flash(ctx)` do middleware Inertia do app (o `inertia.flash()` recebe uma função, não chave e valor).
- Os toasts ficam numa fila no `ctx`. Se a resposta for um redirect, a fila vai para a sessão (`session.flash`), por isso `@adonisjs/session` é peer. Se for um render na mesma requisição, a fila sai direto.
- O app inclui `...flashToasts(ctx)` no `flash()` do seu middleware. O helper junta os toasts vindos da sessão com os da requisição atual, sob a chave configurável (`notifications` por padrão). O `configure` imprime o trecho.
- Para respostas JSON, os toasts vão num header `X-Notifications-Toasts`.

**Helpers do manager** (`services/main`): `inbox.markAsRead`, `inbox.update(key, ...)`, `inbox.retract(key, user)`, `inbox.complete(key, msg)`, `inbox.resolveContextUsing(ctx => ...)`, `inbox.page(ctx)` (scroll prop do Inertia para página cheia).

### 5.3 Dados

Tabela `inbox_notifications` (nome configurável), publicada por stub de migration no `configure`:

| coluna | tipo |
|---|---|
| id | uuid (v7) PK |
| notifiable_type | string, default configurável (`users`) |
| notifiable_id | string, idx |
| tenant_id | string null |
| type | string (identifier do Facteur) |
| category, group_key | string null |
| unique_key | string null, unique com notifiable_id + tenant_id |
| data | json `{title, body, translate, icon, image, url, actions, actor, toast, meta}` |
| quiet | bool |
| read_at, seen_at, archived_at | timestamp null |
| result | json null |
| created_at, updated_at | timestamp |

Índices: (notifiable_type, notifiable_id, tenant_id, archived_at, created_at), (notifiable_type, notifiable_id, read_at).

**Relação com o banco do Facteur.** O pacote não usa o `DatabaseAdapter` do Facteur para notificações: a interface dele só grava `content`, `type`, `status` e `tags`, e não comporta `key`, `once` nem arquivamento. O app troca o canal `database` pelo `inbox`. O `databaseAdapter` do Facteur continua sendo usado só para preferências (tabela `notification_preferences`), se o app quiser.

**Destinatário** *(decisão minha)*: guardar `notifiable_type` custa pouco e evita colisão se um app um dia notificar times. Hoje todos os apps notificam só usuários. Nas rotas, o padrão é `notifiable = auth.user` (tipo vindo da config, id `String(user.id)`), e o tenant vem de `inbox.resolveContextUsing(ctx => ...)`. O `guild` usaria a organização atual.

**Formato de dados** *(decisão minha)*: o formato trocado entre servidor e cliente é nosso e só tem os campos da v1. Ele fica descrito em fixtures JSON próprias (`tests/fixtures/*.json`), verificadas tanto pelo serializer do servidor quanto pelos stores do cliente. Essa ideia de fixture compartilhada vem do original. Na v1, `group` é só um rótulo guardado, sem agregação.

**Colunas reservadas** *(decisão minha)*: `snoozed_until`, `collapses_until` e `collapsed` entram na migration v1, sem uso, para evitar migrations extras nas fases seguintes.

**Estados:** unseen/seen (badge) é separado de unread/read, que é separado de archived. Os apps já usam unseen, seen e read; arquivar é novo.

### 5.4 HTTP

`router.notifications({ prefix: '/_notifications', middleware: [middleware.auth()] })` (macro no Router) *(nomes: decisão minha)*. Todas as respostas JSON trazem `counts`, e os POSTs também trazem `change`. Tudo é escopado ao usuário autenticado e ao contexto; id de outro usuário retorna 404.

v1: `GET /` (filter `all|unread|archived`, category, cursor, per_page ≤ 100), `GET /counts`, `GET /:id`, `POST /:id/{read,unread,archive,unarchive,complete,delete}`, `POST /{read,seen,archive}` (com `before`/`ids` contra corridas), `POST /batch`, `GET /:id/open` (marca lida + redirect). Ações desabilitadas na config retornam 404.

**Prop compartilhada:** `inbox` (nome configurável) como `inertia.always()`, com `{url, channel, user, allowedActions, categories, unread, unseen, latestIds, revision}`. Só contagens; a lista vem via JSON quando o painel abre. Exposta por `shareInbox(ctx)`, que o app espalha no `share()` do seu `inertia_middleware`. O `configure` imprime o trecho. *(Decisão minha: explícito em vez de auto-registrado, porque em Adonis o share já vive no middleware do app.)*

### 5.5 Tempo real

- Canal padrão `notifications/users/:id` (ou `.../tenants/:tenant/users/:id` com contexto). O provider registra o `transmit.authorize` correspondente, para que o app não possa esquecer.
- O canal `inbox`, ao gravar, publica `{event: 'arrived', id, counts}` (exceto `quiet`). O cliente busca `GET /:id`, e o item já vem traduzido no locale de quem lê *(decisão minha: no processo que envia não se sabe o locale de quem vai ler.)* O uid da conexão para o `broadcastExcept` depende de o `@adonisjs/transmit-client` expor esse valor; isso ainda não foi verificado e é o primeiro item a confirmar na fase 5. As ações publicam `{event: 'changed', change, counts}` excluindo a conexão de origem (uid do Transmit enviado em header).
- Envio após commit quando houver transação (`trx.after('commit')`).
- O cliente sincroniza abas por `BroadcastChannel` e refaz as contagens ao reconectar.
- O core do cliente fala com uma interface `RealtimeAdapter`. A implementação para Transmit vem inclusa, e a interface fica aberta para outras.

### 5.6 Cliente

Escrito por nós, aproveitando do original a ideia de um núcleo independente de framework: stores externos (`inboxStore`, `toastStore`) com `subscribe/getSnapshot`, consumidos via `useSyncExternalStore` (React) e `shallowRef` (Vue).

```ts
initNotifications({ flashKey, inbox: { realtime: transmitAdapter(transmit), poll } })
<Toaster />  <NotificationCenter href="/notifications" />  <NotificationList data="notifications" />
const { counts, items, markAllAsRead, archive, runAction, loadMore } = useNotifications()
toast.success('Copiado'); toast.promise(p, {...})
```

Atualizações otimistas com rollback. Ícones via `setIconResolver` (lucide no app). Textos via `setTranslations`. Recursos de browser (título com contagem, som, badge do app) ficam opcionais.

### 5.7 i18n

`title`/`body` são guardados como chave + replacements e traduzidos na leitura, no locale do leitor, quando `@adonisjs/i18n` estiver presente; sem ele, o texto é literal. Os placeholders são ICU `{name}`, o formato do `@adonisjs/i18n`. Se o título não for uma chave existente (`i18n.hasMessage`), vale o texto literal com os replacements interpolados, *(decisão minha)*.

### 5.8 Testes

- Servidor: Japa + IgnitorFactory + SQLite em memória; canal inbox via Facteur real; controllers via HttpContextFactory; `configure.spec.ts`.
- Formato de dados: fixtures JSON próprias, verificadas pelo serializer do servidor e pelos stores do cliente.
- Cliente: happy-dom + Testing Library (React) e vue/test-utils.
- E2E manual no playground.

## 6. Fora deste plano

A migração dos apps (`adonisjs-starter-kit` primeiro, depois os outros) é um plano separado, feito depois da 1.0. Este plano cobre só o pacote. A validação antes da 1.0 acontece no playground.

## 7. Fases

1. **Fundação:** scaffold no padrão do modal, provider, config, configure + stubs, CI.
2. **Toasts:** servidor (flash/header) + core + React `<Toaster>`.
3. **Inbox servidor:** migration, model, mixin, canal Facteur, manager, rotas, prop compartilhada.
4. **Inbox cliente React:** stores, `<NotificationCenter>`, `<NotificationList>`, hooks.
5. **Tempo real:** Transmit, autorização, cross-tab.
6. **Vue:** paridade dos componentes. → **release 1.0**
7. Depois: snooze/mute/collapse/`unlessReadWithin`, preferências (UI sobre as preferências do Facteur), anúncios, digests, Web Push (avaliar o canal webpush do Facteur).

## 8. Deixado para o construtor

Nomes internos de arquivos e classes, a estratégia de cursor (created_at + id), o formato exato do header do uid do Transmit e os detalhes de estilo dos componentes, desde que respeitem o formato de dados das fixtures. O README credita o inertiaui/notifications como inspiração.

## 9. Revisão de escopo após o Plano 1 (2026-12-01)

Aprovada pelo autor depois que o servidor ficou pronto.

- **Ordem por risco.** O tempo real (Transmit) é a parte que ainda não rodou em produção. Por isso vem primeiro.
  - **Plano 2a:** broadcaster do Transmit no servidor, núcleo do cliente (caixa de entrada, toasts, tempo real, sincronização entre abas) e hooks React. Não inclui componentes visuais.
  - **Plano 2b:** componentes prontos (`<NotificationCenter>`, `<NotificationList>`, `<Toaster>`), CSS e acessibilidade.
- **Hooks são API de primeira classe.** Apps com o próprio shadcn montam o sino com `useNotifications`/`useToasts`. Os componentes prontos são para quem não quer montar nada.
- **Toaster mínimo.** Fora da 1.0: empilhamento elaborado, swipe, `toast.promise`, som, contagem no título e badge do app. O README mostra a ponte com o sonner.
- **Vue sob demanda.** A 1.0 sai com React. O núcleo independente de framework mantém o Vue possível, e o Plano 3 só acontece quando houver pedido.
- **Estilo (2b).** CSS puro com prefixo `in-` e variáveis que leem os tokens do shadcn (`var(--popover)`, `var(--radius)`…), como no `adonis-modal`. Não depende do Tailwind do app.
- **Dropdown (2b).** Usa a API nativa `popover` mais um posicionamento próprio, sem dependências.
- **Validação cedo.** Uma versão `0.x` pode ser publicada para testar no starter-kit depois da 2a, se o autor quiser.
