# Etapa 3 — Ciclo de vida do item (soneca, silenciar, agrupar, `key` + `once`, importar, limite)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O usuário adia uma notificação e ela volta como nova; silencia uma conversa; vê "Sophie e mais 3" em vez de quatro linhas. O app passa a poder combinar `key()` com `once()`, importar notificações antigas e limitar o barulho por categoria. Os botões de soneca e silenciar aparecem nos componentes e funcionam no starter-kit.

**Architecture:** A lista continua ordenada pelo `id` (UUIDv7). Tudo que "volta ao topo" (fim da soneca, agrupamento, substituição por `key`) troca o `id` da linha por um novo e avisa o cliente com `arrived { id, replaces }`. A soneca não precisa de agendador: a consulta de contagem, que já roda em toda leitura, diz se há soneca vencida e quando vence a próxima. O silenciar ganha a tabela `inbox_mutes`. O estado de agrupamento e a lista de `once` de uma linha com `key` ficam na coluna JSON `collapsed`, lida e escrita em JavaScript depois de um `SELECT` com trava, sem funções JSON de banco.

**Tech Stack:** o das Etapas 1 e 2, mais `@adonisjs/limiter` como dependência opcional (peer) para o limite por categoria.

**Pré-requisito:** Etapa 2 concluída.

**Spec:** `docs/superpowers/roteiro.md`, o mapa de lacunas (`docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`, itens S3, S4, S6, S7, N3, N5, N6, N8, N9, N12, C1, X1) e o levantamento desta etapa, `docs/superpowers/notes/2026-12-02-etapa-3-levantamento.md`. O levantamento traz, por recurso, os arquivos e linhas da referência, o que já temos e os testes da referência que servem de especificação. Cada task aponta a seção dele que deve ser lida.

**Referência (somente leitura), `REF/`:** a mesma das etapas anteriores.

## Decisões de desenho (as marcadas com ⚠ divergem da referência; o autor confirmou as duas em 2026-12-02)

1. **Voltar ao topo = `id` novo.** A referência muda `created_at`; nós ordenamos por `id`. Uma linha que volta ao topo recebe um `v7()` novo no mesmo `UPDATE`, e a mensagem de chegada leva `replaces: <id antigo>`. `inbox.update(key)` continua editando no lugar, sem mexer em lido/visto. Custo: o `id` antigo deixa de existir; `GET /:id/open` (e `GET /:id`) com um `id` antigo segue até o item enquanto esse `id` está entre os últimos 20 do item e o item entre os 200 mais novos do usuário; fora disso responde 404 (corpo JSON), sem redirecionar para a lista. Os últimos 20 ids antigos ficam em `collapsed.ids`. (emendado em 2026-12-02 após a revisão final)
2. **Substituição por `key()` volta ao topo como não lida** (igual à referência; hoje fica no lugar). Quem quer progresso no lugar usa `inbox.update(key)`.
3. **Fim da soneca sem agendador.** A leitura traz de volta as sonecas vencidas do próprio usuário; o cliente arma um temporizador em `counts.wakeAt` e chama `refresh()`. Há também o comando `node ace inbox:unsnooze`, opcional, para quem quer cron. Sem aba aberta e sem cron, a notificação volta na próxima visita (igual à referência sem o comando).
4. ⚠ **Silenciar vale por tenant.** Na referência vale para o usuário inteiro. Aqui toda leitura já é por tenant, então silenciar `discussion:3` no tenant A não silencia no B.
5. **Silenciar e `once` nos outros canais.** O canal `inbox` sempre respeita. Para pular e-mail e os demais canais, o app usa o mixin `withInboxRules()` na classe de notificação (o Facteur não tem gancho global). `mention()` atravessa o silenciar; `critical` do Facteur também (faz o papel de "categoria travada" até a Etapa 4).
6. ⚠ **Chegada silenciosa.** Uma notificação limitada pelo `throttle`, ou enviada com `quiet()`, passa a anunciar `arrived { quiet: true }`: o sino conta e a lista mostra, sem toast e sem `onArrival`. Na referência (e hoje, no `quiet()`) nada é anunciado e as abas abertas ficam com a contagem velha.
7. **Limite por categoria** usa `@adonisjs/limiter` como peer opcional. Configurar `throttle` sem o limiter instalado é erro no boot.
8. **Importar** gera o `id` a partir de `(sentAt, sha256(sourceId))`: ordena pela data original e reimportar não duplica.
9. **Agrupamento e reenvio de job.** O Facteur não dá um id de notificação, então um job reexecutado conta duas vezes no total do grupo. Aceito e documentado.
10. **Migrações.** O stub de criação é atualizado para apps novos, e um segundo stub, `inbox_lifecycle`, altera tabelas já criadas (`configure` publica quando falta). O kit recebe a alteração como migração nova.
11. **`actions.snooze` e `actions.mute` ligadas por padrão,** como na referência.
12. **Soneca de no máximo 366 dias** (a coluna `TIMESTAMP` do MySQL acaba em 2038).

## Global Constraints

