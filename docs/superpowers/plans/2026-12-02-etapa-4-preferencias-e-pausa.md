# Etapa 4 — Preferências (opcional por app) e pausa

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O usuário escolhe, numa tabela categoria × canal, o que quer receber e por onde; categorias travadas ficam sempre ligadas e categorias opt-in começam desligadas. Ele também pausa os avisos por um tempo ("por 1 h", "até amanhã") e retoma quando quiser. Tudo é opcional: um app que não configura preferências nem pausa não vê nada novo.

**Architecture:** As escolhas ficam numa tabela nossa, `inbox_preferences`, por dono e tenant; a tabela de preferências do Facteur não é usada. O canal `inbox` consulta a tabela sozinho ao gravar. Para os outros canais (e-mail etc.), o mixin `withInboxRules()` lê as preferências uma vez em `shouldSend()` e embrulha cada `as<Canal>Message()` da instância para devolver `null` no canal desligado, que é como o Facteur pula um canal só. A pausa é um carimbo `paused_until` na linha de ajustes do dono; enquanto vale, a chegada no inbox é silenciosa (`arrived { quiet: true }`, da Etapa 3). O fim da pausa viaja em `counts.pausedUntil`, ordenado pelo carimbo `at` que as contagens já têm.

**Tech Stack:** o das Etapas 1 a 3. Nenhuma dependência nova.

**Pré-requisito:** Etapa 3 concluída.

**Spec:** `docs/superpowers/roteiro.md` (linha 4), o mapa de lacunas (`docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`, itens P1, P2, P3, P4, N10, X1) e o levantamento desta etapa, `docs/superpowers/notes/2026-12-02-etapa-4-levantamento.md`. O levantamento traz, por recurso, os arquivos e linhas da referência, o que já temos e os testes da referência que servem de especificação. Cada task aponta a seção dele que deve ser lida. O quadro "Still unverified" no topo do levantamento lista o que foi só lido; a task dona de cada item confere antes de depender dele.

**Referência (somente leitura), `REF/`:** a mesma das etapas anteriores.

## Decisões de desenho (as marcadas com ⚠ divergem da referência; o autor confirmou as seis em 2026-12-03; a decisão 18, e-mail do convite no kit, ainda espera resposta antes da Task 10)

1. **Tabela nossa, não a do Facteur.** `inbox_preferences` guarda as escolhas. A tabela `notification_preferences` do Facteur não expressa categoria, opt-in nem tipo de dono, e a chave única dela não segura linhas com `NULL` (levantamento §3). Não escrevemos nela. Custo: classe de notificação sem o mixin continua mandando e-mail de categoria desligada (o inbox respeita sempre).
2. ⚠ **Preferências valem por dono e tenant; a pausa vale para a pessoa.** Na referência as duas valem para o usuário inteiro. Aqui toda leitura já é por tenant (mesma regra do silenciar, Etapa 3). A pausa fica na linha com `tenant_id = ''` e é lida em todo tenant. Custo: usuário em dois tenants escolhe duas vezes; mudar o escopo depois é migração de dados.
3. **Categoria usada na checagem:** método opcional `notificationCategory()` da classe; se não houver, a categoria da mensagem do inbox; se não houver, `static options.category` do Facteur. Serve para classes só de e-mail.
4. ⚠ **Configuração no mesmo lugar das categorias.** Os campos novos (`description`, `channels`, `group`, `locked`, `optIn`) entram nas entradas de `categories` que já existem; canais e grupos ficam num bloco novo `preferences: { channels, groups }`. A referência tem um `preferences.categories` separado. Uma chave e um rótulo por categoria, para filtros, contagens e preferências.
5. **O que as checagens cobrem** (igual à referência): só categorias configuradas. Notificação sem categoria, ou com categoria fora da config, sempre é enviada, mesmo com o canal inteiro desligado. Categoria travada e `critical` do Facteur sempre enviam. Custo: "desliguei e-mail e recebi um" para avisos sem categoria; documentado.
6. **Categoria travada atravessa o silenciar** (hoje só menção e `critical` atravessam).
7. **Rotas sempre registradas,** respondendo 404 enquanto o recurso está desligado (como `#ensureEnabled`). A lista de rotas do app não muda com a config.
8. ⚠ **Pausa, antes da Etapa 6:** e-mail e demais canais saem normalmente; só a chegada no inbox fica silenciosa. A referência segura o e-mail na tabela de digest, que é da Etapa 6. O ponto de encaixe fica nomeado no código. Custo: o usuário recebe e-mail durante a pausa até a Etapa 6.
9. ⚠ **A pausa silencia tudo, menos travadas e `critical`** (menções incluídas). Na referência só silencia categorias configuradas, então sem preferências a pausa não faria nada; aqui a pausa funciona sozinha.
10. ⚠ **Sem preferências configuradas, `<NotificationPreferences>` não renderiza nada** (a referência mostra "não há preferências"). `renderEmpty` continua existindo para o caso em que tudo é travado.
11. ⚠ **O fim da pausa vai em `counts.pausedUntil`** (as opções de pausa, no prop compartilhado). Toda resposta e toda mensagem de tempo real já levam contagens, e a regra "vale a mais nova por `at`" já existe e está testada. Custo: o tipo de contagens ganha um campo que não é contagem.
12. **Preferências carregam ao montar;** o app pode passar o resultado como prop de página para o SSR não mostrar um spinner antes da tabela.
13. **Eventos** `inbox:preferences_changed`, `inbox:paused`, `inbox:resumed` no emitter do Adonis, depois do commit e só quando algo mudou. São os primeiros eventos do pacote.
14. **Sem tempo real para preferências** (igual à referência): outra aba vê na próxima carga. Pausa e retomada são anunciadas com `changed { action: 'pause' | 'resume', ids: [] }`.
15. **Pausa de no máximo 366 dias,** como a soneca. "Amanhã" é calculado no navegador (8:00 do dia seguinte, hora local); o servidor só recebe um instante absoluto.
16. **Sem agendador:** `paused_until` no passado lê como "sem pausa" em todo lugar; o cliente arma um temporizador até o fim.
17. **Costuras para depois, sem construir:** `frequency: null` nas categorias e `digest: false` nos canais da resposta (Etapa 6); `push` e `inbox` como marcas nos canais (Etapa 5). Seletor de frequência, horário de notificação e dispositivos de push ficam fora.
18. **Kit:** `MemberInvitedNotification` passa a sair também pelo canal `mail` do Facteur, para a tabela ter duas colunas e "desligar a categoria impede o envio" ser provado num segundo canal. `account` vira categoria travada e o aviso de redefinição de senha ganha `critical`.