- Todas as das Etapas 1 e 2: branches (`feat/kit-adoption`, `feat/adonis-inertia-notifications`), nada de merge, push ou publicação; TDD; contrato só em `src/wire.ts`; adaptação com crédito no topo do arquivo e no `NOTICE.md`; testes da referência como especificação; regras do kit (`AGENTS.md`, nunca ler `.env`, não tocar no `pnpm dev` da porta 3333).
- **Verificações do pacote em toda task:** `pnpm test`, `PG_PORT=5440 pnpm test:pg`, `pnpm typecheck`, `pnpm build`.
- **MySQL:** as tasks 1, 2, 3, 4, 5, 6 e 8 mexem em SQL ou em migração e rodam também `pnpm test:mysql` num MySQL 8 temporário (docker, `tmpfs`), removido ao fim da task. Regras: nenhum índice passa de 3072 bytes; sem índice parcial; sem função JSON de banco; `forUpdate()` só fora do SQLite.
- **Datas vindas de agregados** (`MIN(snoozed_until)`) são interpretadas pela mesma convenção de `sqlDateTime` (`src/inbox/inbox_query.ts`), com teste nos três bancos.
- **Mensagens novas de tempo real** só existem para o cliente depois de aceitas em `isRealtimeMessage` (`src/client/core/realtime.ts`) e no leitor de `cross_tab.ts`. Toda task que cria ação ou campo inclui esse teste.
- **Controle só aparece quando a ação está em `allowedActions`.** Com `actions.snooze: false`, as sonecas já feitas ainda terminam no horário; com `actions.mute: false`, as linhas de `inbox_mutes` ficam, mas nada é mostrado como silenciado.
- **Larguras:** colunas de dono com 100 caracteres, como no stub atual.
- **Textos:** chaves novas em `src/client/ui/translations.ts` com placeholders `{nome}`; o kit acrescenta pt e en.

## Review Focus

1. **Troca de `id`:** depois de uma soneca vencida, de um agrupamento ou de uma substituição por `key`, a linha aparece uma vez só, no topo, em todas as views e em outra aba; a contagem não dobra; uma ação em andamento sobre o `id` antigo termina como "sumiu", sem erro na tela (Tasks 2 e 9).
2. **Duas leituras ao mesmo tempo com soneca vencida:** a linha volta uma vez só e gera um anúncio só (Task 3).
3. **Isolamento:** soneca, silenciar, agrupamento e importação nunca leem nem alteram linha de outro usuário ou tenant; silenciar no tenant A não afeta o B (Tasks 3, 4, 6).
4. **`key` + `once`:** repetir o mesmo `once` não substitui nem anuncia; uma linha gravada só com `once()` nunca é substituída por um `key()` de mesmo texto; duas primeiras gravações simultâneas resultam em uma linha (Task 5).
5. **Relógio do cliente adiantado ou atrasado:** o servidor decide o que está em soneca; o temporizador do cliente só dispara uma recarga (Tasks 3 e 9).
6. **Hidratação:** "Em soneca até 9:00" e os textos de atores não causam aviso de hidratação em build de desenvolvimento (Tasks 11 e 13).

## Aprendizados da Etapa 2 (valem como requisitos aqui)

- **Recarga em segundo plano mescla, não substitui.** Qualquer caminho novo que recarregue (o temporizador da soneca) usa `refresh()`/`reload()` existentes; não cria outro caminho de busca.
- **Passo por `id`.** O store reconcilia buscas com ações locais por um registro de passos por `id`. `replaces` precisa encerrar o passo do `id` antigo e transferir o que couber para o novo.
- **Silenciar é por grupo, não por `id`.** Segue a mesma ideia com um mapa de revisão por grupo, para uma busca antiga não desfazer o silenciar.
- **Ordem real dos eventos nos testes.** Testes de página montam o componente antes de entregar o evento de página do Inertia, na ordem em que o navegador faz.
- **Teste que prova pouco.** Cada teste novo diz, no nome ou num comentário de uma linha, qual mudança de produção o faria falhar; a revisão confere.
- **MySQL desde o começo.** SQL novo roda nos três bancos na própria task, não no fim.
- **Texto renderizado no servidor** vem do provedor (`labels`/`locale`); componente novo não lê tradução por outro caminho.
- **`check()` de rolagem** é coalescido com `requestAnimationFrame`; nada novo roda a cada evento de rolagem.
- **Erro de ação sem lista montada** vira toast (já existe); as ações novas entram na mesma regra, e as automáticas (acordar soneca) não geram toast.
- **Cenários de navegador** rodam em inglês e em pt-BR.

## Pendências herdadas da Etapa 2 (entram nesta etapa, na task indicada)