## Global Constraints

- Todas as das Etapas 1 a 3: branches (`feat/kit-adoption`, `feat/adonis-inertia-notifications`), nada de merge, push ou publicação; TDD; contrato só em `src/wire.ts`; adaptação com crédito no topo do arquivo e no `NOTICE.md`; testes da referência como especificação; regras do kit (`AGENTS.md`, nunca ler `.env`, não tocar no `pnpm dev` da porta 3333).
- **Verificações do pacote em toda task:** `pnpm test`, `PG_PORT=5440 pnpm test:pg`, `pnpm typecheck`, `pnpm build`.
- **MySQL:** as tasks 1 a 4 mexem em SQL ou em migração e rodam também `MYSQL_PORT=3317 pnpm test:mysql` num MySQL 8 temporário (docker, `tmpfs`), removido ao fim da task. Regras: nenhum índice passa de 3072 bytes; sem índice parcial; sem função JSON de banco (`settings` é lido e escrito em JavaScript depois de um `SELECT` com trava); `forUpdate()` só fora do SQLite; leitura-e-escrita com trava refaz a tentativa em deadlock, como na Etapa 3.
- **Chaves:** categoria e canal com no máximo 100 caracteres; `*` é reservado (linhas `('*', canal)` = interruptor do canal; `('*','*')` = ajustes do dono). `tenant_id NOT NULL DEFAULT ''`. Colunas de dono com 100 caracteres.
- **Desligado = custo zero.** Sem `preferences` na config, o envio não faz nenhuma leitura de preferências; sem `pause`, a consulta de contagens não lê a pausa e `counts.pausedUntil` não existe.
- **Falhar aberto.** Erro ao ler preferências ou pausa no envio não derruba nem cancela o envio: envia e registra no logger.
- **Mensagens novas de tempo real** só existem para o cliente depois de aceitas em `isRealtimeMessage` (`src/client/core/realtime.ts`) e no leitor de `cross_tab.ts`, com teste.
- **Textos:** chaves novas em `src/client/ui/translations.ts` com placeholders `{nome}`; texto renderizado no servidor vem do provedor (`labels`/`locale`); o kit acrescenta pt e en.
- **`./testing` não importa `@adonisjs/*`** (guarda em `tests/build.spec.ts`).

## Review Focus

1. **Categoria desligada com a classe sem o mixin:** o inbox não grava; os outros canais saem (documentado). Com o mixin: só o canal desligado é pulado, os demais saem, e `asInboxMessage()` roda uma vez (Task 3).
2. **Opt-in e padrão:** sem linha gravada, categoria opt-in lê desligada e as outras ligadas; mudar `optIn` na config depois só afeta quem nunca mexeu; o interruptor do canal desligado não apaga as escolhas por categoria (Task 2).
3. **Isolamento:** preferências do tenant A não valem no B; a pausa vale nos dois; nada lê nem altera linha de outro dono (Tasks 2 e 4).
4. **Ordem de chegada no cliente:** dois cliques rápidos no mesmo interruptor terminam no último valor; resposta de uma célula não desfaz outra; falha volta o interruptor e mostra um toast; troca de usuário descarta respostas antigas (Task 5).
5. **Pausa que termina sozinha:** o sino e a linha "pausado até" somem no horário sem recarregar; relógio do cliente adiantado ou atrasado não muda o que o servidor silencia; pausa vencida entre o render do servidor e a hidratação não gera aviso de hidratação (Tasks 6 e 8).
6. **Tudo desligado:** sem `preferences` e sem `pause`, nenhum controle novo aparece, o menu "mais ações" fica como hoje, as rotas respondem 404 e o envio não faz leitura extra (Tasks 1, 3, 8).

## Aprendizados da Etapa 3 (valem como requisitos aqui)

- **Trava e deadlock no MySQL.** Leitura com trava seguida de escrita, dentro de transação de quem chamou, deu deadlock real de gap lock. A linha `('*','*')` de ajustes é lida e escrita assim: usar a mesma rotina de nova tentativa e testar duas gravações simultâneas nos três bancos.
- **"Sucesso" sem gravar.** Rota de escrita confere as linhas afetadas e responde o estado real; não devolve 200 quando nada mudou por corrida.
- **Sem tempo real, quem traz a novidade primeiro age.** Toda resposta que carrega contagens passa pelo mesmo caminho de atualização do store (`takeAnswerCounts`); nenhuma chamada nova usa `setCounts` direto. Vale para as respostas de pausa e retomada.
- **Requisição com resultado desconhecido** (tempo limite): o store relê em vez de desfazer às cegas. Pausar, retomar e salvar preferência seguem a regra.
- **Itens de servidor mais antigo.** O cliente normaliza o que falta (`pausedUntil` ausente = sem pausa; resposta de preferências sem `groups` = lista vazia), em toda entrada do store.
- **Formatador de data** não guarda fuso; hora mostrada depois da hidratação usa o fuso do navegador, e o `title` do `<time>` também.
- **Foco e Safari.** Botão não recebe foco no clique do mouse no Safari: nada novo depende de `blur`/`focusout` para fechar antes do `click`. Menu que fecha devolve o foco a um elemento que ainda existe.
- **Plano não contradiz o `AGENTS.md` do kit.** No kit, mudança de esquema é editar a migração de criação e rodar `migration:fresh` no banco de teste; o autor recria o banco de dev.
- **Codegen do kit** é regenerado e commitado quando o pacote ganha rota.
- **Rodadas de correção pequenas** (até uns 8 itens), com status curto ao autor sem esperar pergunta. Revisão da task roda em paralelo com a implementação seguinte.
- **Cenário de navegador que afirma um número exato de recargas** é frágil: afirmar o estado final visível.

## Pendências herdadas da Etapa 3 (entram nesta etapa, na task indicada)

- **Chegada sem tempo real, detectada por marca e não por conta (Task 0, antes das demais):** hoje, só com polling, o cliente deduz "chegou algo" pela subida de `counts.unread`, descontando as ações próprias em andamento (`owedUnread`, `backOut`, `takeAnswerCounts`). Cinco rodadas de revisão da Etapa 3 fecharam janelas dessa dedução e restaram quatro, todas estreitas: (a) no `refresh()` completo e na recarga após lote expirado, a leitura de contagens corre ao lado da leitura das páginas e entra calada, então uma chegada entre as duas leituras fica sem linha; (b) `fetchPage` aceita contagens caladas com uma escrita própria em andamento; (c) `setRealtime(true)` na primeira assinatura esquece uma subida devida sem recarregar; (d) `reloadLoaded` limpa a subida devida antes de a recarga terminar, e uma recarga que falha a perde. Sintoma comum: o sino conta o item e a lista aberta não o mostra até uma navegação. **Correção de desenho:** as contagens passam a levar `latest` (o maior `id` não arquivado do dono no tenant; soneca vencida e substituição por `key` já trocam o `id`), e o store guarda o maior `latest` que veio junto de uma leitura de página; sem tempo real, qualquer resposta com `latest` maior que esse recarrega as listas uma vez. A aritmética de `owedUnread` sai. Testes: os cenários de `tests/client` que hoje cobrem `owedUnread` continuam passando sem mudança de expectativa, mais um teste por janela (a)–(d). Roda nos três bancos (a consulta de contagens muda).
- **`configure` não acha a migração do kit** porque ela mora no módulo de notificações, não em `database/migrations` (Task 1): `configure` aceita o diretório de migrações configurado no app e, quando não encontra a de criação, publica a nova sem falhar; teste com um app cujo caminho é de módulo.
- **`fake()` do Facteur não chama `shouldSend()`** (Task 9): documentar que teste de "categoria desligada não envia" manda de verdade com o canal trocado por um canal de teste; o pacote oferece esse canal de teste se ainda não houver.
- **Só registradas, sem correção prevista:** WebKit/Safari, Firefox, leitor de tela e toque reais continuam sem verificação (o Playwright WebKit pede bibliotecas de sistema com sudo); o autor decide quando verificar.

---

### Task 0: Chegada sem tempo real por marca `latest`

**Ler:** a primeira pendência herdada acima; `src/client/core/inbox_store.ts` (`takeAnswerCounts`, `catchUp`, `backOut`, `refreshLists`, `fetchPage`); os relatórios das rodadas D, E e F não existem mais (o diretório de trabalho da Etapa 3 foi apagado): a descrição acima é a especificação.

**Files:**
- Modify: `src/wire.ts`, `src/inbox/inbox_query.ts`, `src/inbox/inbox_manager.ts`, `src/client/core/inbox_store.ts`, `README.md`, `CHANGELOG.md`
- Test: `tests/inbox/counts.spec.ts`, `tests/client/inbox_store.spec.ts`, `tests/client/inbox_snooze.spec.ts`

**Interfaces — Produces:**
- `InboxCounts.latest?: string | null` (maior `id` não arquivado do dono no tenant, na mesma consulta das contagens; ausente em servidor antigo = o cliente mantém o comportamento por contagem só nesse caso, ou nenhum, a decidir na task com teste).
- Store: `listsLatest` (maior `latest` recebido junto de uma leitura de página); sem tempo real, resposta com `latest > listsLatest` recarrega as listas carregadas uma vez, com a cauda marcada; nada disso roda com tempo real ativo.