- **Requisição sem tempo limite (Task 9):** `src/client/core/http.ts` não tem timeout; um POST pendurado mantém o passo do item aberto. Acrescentar tempo limite (padrão 30 s, configurável em `initNotifications`) que encerra como falha. Teste: requisição que nunca responde termina em `actionError` e libera `pendingActions`.
- **Aviso de falha para "visto" automático (Task 9):** com a lista na tela, a falha do envio automático de "visto" mostra a faixa "não foi possível atualizar". Ações automáticas (visto, acordar soneca) não mostram faixa nem toast; tentam de novo na próxima oportunidade. `markAllSeen()` chamado pelo app continua silencioso; documentar.
- **Item novo com `id` mais antigo que a última linha carregada (Task 2):** hoje não aparece no topo. Com a troca de `id` o caso deixa de existir para substituições; o teste da Task 2 cobre a chegada de um item importado (id antigo) com a lista aberta: não entra no topo, e `loadMore` o traz.
- **Cauda da lista depois de recarga mesclada (Task 9):** a recarga em segundo plano relê só a primeira página; uma linha da cauda alterada enquanto o tempo real estava fora continua velha. Ao reconectar depois de perda de mensagens, marcar a cauda como "a conferir" e relê-la quando o usuário rolar até ela. Teste com duas páginas e uma mudança perdida na segunda.
- **Sem correção prevista, só registradas:** Esc fora do painel é bloqueado por outro popover ou diálogo aberto que não contenha o sino (falha para o lado seguro); a detecção de página restaurada do cache depende de um detalhe interno do Inertia 3.11, fixado por teste, a conferir a cada atualização do Inertia.

---

### Task 1: Contrato, configuração e migrações

**Ler:** levantamento §0, §8.

**Files:**
- Modify: `src/wire.ts`, `src/inbox_scope.ts`, `src/define_config.ts`, `src/types.ts`, `src/http/validators.ts`, `src/http/shared_props.ts`, `src/inbox/models/inbox_notification.ts`, `stubs/make/migration/inbox_notifications.stub`, `configure.ts`, `tests/migrations/1_create_inbox_notifications_table.ts`, `tests/helpers.ts`
- Create: `stubs/make/migration/inbox_lifecycle.stub`, `src/inbox/models/inbox_mute.ts`, `tests/migrations/2_inbox_lifecycle.ts`
- Test: `tests/wire.spec.ts`, `tests/define_config.spec.ts`, `tests/http/validators.spec.ts`, `tests/configure.spec.ts`, `tests/types/inbox_page_props.ts`

**Interfaces — Produces:**
- `InboxItem`: `snoozedUntil: string | null`, `muted: boolean`, `actors: { name: string; avatar: string | null }[]`, `actorCount: number`, `total: number` (sempre presentes).
- `InboxChange.action` ganha `'snooze' | 'unsnooze' | 'mute' | 'unmute'`; campos `until?: string`, `group?: string`.
- `InboxCounts.wakeAt?: string`.
- `RealtimeMessage` `arrived`: `replaces?: string`, `quiet?: true`.
- `ScopeFilter`, `INBOX_FILTERS` e `NotificationListPageProps.filter`: `'all' | 'unread' | 'snoozed' | 'archived'`.
- Config: `actions.snooze` e `actions.mute` (padrão `true`); `throttle?: Record<string, { limit: number; seconds: number }>`; `throttleStore?: string`; `mutesTable` (padrão `'inbox_mutes'`).
- `allowedActions()` inclui `snooze`, `unsnooze`, `mute`, `unmute` quando ligadas.
- Banco: coluna `throttled boolean not null default false`; índices `inbox_notifications_snoozed (notifiable_type, notifiable_id, tenant_id, snoozed_until)` e `inbox_notifications_collapse (notifiable_type, notifiable_id, tenant_id, group_key, collapses_until)`; tabela `inbox_mutes (id, notifiable_type 100, notifiable_id 100, tenant_id 100 default '', group_key 255, created_at)` com único `inbox_mutes_unique` nas quatro colunas.
- Modelo: `collapsed` tipado como `CollapsedState = { v: 1; actors?: StoredActor[]; actorKeys?: string[]; total?: number; keyed?: true; once?: string[]; ids?: string[] } | null`.

- [ ] Testes de `defineConfig`: `throttle` com categoria desconhecida, `limit` 0 ou `seconds` negativo lançam `E_INBOX_INVALID_CONFIG`; `actions.snooze`/`mute` padrão `true`; `mutesTable` padrão.
- [ ] Testes dos validadores: `snoozeValidator` recusa `until` no passado (tolerância de 60 s), recusa mais de 366 dias, aceita ISO com fuso; `batchValidator` exige `until` só quando `action` é `snooze`; `listValidator` aceita `filter=snoozed`.
- [ ] Teste de tipos: `NotificationListPageProps` aceita `filter: 'snoozed'`.
- [ ] Teste de `configure`: publica `inbox_lifecycle` quando a migração de criação existe e ele não; não publica duas vezes.
- [ ] Implementar; a migração de teste aplica as duas (criação antiga + alteração) num grupo de testes e só a criação nova no outro, e os dois esquemas resultantes têm as mesmas colunas e índices.
- [ ] Rodar as verificações, mais `pnpm test:mysql`. Commit.

### Task 2: Troca de `id` no servidor e `replaces` no cliente

**Ler:** levantamento §1.

**Files:**
- Modify: `src/inbox/inbox_manager.ts`, `src/http/inbox_controller.ts`, `src/client/core/inbox_store.ts`, `src/client/core/inbox_reducers.ts`, `src/client/core/realtime.ts`, `src/client/core/cross_tab.ts`, `src/client/core/arrival_toasts.ts`
- Test: `tests/inbox/rekey.spec.ts`, `tests/http/open.spec.ts`, `tests/client/core/inbox_replaces.spec.ts`, `tests/client/core/realtime.spec.ts`