- [ ] Testes de contagem nos três bancos: `latest` com e sem itens, com arquivado no topo, depois de soneca vencida e de substituição por `key`; isolamento por dono e tenant.
- [ ] Testes do store: os existentes de chegada sem tempo real, mais as janelas (a)–(d); ação própria que não cria item nunca recarrega; nenhuma recarga em laço.
- [ ] Implementar, remover `owedUnread`/`backOut`. Verificações + MySQL. Commit.

### Task 1: Contrato, configuração e migração

**Ler:** levantamento §2 (A config, C proposta), §4C, §6C, §8.

**Files:**
- Modify: `src/wire.ts`, `src/types.ts`, `src/define_config.ts`, `src/errors.ts`, `stubs/config/inbox.stub`, `stubs/make/migration/inbox_notifications.stub`, `configure.ts`, `src/client/core/realtime.ts`, `src/client/core/cross_tab.ts`
- Create: `stubs/make/migration/inbox_preferences.stub`, `src/inbox/models/inbox_preference.ts`
- Test: `tests/define_config.spec.ts`, `tests/configure.spec.ts`, `tests/migrations.spec.ts`, `tests/client/realtime.spec.ts`, `tests/client/cross_tab.spec.ts`, `tests/types/*`

**Interfaces — Produces:**
- Config de entrada: `categories[key]: { label, description?, channels?: string[], group?: string, locked?: boolean, optIn?: boolean }`; `preferences?: { channels: Record<string, { label?, via?: string[], globalSwitch?: boolean }>, groups?: Record<string, { label, description? }> }`; `pause?: false | { presets?: Array<number | 'tomorrow'> }`.
- Config resolvida: `preferences: null | { channels: ResolvedPreferenceChannel[], groups: ResolvedPreferenceGroup[], categories: ResolvedPreferenceCategory[] }` (`null` quando não há canal, ou nenhuma categoria oferece canal); `pause: null | { presets }` (padrão `[30, 60, 120, 'tomorrow']`; minutos inteiros positivos, duplicados removidos; valor inválido é erro no boot).
- Padrões: `via` = `[key]`; `globalSwitch` = `true`; `channels` da categoria = todos os configurados; `locked` vence `optIn`.
- Erros no boot (`E_INBOX_INVALID_CONFIG` existente, mensagem dizendo a chave): `channels` da categoria ou `group` apontando para algo não configurado; chave `*`; chave com mais de 100 caracteres.
- `src/wire.ts`:
  - `InboxCounts.pausedUntil?: string | null` (ausente = pausa desligada; `null` = não pausado);
  - `InboxSharedProp.pause?: { presets: Array<number | 'tomorrow'> } | null` e `InboxSharedProp.preferences?: boolean`;
  - `InboxChange.action` ganha `'pause' | 'resume'`;
  - `PreferencesResponse = { channels: Array<{ key, label, globalSwitch, enabled, digest: false, inbox: boolean, push: boolean }>, groups: Array<{ key, label, description: string | null }>, categories: Array<{ key, label, description: string | null, group: string | null, locked: boolean, channels: Record<string, boolean>, frequency: null }> }`;
  - `PreferencesUpdate = { preferences?: Record<string, Record<string, boolean>>, channels?: Record<string, boolean> }`.
- Tabela `inbox_preferences`: `id` (incremento), `notifiable_type` 100, `notifiable_id` 100, `tenant_id` 100 `NOT NULL DEFAULT ''`, `category` 100, `channel` 100, `enabled` boolean nulo, `settings` JSON nulo, timestamps; única em `(notifiable_type, notifiable_id, tenant_id, category, channel)`.
- O stub de criação (`inbox_notifications.stub`) passa a criar também `inbox_preferences`; o stub `inbox_preferences` cria só ela, para apps já instalados. `configure` publica o que falta (e a pendência herdada do caminho de módulo).

- [ ] Testes de `defineConfig`: padrões, cada erro de boot, `preferences: null` e `pause: null` quando ausentes, categoria só com `label` continua válida.
- [ ] Testes de migração nos três bancos: a chave única recusa duplicata com `tenant_id ''`; tamanho do índice no MySQL.
- [ ] Testes de `isRealtimeMessage` e do leitor entre abas: aceitam `changed` com `action: 'pause' | 'resume'`; contagens com `pausedUntil`.
- [ ] Testes de tipo: config de entrada e props de página sem cast.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 2: Preferências no servidor (P1, P2, P3)

**Ler:** levantamento §2 (A e B inteiros), §4A. Especificação: `REF/tests/PreferencesTest.php:73-535` (menos digest, horas e fuso).

**Files:**
- Create: `src/inbox/preferences.ts`
- Modify: `src/inbox/inbox_manager.ts`, `src/http/routes.ts`, `src/http/inbox_controller.ts`, `src/http/validators.ts`, `src/http/shared_props.ts`, `src/types.ts`, `index.ts`
- Test: `tests/inbox/preferences.spec.ts`, `tests/http/preferences.spec.ts`, `tests/http/shared_props.spec.ts`

**Interfaces — Consumes:** config resolvida e tipos da Task 1.

**Interfaces — Produces:**
- `inbox.preferencesFor(target): Promise<PreferencesResponse>` (rótulos traduzidos; `channels` da categoria só com os oferecidos; travada lê `true`).
- `inbox.setPreferences(target, update: PreferencesUpdate): Promise<PreferencesResponse>`: ignora (não recusa) categoria desconhecida ou travada, canal não oferecido e canal sem interruptor; grava só o que mudou em relação ao valor efetivo, por upsert na chave única.
- `inbox.allows(target, category: string | null, channel: string): Promise<boolean>`, onde `channel` é o nome do canal do Facteur, mapeado ao canal de preferência por `via`. `true` sem ler o banco quando: preferências desligadas, categoria nula ou não configurada, categoria travada, nenhum canal de preferência cobre o canal, ou a categoria não oferece o canal. Senão: `false` se o interruptor do canal está desligado; senão a escolha (`gravado ?? !optIn`).
- `inbox.channelVerdicts(target, category): Promise<Record<string, boolean>>`: o mesmo para todos os canais do Facteur cobertos, com uma leitura só.
- Uma leitura = uma consulta pelas linhas do dono no tenant.
- Evento `inbox:preferences_changed` `{ target, categories, channels }` (só o que mudou), depois do commit, só quando algo mudou; tipado em `EventsList`.
- Rotas `GET /preferences` e `POST /preferences` no grupo do inbox; 404 com preferências desligadas; `POST` valida com VineJS (registros de booleanos, ao menos uma das duas chaves) e responde `PreferencesResponse`.
- Prop compartilhado: `preferences: true` quando ligadas (ausente quando não).

- [ ] Testes do manager: listagem; padrão e opt-in sem linha; gravar e reler; travada e desconhecida ignoradas; interruptor do canal desligado mantém as escolhas por categoria; mudar `optIn` na config não afeta quem já escolheu; tenant A × B; outro dono; uma consulta por leitura; evento só quando muda e depois do commit; duas gravações simultâneas da mesma célula terminam em uma linha (três bancos).
- [ ] Testes HTTP: `GET`, `POST`, validação, 404 desligado, prop compartilhado.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 3: Preferências na entrega (inbox, mixin, travada × silenciar)

**Ler:** levantamento §1 inteiro e §7. **Conferir antes de depender:** que o Facteur pula um canal quando `as<Canal>Message()` devolve valor falso, no envio direto, com `.via()` e no caminho de lote (`batching_sender`); escrever o teste primeiro.

**Files:**
- Modify: `src/inbox/inbox_manager.ts`, `src/inbox/with_inbox_rules.ts`, `src/inbox/inbox_message.ts`, `src/inbox/internal.ts`
- Test: `tests/inbox/preferences_delivery.spec.ts`, `tests/inbox/with_inbox_rules.spec.ts`, `tests/inbox/mute.spec.ts`

**Interfaces — Consumes:** `inbox.allows`, `inbox.channelVerdicts` (Task 2).

**Interfaces — Produces:**
- `store()`: logo depois da checagem de silenciar, devolve `null` sem gravar quando o canal `inbox` está desligado para a categoria da mensagem. `critical` sempre grava.
- `#skipsAsMuted`: categoria travada também atravessa o silenciar.
- `withInboxRules(Base)`: em `shouldSend()`, depois do veredito de silenciar/`once`, lê `channelVerdicts` uma vez (categoria pela decisão 3) e embrulha, na instância, cada `as<Canal>Message` cujo canal está desligado para devolver `null`. Marca a decisão na mensagem do inbox (como `MARK_CRITICAL`) para `store()` não ler de novo. Se todos os canais da notificação ficarem desligados, `shouldSend()` devolve `false`.
- Método opcional `notificationCategory(): string | null` reconhecido pelo mixin.
- Dono para o mixin: `notificationTargets().inbox`; se não houver (envio só com `.via({ inbox })` ou classe sem inbox), usa `to.id` com o `notifiableType` configurado e o tenant do envio. Documentar.
- Erro na leitura: envia tudo e registra no logger.

- [ ] Testes de entrega com um canal de teste ao lado do `inbox`: categoria desligada no inbox não grava e o outro canal sai; desligada no outro canal grava no inbox e não chama o canal; interruptor do canal desligado; opt-in sem escolha não envia; travada e `critical` enviam com tudo desligado; categoria fora da config e sem categoria enviam; classe só de e-mail com `notificationCategory()`; sem o mixin o inbox respeita e o outro canal sai; `asInboxMessage()` roda uma vez; leitura que falha envia; preferências desligadas na config = nenhuma consulta (contar consultas).
- [ ] Teste de silenciar: grupo silenciado + categoria travada grava.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 4: Pausa no servidor (P4, P3)

**Ler:** levantamento §6 (A e C). Especificação: `REF/tests/PauseTest.php` nas linhas listadas em §6A "Server tests".

**Files:**
- Modify: `src/inbox/preferences.ts`, `src/inbox/inbox_manager.ts`, `src/inbox/inbox_query.ts`, `src/http/routes.ts`, `src/http/inbox_controller.ts`, `src/http/validators.ts`, `src/http/shared_props.ts`, `src/errors.ts`, `index.ts`
- Test: `tests/inbox/pause.spec.ts`, `tests/http/pause.spec.ts`, `tests/inbox/counts.spec.ts`