**Interfaces — Produces:**
- Manager (privado, usado pelas Tasks 3, 5 e 6): `#bump(trx, row, patch): Promise<{ id: string; replaces: string }>` — grava `patch` com `id = v7()`, `created_at = now`, acrescenta o `id` antigo em `collapsed.ids` (máximo 20) e devolve os dois ids. `#announce(target, id, { replaces?, quiet? })`.
- Manager (público): `findByAnyId(target, id): Promise<InboxNotification | null>` — procura pelo `id` atual e, se não achar, por `collapsed.ids` nas 200 linhas mais recentes do dono, em JS.
- `GET /:id/open` com `id` antigo redireciona para o destino da linha atual, enquanto esse `id` está entre os últimos 20 do item e o item entre os 200 mais novos do usuário; fora disso (e para um `id` nunca visto) responde 404 (corpo JSON), sem redirecionar para a lista. Não existe `config.pageUrl`. (emendado em 2026-12-02 após a revisão final)
- Store: ao receber `arrived { id, replaces }`, remove o `id` antigo de todas as views, encerra o passo e as `pendingActions` dele, e trata o novo como chegada normal (respeita `holdArrivals`). Toast de chegada do `id` antigo é substituído, não duplicado.

- [ ] Teste do manager: `#bump` exercitado por um método de teste interno (`__bumpForTest`, só exportado em `tests/`) — a linha muda de `id`, sobe na ordenação, `collapsed.ids` guarda o antigo e corta em 20.
- [ ] Teste `open`: `id` antigo → 302 para o destino da linha; `id` nunca visto → comportamento atual.
- [ ] Testes do store: chegada com `replaces` de um item carregado (uma linha só, no topo); de um item não carregado; com ação pendente no `id` antigo (a ação termina sem `actionError`); com `holdArrivals` ligado (o antigo sai, o novo fica pendente em "N novas"); em outra aba via `cross_tab`.
- [ ] Teste de `isRealtimeMessage`: aceita `replaces` string e `quiet: true`; recusa `replaces` não string.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 3: Soneca no servidor (S3, S6, C1)

**Ler:** levantamento §2 (A, C, D). Especificação: testes de soneca de `REF/tests/InboxTest.php` e `REF/tests/InboxContextTest.php` listados lá.

**Files:**
- Modify: `src/inbox/inbox_manager.ts`, `src/inbox/inbox_query.ts`, `src/inbox/serializer.ts`, `src/http/routes.ts`, `src/http/inbox_controller.ts`, `src/http/shared_props.ts`, `providers/notifications_provider.ts`
- Create: `commands/inbox_unsnooze.ts`
- Test: `tests/inbox/snooze.spec.ts`, `tests/http/snooze.spec.ts`, `tests/commands/inbox_unsnooze.spec.ts`

**Interfaces — Produces:**
- `inbox.snooze(target, ids: string[], until: Date, exceptUid?)`, `inbox.unsnooze(target, ids, exceptUid?)`, `inbox.wake(target): Promise<number>` (traz de volta as vencidas do dono; devolve quantas), `inbox.wakeAll(): Promise<number>` (todos os donos, em lotes de 200; usado pelo comando).
- Rotas `POST /:id/snooze { until }`, `POST /:id/unsnooze`; `/batch` aceita `snooze` (com `until`) e `unsnooze`. 404 com `actions.snooze: false`.
- Regras: "ativa" = não arquivada e (`snoozed_until` nulo ou `<= agora`). Lista `all`/`unread`/abas, contagens, `markAll`, `archiveAll` e `latestIds` usam "ativa". Filtro `snoozed` = não arquivada e `snoozed_until > agora`. Com `actions.snooze: false`, `filter=snoozed` cai em `all`.
- Contagem: a mesma consulta devolve `due` (vencidas) e `wake` (`MIN` das futuras) → `counts.wakeAt`.
- `wake`: para cada linha vencida, transação com trava (fora do SQLite), reconfere que continua vencida com o mesmo `snoozed_until`, `#bump` com `snoozed_until = null`, `read_at = null`, `seen_at = null`, e anuncia `arrived { id, replaces }`. É chamada antes da leitura em `index`, `counts`, `show`, `inbox.page()` e na prop compartilhada, só quando `due > 0`, nunca dentro da transação de quem chamou.

- [ ] Testes do manager: soneca tira da lista e das contagens; item em soneca não é marcado por `markAll`; arquivado + soneca aparece só em arquivadas e não volta; soneca vencida volta no topo, não lida e não vista, com `id` novo; duas chamadas simultâneas de `wake` trazem a linha uma vez e anunciam uma vez; soneca refeita depois da leitura das vencidas não é trazida; `wakeAt` é a menor data futura e some quando não há; `wakeAt` correto com o processo em fuso diferente de UTC; isolamento por dono e tenant.
- [ ] Testes HTTP: rotas, 404 com a ação desligada, 422 para `until` inválido, lote, `filter=snoozed`, `GET /` com soneca vencida já devolve a linha de volta e `counts` sem `due`.
- [ ] Teste do comando: `inbox:unsnooze` traz as vencidas de dois donos e imprime o total.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 4: Silenciar no servidor (S4, N6)

**Ler:** levantamento §3. Especificação: `REF/tests/MuteTest.php`.