**Interfaces — Produces:**
- `inbox.pause(target, until: Date): Promise<void>` (erro `E_INBOX_INVALID_PAUSE` se não for futuro ou passar de 366 dias), `inbox.resume(target): Promise<boolean>` (`true` se havia pausa ativa), `inbox.pausedUntil(target): Promise<Date | null>` (passado lê `null`).
- Guardado em `settings.paused_until` (ISO, UTC) da linha `('*','*')` com `tenant_id ''` do dono; leitura com trava e nova tentativa em deadlock; outros campos de `settings` são preservados.
- `pause()`/`resume()` gravam mesmo com `pause` desligado na config; o valor é ignorado até ligar.
- Contagens: com `pause` configurado, toda contagem leva `pausedUntil: string | null` (uma consulta pequena a mais por leitura de contagens); sem `pause`, o campo não existe.
- Entrega: em `#deliver`, `quiet` também quando o dono está pausado e a mensagem não é de categoria travada nem `critical` (decisão 9); o ramo `after('commit')` usa o mesmo valor. A linha grava `quiet`. Ponto de encaixe nomeado para a Etapa 6 segurar os outros canais.
- Rotas `POST /pause { until }` e `POST /resume`: 404 com a pausa desligada; resposta `ChangeResponse` com `change { action: 'pause' | 'resume', ids: [] }` e contagens novas; anúncio `changed` igual para as outras abas do dono no tenant atual (abas noutro tenant veem na próxima leitura).
- Eventos `inbox:paused { target, until }` (ao pausar ou mudar o fim) e `inbox:resumed { target }` (só se havia pausa), depois do commit.
- Prop compartilhado: `pause: { presets }` quando ligada.

- [ ] Testes do manager: pausar, reler, retomar; passado e mais de 366 dias recusados; pausa vencida lê `null` e não silencia; chegada durante a pausa grava, conta e anuncia `quiet: true`; travada e `critical` chegam com som; menção fica silenciosa; pausa vale em dois tenants; outro dono não é afetado; gravado em UTC; salvar com a config desligada; eventos; duas pausas simultâneas (três bancos); com throttle e pausa juntos continua silenciosa.
- [ ] Testes de contagem: `pausedUntil` presente/ausente conforme a config; número de consultas.
- [ ] Testes HTTP: rotas, validação (`until` obrigatório, data, futuro, teto), 404, anúncio, prop.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 5: Store de preferências no cliente (P2)

**Ler:** levantamento §4A "Store" e §4C. Especificação: `REF/js/preferences.test.ts:89-560`.

**Files:**
- Create: `src/client/core/preferences_store.ts`
- Modify: `src/client/core/http.ts`, `src/client/core/init.ts`, `src/client/core/index.ts`, `src/client/core/action_error_toasts.ts`, `src/client/ui/translations.ts`
- Test: `tests/client/preferences_store.spec.ts`

**Interfaces — Produces** (adaptado de `REF/js/preferences.ts:464-718`, com crédito):
- `preferencesStore`: `getState(): { status: 'idle' | 'loading' | 'ready' | 'error', data: PreferencesResponse | null }`, `subscribe`, `load()`, `hydrate(data: PreferencesResponse)`, `setPreference(category, channel, enabled)`, `setChannel(channel, enabled)`, `reset()`.
- Otimista por célula: no máximo uma requisição por célula por vez, a mais nova por último; cada `POST` leva só a célula; a resposta atualiza só aquela célula; gravações concluídas durante um `load()` são mantidas.
- Falha: volta ao valor salvo e passa pelo caminho de toast de erro com a chave nova `inbox_preferences_save_failed`. Tempo limite: relê com `load()` (resultado desconhecido).
- Troca de identidade do inbox chama `reset()` e descarta respostas antigas.
- Funções puras exportadas: `receives(data, category, channel): boolean`, `isLocked(data, category): boolean`.

- [ ] Testes: os da referência adaptados (ordem de chegada, desfazer na falha, voltar ao valor do servidor, gravação durante carga, troca de usuário), mais `hydrate`, tempo limite e resposta sem `groups`.
- [ ] Implementar. Verificações. Commit.

### Task 6: Pausa no store do cliente (P4)

**Ler:** levantamento §6A "Store" e "Effect on the client". Especificação: `REF/js/inbox.test.ts:1468-1671`.

**Files:**
- Modify: `src/client/core/inbox_store.ts`, `src/client/core/inbox_reducers.ts`, `src/client/core/actions.ts`, `src/client/core/inertia.ts`, `src/client/core/index.ts`
- Test: `tests/client/inbox_pause.spec.ts`

**Interfaces — Consumes:** `counts.pausedUntil`, `InboxSharedProp.pause`, ações `pause`/`resume` (Task 1).

**Interfaces — Produces:**
- Estado: `pausedUntil: string | null` (derivado das contagens; operação pendente vence o valor do servidor até a resposta) e `pause: { presets } | null`.
- `store.pause(until: Date | string): Promise<void>`, `store.resume(): Promise<void>`, otimistas; a resposta passa por `takeAnswerCounts`; falha desfaz e vira toast pelo caminho existente; tempo limite relê.
- Temporizador até o fim da pausa (limitado ao máximo do `setTimeout` e rearmado), que limpa `pausedUntil` sem requisição; o servidor continua sendo quem decide o que silencia.
- `pauseEnd(preset: number | 'tomorrow', now: Date): Date` puro ("amanhã" = 8:00 locais do dia seguinte).
- `changed { action: 'pause' | 'resume' }` de outra aba ou do tempo real atualiza pelo `counts` da própria mensagem.

- [ ] Testes: otimista e resposta; falha desfaz; tempo limite relê; valor mais antigo por `at` não desfaz o mais novo; temporizador limpa no horário e rearma em pausas longas; `pauseEnd` em virada de ano e mudança de horário de verão; contagens sem `pausedUntil` = recurso desligado; mensagem entre abas.
- [ ] Implementar. Verificações. Commit.

### Task 7: UI independente de framework

**Ler:** levantamento §5A (tabela e chaves de tradução), §6A "Effect on the client".

**Files:**
- Create: `src/client/ui/preferences.ts`
- Modify: `src/client/ui/notification_center.ts`, `src/client/ui/inbox_header.ts`, `src/client/ui/icons.ts`, `src/client/ui/translations.ts`, `src/client/ui/index.ts`
- Test: `tests/client/ui/preferences.spec.ts`, `tests/client/ui/notification_center.spec.ts`, `tests/client/ui/inbox_header.spec.ts`, `tests/client/ui/translations.spec.ts`

**Interfaces — Produces:**
- `preferencesTable(data, labels): { columns: Array<{ key, label }>, global: null | { label, description, cells: Array<{ channel, checked, ariaLabel }> }, sections: Array<{ group: null | { key, label, description }, rows: Array<{ key, label, description, locked, cells: Array<null | { channel, checked, disabled, ariaLabel }> }> }> }`; categorias sem grupo primeiro; grupo citado e não configurado por último; a linha global só existe se algum canal tem interruptor; `disabled` quando travada ou o canal está desligado no interruptor; rótulo acessível "{categoria}: {canal}".
- `bellLabel(count, labels, { paused })` embrulha com `inbox_bell_paused`.
- `pauseOptions(presets, now, labels, locale): Array<{ key, label, until: Date, time: string }>` e `pausedLine(until, now, labels, locale): string`, com o formato de hora de `snoozeTime`.
- `headerMenu(...)`: o menu "mais ações" existe quando arquivar **ou** pausar está disponível.
- Ícone `paused`.
- Chaves: `inbox_bell_paused`, `inbox_pause`, `inbox_pause_for`, `inbox_pause_tomorrow`, `inbox_paused_until`, `inbox_resume`, `inbox_preferences_title`, `inbox_preferences_category`, `inbox_preferences_locked`, `inbox_preferences_global`, `inbox_preferences_global_description`, `inbox_preferences_toggle`, `inbox_preferences_empty`, `inbox_preferences_loading`, `inbox_preferences_error`, `inbox_preferences_retry`, `inbox_preferences_save_failed`.

- [ ] Testes de cada função, incluindo: tudo travado; canal não oferecido gera célula `null`; sem interruptor global; rótulo do sino com e sem contagem; hora da pausa em outro dia.
- [ ] Implementar. Verificações. Commit.

### Task 8: React — `<NotificationPreferences>`, `usePreferences`, pausa na central

**Ler:** levantamento §5A, §6A; `REF/react/src/NotificationPreferences.tsx`, `REF/react/src/InboxHeader.tsx:288-337`, `REF/react/src/NotificationCenter.tsx:411-421`.

**Files:**
- Create: `src/client/react/notification_preferences.tsx`, `src/client/react/use_preferences.ts`
- Modify: `src/client/react/inbox_header.tsx`, `src/client/react/notification_center.tsx`, `src/client/react/classes.ts`, `src/client/react/index.ts`, `theme.css`, `shadcn.css`, `NOTICE.md`
- Test: `tests/client/react/notification_preferences.spec.tsx`, `tests/client/react/inbox_header.spec.tsx`, `tests/client/react/notification_center.spec.tsx`, `tests/client/react/ssr.spec.tsx`

**Interfaces — Produces:**
- `usePreferences(): { status, data, setPreference, setChannel, reload }`.
- `<NotificationPreferences initial? labels? classes? locale? renderCategory? renderGroup? renderChannel? renderEmpty? />`:
  - preferências desligadas no prop compartilhado → `null`; `initial` hidrata o store e evita o spinner no SSR;
  - `<table>` com `<caption class="sr-only">`, `<th scope="col">` por canal, `<tbody data-inbox-preferences-global>`, um `<tbody data-inbox-preference-group>` por seção com `<th scope="rowgroup">`, `<th scope="row">` por categoria com selo "sempre ligada" e descrição;
  - interruptor `<button role="switch" aria-checked aria-disabled aria-label data-inbox-preference="cat.canal">`; desabilitado usa `aria-disabled` (continua no Tab) e não faz nada ao clicar;
  - estado de erro com botão "tentar de novo"; carregando com `role="status"`.
- Cabeçalho: grupo `role="group"` "Pausar notificações" no menu, um item por opção com a hora do fim; linha "pausado até {hora}" dentro de `aria-live="polite"` com botão Retomar; ao retomar, o foco vai para o botão do menu (ou para o painel, se o menu não existir).
- Sino: `data-inbox-paused`, ícone `paused`, `aria-label` de `bellLabel`.
- "Pausado" no primeiro render usa o relógio que parte de `counts.at` (como `useMinuteClock`), para servidor e cliente concordarem.