**Files:**
- Modify: `src/inbox/inbox_message.ts`, `src/inbox/inbox_manager.ts`, `src/inbox/serializer.ts`, `src/inbox/inbox_channel.ts`, `src/http/routes.ts`, `src/http/inbox_controller.ts`, `index.ts`
- Create: `src/inbox/with_inbox_rules.ts`
- Test: `tests/inbox/mute.spec.ts`, `tests/http/mute.spec.ts`, `tests/inbox/with_inbox_rules.spec.ts`, `tests/inbox/inbox_message.spec.ts`

**Interfaces — Produces:**
- `InboxMessage.mention(flag = true)`, `isMention()`, `isCritical()` (lido de `static options.critical` em `from()`).
- `inbox.mute(target, group)`, `inbox.unmute(target, group)`, `inbox.isMuted(target, group)`, `inbox.mutedGroups(target, groups: string[]): Promise<Set<string>>`.
- `store()` devolve `null` sem gravar quando: há grupo, o grupo está silenciado, não é menção, não é crítica e `actions.mute` está ligada.
- `serializeItem(row, translator, tabs, extras?: { muted?: boolean })`; lista, página, `show` e chegada calculam `muted` com uma consulta por página.
- Rotas `POST /:id/mute`, `POST /:id/unmute`: 404 com a ação desligada ou item sem grupo. Resposta e anúncio: `changed { action: 'mute' | 'unmute', ids: [], group }`, contagens inalteradas.
- `withInboxRules(Base)`: mixin para classes de notificação do Facteur; `shouldSend()` devolve `false` quando o canal `inbox` recusaria por silenciar ou por `once` repetido; guarda a mensagem na instância para `asInboxMessage()` rodar uma vez.

- [ ] Testes do manager: silenciar duas vezes é idempotente; itens já existentes continuam; novo envio do grupo não grava; menção e crítica gravam; outro grupo grava; tenant A não afeta B; `actions.mute: false` grava e serializa `muted: false` sem apagar as linhas de mute.
- [ ] Testes HTTP: rotas, 404 sem grupo, anúncio com `group` e `ids: []`.
- [ ] Testes do mixin com um canal falso ao lado do `inbox`: grupo silenciado não chama nenhum canal; menção chama os dois; `asInboxMessage()` é chamado uma vez.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 5: `key` + `once` juntos (N3)

**Ler:** levantamento §5. Especificação: `REF/tests/DeliveryTest.php:275-588`.

**Files:**
- Modify: `src/inbox/inbox_message.ts`, `src/inbox/inbox_manager.ts`, `src/inbox/with_inbox_rules.ts`, `README.md`
- Test: `tests/inbox/key_once.spec.ts`, `tests/inbox/inbox_message.spec.ts` (o teste "last of key/once wins" é substituído)

**Interfaces — Produces:**
- `InboxMessage`: campos separados; `getKey()`, `getOnce()`; `getUniqueKey()` continua (devolve `key ?? once`), marcado como obsoleto.
- `store()`:
  - só `once`: como hoje;
  - `key` (com ou sem `once`), primeira vez: insere ignorando conflito, com `collapsed = { v: 1, keyed: true, once: once ? [once] : [] }`;
  - `key`, linha existe: transação com trava. Linha não marcada `keyed` e com `collapsed` não nulo → `null`. `once` já em `collapsed.once` → `null`. Senão `#bump` com tipo, categoria, grupo, dados, `read_at`/`seen_at`/`archived_at`/`snoozed_until`/`result` nulos, `once` acrescentado, e anúncio com `replaces`.
  - Linha antiga (gravada antes desta etapa) com `unique_key` e `collapsed` nulo é tratada como `keyed` quando a mensagem tem `key()`; comentário explica.
- Agrupamento (`collapse()`) junto com `key()` ou `once()` lança `E_INBOX_INVALID_MESSAGE` (a Task 6 usa).

- [ ] Testes: `key` + `once` novo substitui e sobe; mesmo `once` de novo não substitui nem anuncia; `once` sozinho nunca é substituído por `key` igual; substituição desarquiva, tira da soneca e limpa o resultado; `inbox.update(key)` continua no lugar e não mexe em lido; duas primeiras gravações simultâneas (Postgres e MySQL) resultam em uma linha; linha antiga com `collapsed` nulo é substituída.
- [ ] Implementar. Atualizar o README (`key`/`once`). Verificações + MySQL. Commit.

### Task 6: Agrupar com atores (N5)

**Ler:** levantamento §4. Especificação: `REF/tests/CollapseTest.php`.

**Files:**
- Modify: `src/inbox/inbox_message.ts`, `src/inbox/inbox_manager.ts`, `src/inbox/serializer.ts`, `src/i18n.ts`, `src/errors.ts`
- Test: `tests/inbox/collapse.spec.ts`, `tests/inbox/serializer.spec.ts`