- [ ] Testes de componente: tabela e semântica; clique e teclado (Espaço/Enter) no interruptor; travada; interruptor global; falha volta e mostra toast; `null` quando desligado; `initial` sem spinner; `render*`; menu com pausa e sem arquivar; pausar, linha, retomar e foco; sino pausado; hidratação sem aviso com pausa vencida entre servidor e cliente.
- [ ] Implementar. Verificações. Commit.

### Task 9: Auxiliares de teste e documentação do pacote (X1)

**Ler:** levantamento §9.

**Files:**
- Modify: `src/testing/inbox.ts`, `src/testing/main.ts`, `README.md`, `CHANGELOG.md`, `tests/readme_mirrors.spec.ts`, `tests/types/readme/*`
- Create: `src/testing/channel.ts` (canal de teste que registra envios, se ainda não existir equivalente)
- Test: `tests/testing/preferences.spec.ts`, `tests/build.spec.ts`

**Interfaces — Produces:**
- `assertPreferenceSet(assert, inbox, target, category, channel, enabled)` (falha com categoria desconhecida ou canal não oferecido), `assertChannelPreferenceSet(assert, inbox, target, channel, enabled)` (falha com canal sem interruptor), `assertPaused(assert, inbox, target, until?)` (até o segundo), `assertNotPaused(assert, inbox, target)`; os dois últimos falham com a pausa desligada.
- README: configurar preferências e pausa; o que sempre envia (decisão 5); o mixin e o limite sem ele; `notificationCategory()`; pausa e e-mail antes da Etapa 6 (decisão 8); escopo por tenant (decisão 2); a tabela do Facteur não é usada; eventos; migração obrigatória antes do deploy; como testar (a pendência do `fake()`); o componente, o hook e `initial`.

- [ ] Testes dos auxiliares e do espelho do README. Verificações. Commit.

### Task 10: Kit — tela de preferências, pausa, validação no navegador

**Ler:** levantamento §10 inteiro; `AGENTS.md` do kit (raiz e `apps/web`).

**Files (kit, `apps/web`):**
- Modify: `config/inbox.ts`, `config/notifications.ts`, a migração de criação do inbox em `app/notifications/database/migrations/`, `app/users/notifications/member_invited_notification.ts`, `app/auth/notifications/password_reset_requested_notification.ts`, `app/users/ui/pages/settings.tsx`, o controller de settings, `app/help/enums/help_anchors.ts`, `app/core/ui/app/notifications.tsx`, `app/notifications/resources/lang/{en,pt}/notifications.json`, `packages/skills/notifications/SKILL.md`, stories de settings e de notificações
- Test: `app/notifications/tests/functional/notifications/preferences.spec.ts`, `.../pause.spec.ts`, teste do envio de convite

**O que entra:**
- Config: `preferences.channels` com `inbox` ("No app") e `mail` ("E-mail"); `account` com `locked: true`; `team` com descrição e os dois canais; `pause: {}`.
- Migração: a de criação do inbox passa a ser o stub atual do pacote (regra do kit), aplicada só no banco de teste (`app_test`, Postgres 5440).
- `MemberInvitedNotification` usa `withInboxRules()` e sai também por `mail` (canal `mail` do Facteur configurado com o mailer do kit); `PasswordResetRequestedNotification` ganha `critical`.
- Seção "Notificações" em `/settings` com `<NotificationPreferences initial={…}>`, mostrada só quando o prop compartilhado diz que há preferências; âncora de ajuda.
- Textos pt e en para as chaves novas, canais, categorias e descrições.
- Codegen regenerado e commitado.

**Cenários de navegador (Chromium, en e pt-BR; pasta `kit-e2e/etapa4/` no scratchpad, com `evidence.md`):**
1. A tabela mostra `account` travada e `team` com dois interruptores.
2. Desligar "E-mail" de `team`, recarregar: continua desligado; um convite novo grava no inbox e não envia e-mail.
3. Desligar "No app" de `team`: um convite novo não aparece na central e o e-mail sai.
4. Interruptor do canal inteiro desligado e religado mantém a escolha por categoria.
5. Teclado: Tab chega a cada interruptor, Espaço alterna, o travado é anunciado como desabilitado e não muda.
6. Falha ao salvar (rota respondendo 500): o interruptor volta e aparece o toast.
7. Pausar por 1 h pelo menu: sino com ícone e rótulo de pausado, linha "pausado até"; um convite novo conta no sino sem toast; o aviso de redefinição de senha (travado) chega com toast.
8. Retomar: a linha some e o foco vai para o botão do menu; nova chegada mostra toast.
9. Pausa em outra aba: a segunda aba mostra pausado sem recarregar.
10. Pausa curta (fim em segundos): o estado de pausado some sozinho.
11. SSR de `/settings` com preferências, sem aviso de hidratação em build de desenvolvimento.
12. A suíte das Etapas 1 a 3 continua passando.

- [ ] Implementar no kit com testes funcionais; rodar testes, typecheck, lint e stories do kit.
- [ ] Rodar os cenários; bug do pacote achado ali é corrigido no pacote, com teste.
- [ ] Atualizar a linha "Estado" do `roteiro.md` com os fatos. Commit.