**Interfaces — Produces:**
- `InboxMessage.collapse(minutes = 60)`, `getCollapseMinutes()`; `actor({ name, avatar?, key? })` e `toInboxActor()` podendo devolver `key` (padrão `name:<name>`).
- `store()` de mensagem com `collapse()`: exige `group()`; procura a janela aberta do dono (mesmo grupo, `collapses_until > agora`, ativa), com trava; se achar, `#bump` com os dados novos, `read_at`/`seen_at`/`result` nulos e `collapsed` mesclado (ator para a frente sem repetir, `actors` até 5, `actorKeys` sem limite como hash curto de 16 caracteres, `total + 1`); senão insere com `collapses_until = agora + minutos` e `total: 1`.
- Serializer: `actors`, `actorCount`, `total`; linha simples dá `actors = actor ? [actor] : []`, `actorCount` 1 ou 0, `total` 1. `{actors}` entra nos valores de título e corpo como texto localizado, a menos que a mensagem tenha definido `actors`.
- Texto de `{actors}` no servidor: chaves `inbox.actors_one`, `inbox.actors_two`, `inbox.actors_many`; sem tradutor ou sem a chave, usa o inglês: `{name}`, `{name} and {other}`, `{name} and {count, plural, one {# other} other {# others}}`.

- [ ] Testes: segundo envio na janela vira uma linha com dois atores, no topo e não lida; mesmo ator duas vezes conta uma; sexto ator mantém 5 em `actors` e `actorCount` 6; depois da janela, linha nova; não agrupa em linha arquivada, em soneca ou de outro tenant; `collapse()` sem grupo ou com `key`/`once` lança; texto de `{actors}` para 1, 2 e 5 atores, em inglês e com tradutor pt.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 7: Limite por categoria e chegada silenciosa (N12)

**Ler:** levantamento §7. Especificação: `REF/tests/DeliveryTest.php:630-722`.

**Files:**
- Modify: `src/inbox/inbox_manager.ts`, `providers/notifications_provider.ts`, `package.json` (peer opcional `@adonisjs/limiter`), `README.md`
- Create: `src/inbox/throttle.ts`
- Test: `tests/inbox/throttle.spec.ts`, `tests/provider.spec.ts`

**Interfaces — Produces:**
- `createThrottle(limiter, config): { hit(target, category): Promise<boolean> }` — `true` quando passou do limite. Chave: `inbox:<type>:<id>:<tenant>:<category>`.
- O manager chama `hit` depois de gravar, substituir ou agrupar com sucesso (nunca para quem perdeu a corrida, nem na importação); grava `throttled` na linha; anuncia `arrived { quiet: true }` quando limitada ou `quiet()`.
- Boot: `throttle` configurado sem limiter no container → `E_INBOX_INVALID_CONFIG` com a instrução de instalar.

- [ ] Primeiro passo: confirmar no código do `@adonisjs/limiter` instalado no kit o nome do binding e os campos de `LimiterResponse`, e anotar no relatório.
- [ ] Testes com um limiter em memória: com `limit: 2`, o terceiro envio grava com `throttled: true` e anuncia `quiet`; categoria sem limite não é contada; cada entrega agrupada conta; importação não conta; `quiet()` sem limite anuncia `quiet`.
- [ ] Teste do provider: erro no boot sem limiter.
- [ ] Implementar. README: aviso de store compartilhado (redis ou banco) com vários processos. Verificações. Commit.

### Task 8: Importar notificações antigas (N9) e ações por `key` para todos (N8)

**Ler:** levantamento §6; gap map N8. Especificação: `REF/tests/DeliveryTest.php:741-790`, `REF/tests/UpdateAndRetractTest.php`.

**Files:**
- Modify: `src/inbox/inbox_manager.ts`, `README.md`
- Test: `tests/inbox/import.spec.ts`, `tests/inbox/by_key_all.spec.ts`

**Interfaces — Produces:**
- `inbox.import(target, message, { sourceId: string; sentAt: Date; readAt?: Date | null }): Promise<InboxNotification | null>` e `inbox.importMany(target, rows[])` em lotes de 200. `id = v7({ msecs: sentAt, random: sha256(sourceId)[0..16] })`; `created_at = sentAt`, `seen_at = sentAt`, `read_at = readAt`, `updated_at = readAt ?? sentAt`. Insere ignorando conflito de `id` e de `unique_key`. Sem anúncio, limite, silenciar ou agrupamento.
- `inbox.updateAll(key, message | (row) => message)`, `inbox.retractAll(key)`, `inbox.completeAll(key, result)`, `inbox.revertResultAll(key)`: agem em todas as linhas com aquele `unique_key`, de todos os donos, em lotes, e anunciam por dono.

- [ ] Primeiro passo: teste que `v7` com `msecs` e `random` fixos devolve sempre o mesmo `id` e que ele ordena por `sentAt`.
- [ ] Testes de importação: datas e estados como informados (não lida 1, não vista 0); nada é anunciado; reimportar não duplica e preserva uma leitura feita depois; `once` que o usuário já tem não é importado; o tenant vem do alvo.
- [ ] Testes de "para todos": três donos com a mesma `key`; `retractAll` remove as três e anuncia três vezes, uma por dono; `updateAll` não mexe em lido nem na posição.
- [ ] Implementar. README com o laço de importação a partir da tabela `notifications` do Facteur. Verificações + MySQL. Commit.

### Task 9: Store do cliente — soneca, silenciar, filtro, temporizador

**Ler:** levantamento §2 (cliente), §3 (cliente). Especificação: `REF/js/inbox.test.ts` (linhas de soneca) e `REF/js/mute.test.ts`.

**Files:**
- Modify: `src/client/core/inbox_store.ts`, `src/client/core/inbox_reducers.ts`, `src/client/core/realtime.ts`, `src/client/core/cross_tab.ts`, `src/client/core/action_error_toasts.ts`, `src/client/react/use_notifications.ts`
- Test: `tests/client/core/inbox_snooze.spec.ts`, `tests/client/core/inbox_mute.spec.ts`, `tests/client/core/realtime.spec.ts`

**Interfaces — Consumes:** contrato da Task 1, `replaces` da Task 2.
**Produces:**
- `InboxFilter` ganha `'snoozed'`; `InboxBatchAction` ganha `'snooze' | 'unsnooze'`.
- API da view: `snooze(id, until: Date)`, `unsnooze(id)`, `batch('snooze', ids, { until })`, `mute(item)`, `unmute(item)`.
- `isSnoozed(item, now: Date): boolean` exportado de `inbox_reducers.ts`.
- Otimista: soneca de item ativo não lido dá não lidas −1 (e não vistas −1 se não visto) e tira o item das views `all`/`unread`/aba; entra na view `snoozed` se estiver carregada. Silenciar altera `muted` de todos os itens carregados do grupo, em todas as views, sem mexer em contagem; mapa de revisão por grupo impede que uma busca antiga desfaça.
- Temporizador: em `min(counts.wakeAt, menor snoozedUntil carregado)`, limitado a 24 dias, chama `refresh()`; rearmado a cada contagem nova; cancelado quando o store é descartado. Falha dessa recarga não gera toast.

- [ ] Testes de soneca: deltas e rollback em falha; item em soneca não é afetado por `markAllRead`; view `snoozed` lista só os em soneca; mudança `snooze` vinda de outra sessão; temporizador dispara `refresh()` em `wakeAt` (relógio falso) e é rearmado; relógio do cliente adiantado não mostra como ativo o que o servidor ainda lista como soneca.
- [ ] Testes de silenciar: otimista em todas as views; rollback; busca antiga não desfaz; mudança `mute` de outra aba.
- [ ] `isRealtimeMessage` e `cross_tab` aceitam as ações e campos novos.
- [ ] Implementar. Verificações. Commit.

### Task 10: UI independente de framework — controles, opções de soneca, atores, textos

**Ler:** levantamento §2 (UI), §4 (cliente). Adaptado de `REF/js/inbox.ts:1883-1912` e `:2184-2202`, `REF/js/notificationCenter.ts`.

**Files:**
- Modify: `src/client/ui/inbox_item.ts`, `src/client/ui/inbox_header.ts`, `src/client/ui/notification_center.ts`, `src/client/ui/icons.ts`, `src/client/ui/translations.ts`, `NOTICE.md`
- Test: `tests/client/ui/inbox_item.spec.ts`, `tests/client/ui/inbox_header.spec.ts`, `tests/client/ui/notification_center.spec.ts`, `tests/client/ui/translations.spec.ts`

**Interfaces — Produces:**
- `ItemControl` ganha `'snooze' | 'unsnooze' | 'mute' | 'unmute'`. `itemControls(item, allowed, { filter, now })`: soneca só em item não arquivado; na aba `snoozed` vira "tirar da soneca"; silenciar só com `item.group !== null`.
- `batchControls` ganha soneca (ou tirar da soneca na aba `snoozed`). Silenciar não entra em lote.
- `type SnoozeOption = { key: string; label: string; until: Date }`; `snoozeOptions(labels, now): SnoozeOption[]` — "Mais tarde hoje" = +3 h, só se ainda for hoje; "Amanhã" = 9:00; "Semana que vem" = próxima segunda 9:00, omitida quando segunda é amanhã. `snoozeTime(until, now, locale): string`.
- `stackedActors(item)` (os 3 mais novos), `actorsText(labels, item): string | undefined` (indefinido com menos de 2 atores).
- `inboxTabs` inclui `snoozed` em terceiro lugar quando permitido. Tecla `H` → soneca do item focado.
- Ícones `snooze`, `unsnooze`, `mute`, `unmute`. Textos: `inbox_snoozed`, `inbox_snooze`, `inbox_unsnooze`, `inbox_snooze_selected`, `inbox_unsnooze_selected`, `inbox_snooze_until`, `inbox_snoozed_until` (`Snoozed until {time}`), `inbox_snooze_later_today`, `inbox_snooze_tomorrow`, `inbox_snooze_next_week`, `inbox_empty_snoozed`, `inbox_mute`, `inbox_unmute`, `inbox_muted`, `inbox_actors_and_other`, `inbox_actors_and_others`.

- [ ] Testes de `snoozeOptions` em horários-limite (22h, domingo, segunda); `snoozeTime` hoje e outro dia; controles por estado do item; abas; tecla `H`; `actorsText` para 1, 2 e 6 atores.
- [ ] Implementar. Verificações. Commit.

### Task 11: React — `NotificationItem`, `SelectionBar`, central e página

**Ler:** `REF/react/src/NotificationItem.tsx:96-106, 166-193, 246-310`, `REF/react/src/SelectionBar.tsx:57-64`. Requisitos de marcação: os mesmos da Etapa 2 (arquivo `component-requirements` reproduzido no brief pelo controlador).

**Files:**
- Modify: `src/client/react/notification_item.tsx`, `src/client/react/selection_bar.tsx`, `src/client/react/notification_center.tsx`, `src/client/react/notification_list.tsx`, `src/client/react/inbox_header.tsx`, `src/client/react/parts.tsx`, `theme.css`, `shadcn.css`, `NOTICE.md`
- Test: `tests/client/react/notification_item.spec.tsx`, `tests/client/react/selection_bar.spec.tsx`, `tests/client/react/notification_center.spec.tsx`, `tests/client/react/notification_list.spec.tsx`

**Interfaces — Produces:**
- Prop `snooze?: (now: Date) => SnoozeOption[]` em `NotificationCenter`, `NotificationList` e `SelectionBar` (padrão `snoozeOptions`).
- `NotificationItem`: botão de soneca (`aria-expanded`) abre um grupo de opções na própria linha, que recebe o foco; Tab passa de um horário ao outro (as setas não fazem parte do padrão; emendado em 2026-12-02 após a revisão final); Esc fecha o grupo e devolve o foco ao botão, sem fechar o painel; na aba `snoozed` o botão tira da soneca; linha "Em soneca até {time}" no lugar do tempo relativo, com `suppressHydrationWarning`; botão de silenciar e nota "Conversa silenciada"; avatares empilhados e texto de atores.
- `NotificationList` ganha relógio por minuto (o do painel já existe) e aceita `?filter=snoozed` na URL.

- [ ] Testes: abrir opções, escolher uma chama `snooze(id, until)` com a data da opção; Esc no grupo não fecha o painel; teclado `H`; lote com soneca; aba Soneca com estado vazio; silenciar alterna rótulo e nota; sem `snooze`/`mute` em `allowedActions` nenhum controle aparece; atores empilhados; SSR da linha de soneca sem diferença de marcação além do texto de hora.
- [ ] Implementar. Verificações. Commit.

### Task 12: Auxiliares de teste e documentação do pacote (X1)

**Files:**
- Modify: `src/testing/*`, `README.md`, `CHANGELOG.md`, `docs/superpowers/roteiro.md` (estado)
- Test: `tests/testing/*.spec.ts`

**Interfaces — Produces:** `assertSnoozed(target, id)`, `assertNotSnoozed`, `assertMuted(target, group)`, `assertNotMuted`, no mesmo estilo dos auxiliares existentes.

- [ ] Testes dos auxiliares (passam e falham com mensagem clara).
- [ ] README: soneca (incluindo "como volta" e o comando), silenciar (mixin e o que vale só no inbox), agrupar, `key` + `once`, importar, limite, migração `inbox_lifecycle`. CHANGELOG. Commit.

### Task 13: Kit — soneca e silenciar funcionando, validação no navegador

**Ler:** levantamento §9.

**Files (kit):**
- Create: `apps/web/app/notifications/database/migrations/<ts>_inbox_lifecycle.ts` (emendado em 2026-12-02 após a revisão final: o kit segue a própria regra — a migração de criação é atualizada, sem migração de alteração)
- Modify: `apps/web/config/inbox.ts`, `apps/web/app/users/models/user.ts` (`toInboxActor()` com `key`), as notificações existentes (grupo onde fizer sentido), `apps/web/app/core/ui/app/notifications.tsx` e `apps/web/app/notifications/resources/lang/{en,pt}/notifications.json` (textos novos e `inbox.actors_*`), `apps/web/app/notifications/tests/functional/**`, `apps/storybook/stories/screens/notifications.stories.tsx`, `packages/skills/notifications/SKILL.md`
- Create: uma notificação real com grupo e agrupamento (por exemplo, "fulano entrou no time", `group('team:<id>')`, `collapse()`, `actor(user)`), com teste.

- [ ] Reinjetar o pacote; migrar (`migration:fresh`, com a migração de criação atualizada); typecheck, lint e testes do kit.
- [ ] Testes funcionais: rotas de soneca e silenciar; filtro `snoozed`; contagem sem os itens em soneca; soneca vencida volta na leitura; grupo silenciado não grava; `key` + `once` (atualiza o teste existente).
- [ ] Stories: item em soneca, conversa silenciada, item agrupado com atores, aba Soneca.
- [ ] Cenários de navegador (inglês e pt-BR), salvos em `run-etapa3.log`:
  - soneca pelo sino: a contagem cai e o item aparece na aba Soneca da página;
  - opção curta de soneca (+1 min pela prop `snooze`, numa página de teste temporária): o item volta no topo, não lido, sem recarregar a página, e gera toast de chegada conforme a configuração;
  - o mesmo com duas abas abertas: volta uma vez em cada, contagem igual;
  - silenciar pela página: novo envio do grupo não aparece; menção aparece; tirar o silêncio volta a receber;
  - três envios agrupados: uma linha, "A e mais 2", no topo;
  - envio acima do limite: o sino conta sem toast;
  - teclado `H`; lote com soneca;
  - hidratação da página com item em soneca, em build de desenvolvimento, sem aviso;
  - link antigo de `/:id/open` depois de a linha trocar de `id`.
- [ ] Remover rotas e páginas temporárias; árvores limpas. Atualizar `roteiro.md` (estado). Commit.
