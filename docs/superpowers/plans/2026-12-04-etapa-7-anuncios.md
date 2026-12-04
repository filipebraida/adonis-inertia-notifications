# Etapa 7 — Anúncios

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O app publica um aviso para todos, para um tenant ou para um público nomeado (um papel, um plano, qualquer predicado), com validade opcional. Cada pessoa vê o aviso na central como um item a mais, com estado só dela (lido, visto, arquivado, adiado, removido), inclusive quem se cadastrou depois da publicação. O aviso sai da central de todos na hora em que vence, quando o app o retira, ou quando a pessoa deixa o público. Tudo é opcional: um app sem `announcements` na config não vê nada novo e não faz consulta a mais.

**Architecture:** Um anúncio é uma linha em `inbox_announcements`; o estado de cada pessoa vai para `inbox_announcement_states` só quando ela age sobre ele. Toda leitura combina as duas tabelas com as notificações: a lista lê `perPage + 1` de cada lado depois do mesmo cursor e intercala por id (o id do anúncio é um v7 criado na publicação pelo relógio do manager, então um cursor só serve às duas tabelas); as contagens continuam um comando só, com um `UNION ALL` de dois agregados de uma linha. Quem vê é decidido na leitura, por uma consulta pequena (os públicos distintos dos anúncios vivos) e uma chamada por público ao predicado configurado, que recebe a referência do dono, não a requisição. As escritas da pessoa viram upserts de estado; publicar, editar e retirar são uma escrita cada, com uma mensagem só de id num canal compartilhado quando o tempo real de anúncios está ligado.

**Tech Stack:** o das Etapas 1 a 6. Nenhuma dependência nova (o `uuid` já instalado cria o v7 com `msecs`, conferido no levantamento).

**Pré-requisito:** Etapa 6 concluída, inclusive as correções da revisão final dela (em andamento na árvore quando este plano foi escrito) e a Task 14 dela (linha "Estado" e "Planos detalhados" no `roteiro.md`). A metade manual da Etapa 5 (serviço de push real) continua com o autor e não bloqueia.

**Âncoras de linha:** lidas em `0a09e1b`–`b422c86`, com a árvore ainda mudando pelas correções da Etapa 6. Os nomes de método e arquivo valem; os números de linha podem ter andado alguns pontos: conferir com `grep` pelo nome antes de editar.

**Spec:** `docs/superpowers/specs/2026-12-01-adonis-notifications-design.md`, `docs/superpowers/roteiro.md` (linha 7: "um anúncio aparece na central de todos os usuários do kit"), o mapa de lacunas (`docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`, item A1 e as partes de N10, N11, N13, S3/S5/S6/S7, R1/R3, B1, I1/Y2, X1, C1 que ele toca) e o levantamento desta etapa, `docs/superpowers/notes/2026-12-04-etapa-7-levantamento.md`. O levantamento traz os arquivos e linhas da referência, o custo das três formas de guardar (§3) e a lista de pontos do nosso código que aprendem a segunda tabela (§5); cada task aponta a seção que deve ser lida. As decisões D1 a D18 do levantamento (§7) viraram as decisões abaixo, adotadas como recomendadas; onde este plano se afasta, a decisão diz por quê. O quadro "Still unverified" no topo do levantamento lista o que foi só lido: a task dona de cada item confere antes de depender dele.

**Referência (somente leitura), `REF/`:** a mesma das etapas anteriores (caminho no cabeçalho do levantamento).

## Decisões que esperam o autor

Nada começa antes do "ok" do autor nestas dez. Cada uma diz o padrão escolhido; a decisão de mesmo número abaixo traz a alternativa e o custo.

1. **Um anúncio é guardado uma vez e combinado na leitura.** Todo mundo que o app resolve vê o anúncio, inclusive quem se cadastrou depois, e o público é conferido de novo a cada leitura: quem entra no público passa a ver, quem sai deixa de ver, lido ou não.
2. **O público é um predicado nomeado na config que recebe o dono (`{ type, id, tenantId }`), não a requisição, e falha fechado.** Predicado que lança, que não responde booleano ou que foi tirado da config esconde o anúncio e registra no log; um anúncio nunca aparece para quem não devia.
3. **Tenants e estado:** anúncio sem tenant aparece em todo tenant; com tenant, só nele. O estado é da pessoa, não do tenant: lido num time, lido em todos (ao contrário de preferências e silenciadas, que são por tenant).
4. **Validade exata:** no instante de `expiresAt` o anúncio sai de toda lista (Arquivados e Adiados inclusive) e de toda contagem, também numa aba aberta sem recarregar.
5. **Limpeza:** `inbox:prune` apaga anúncios vencidos e os mais velhos que `pruneAfterDays` (90 dias por padrão), lidos ou não, com o estado de cada pessoa; notificações não lidas continuam guardadas para sempre.
6. **O que chega com um anúncio:** conta como não lido e não visto; nunca mostra toast de chegada (nem com `arrivalToasts: 'all'`); alertas do navegador (título, som, notificação do sistema) disparam, menos em pausa ou fora do horário; nunca vai por push, e-mail ou resumo.
7. **Preferências:** anúncio com categoria fica escondido enquanto a pessoa tem essa categoria desligada no inbox e volta quando ela religa; sem categoria ou com categoria travada, sempre aparece.
8. **O que a pessoa faz com um anúncio:** ler, desfazer leitura, ver, arquivar, adiar, selecionar em lote, "marcar tudo" e apagar, tudo só para ela ("apagar" tira da central dela). Não há concluir nem silenciar. A soneca termina com o anúncio de volta no lugar dele, não no topo como uma notificação adiada.
9. **Editar mantém o estado de cada pessoa:** uma correção do texto, do público ou da validade não volta como não lida; retirar tira de todos.
10. **Tempo real de anúncios é desligado por padrão:** sem ele, o anúncio aparece na próxima página ou leitura de contagens; ligado, cada aba aberta busca o anúncio depois de um atraso aleatório de até 1 s.

## Decisões de desenho (as marcadas com ⚠ mudam o que o usuário do pacote ou a pessoa recebe e esperam o "ok" do autor antes da task dona)

1. ⚠ **Guardar uma vez, combinar na leitura** (D1 e D4 do levantamento, a forma B do §3). Alternativas: uma linha do inbox por destinatário na publicação (o app teria de listar os usuários e pôr em dia os que se cadastram depois; N escritas e N mensagens por anúncio) ou uma linha por pessoa criada na primeira leitura (público congelado nessa leitura, precisa de lápide para "apagar"). Custo da escolha: todo caminho de leitura aprende a segunda tabela (§5 do levantamento) e os predicados rodam a cada leitura, inclusive nas contagens de cada mensagem de tempo real, em jobs.
2. ⚠ **Público:** `announcements.audiences` na config, `(owner: NotifiableRef, ...params: string[]) => boolean | Promise<boolean>` (D3). Na publicação, nome desconhecido lança. Na leitura, resposta não booleana, exceção ou nome que sumiu da config esconde e registra (nome do público e dono, nunca os parâmetros). Alternativa: `defineAudience()` em tempo de execução, como a referência; não serve, porque as contagens de tempo real rodam em jobs sem provider do app e o nome não seria conferido no boot. Custo: o app carrega o usuário dentro do predicado; "falhar fechado" é o oposto das preferências (que falham abertas), e o README diz por quê.
3. ⚠ **Tenants e estado** (D5): `tenant` na publicação; o estado é por pessoa (`notifiable_type`, `notifiable_id`), sem tenant. Alternativa: estado por pessoa e tenant, como notificações; custo dela: o mesmo aviso lido três vezes por quem está em três times. Custo da escolha: uma regra diferente das preferências e silenciadas, documentada.
4. ⚠ **Validade** (D6): `expires_at > agora` (estrito) em toda leitura, com o relógio do manager; `InboxCounts.nextExpiry` traz a validade mais próxima dos anúncios visíveis, e o cliente programa um timer como faz com `wakeAt`. Alternativa: tirar só na próxima atualização, como a referência. Custo: um agregado a mais e um timer no cliente.
5. ⚠ **Limpeza** (D7): `inbox.announcements.prune(days)`, chamado por `inbox:prune`, apaga os vencidos e os com `created_at` mais velho que `days`, lidos ou não; apaga os estados antes (não confia em cascata, §6 do levantamento). Alternativa: guardar anúncio sem validade para sempre. Custo: um anúncio não lido some depois de 90 dias por padrão; README.
6. ⚠ **O que chega** (D8): contado; sem toast; `onArrival` roda (alertas do navegador) salvo `quiet`; `quiet` é decidido na busca (`GET /:id`) pela pausa e pelo horário da pessoa naquele instante; nunca passa pelo Facteur (sem push, e-mail, resumo, `unlessReadWithin`). Alternativa: push opcional para avisos importantes. Custo: o app que quer push manda uma notificação.
7. ⚠ **Preferências** (D9): categoria desligada para o canal `inbox` no tenant da leitura esconde; uma leitura das preferências por leitura, só quando há anúncio vivo com categoria e `preferences` está configurado. Alternativa: ignorar preferências (a referência não ignora). Custo: essa leitura a mais.
8. ⚠ **Ações** (D10): `read`, `unread`, `seen`, `archive`, `unarchive`, `snooze`, `unsnooze`, `delete` (vira `dismissed_at`), lote, "marcar tudo" e `/seen/items`; `complete`, `mute`, `unmute` com id de anúncio respondem 404; a soneca respeita `MAX_SNOOZE_DAYS` e termina no lugar (o id não muda; `visible` sobe e o cliente sem lista recarrega). Alternativa: dar id novo ao acordar (impossível sem copiar a linha por pessoa). Custo: comportamento diferente da soneca de notificação, dito no README.
9. ⚠ **Editar e retirar** (D11): `update()` troca conteúdo, público, tenant ou validade, mantém o id e os estados e move `updated_at` (a revisão muda e as listas recarregam); `withdraw()` apaga anúncio e estados. Alternativa: opção "marcar como não lido de novo". Custo: mudança importante pede anúncio novo.
10. ⚠ **Tempo real** (D12): `announcements.broadcast: false` por padrão; ligado, `{ event: 'announcement', id, action }` em `notifications/announcements` ou `notifications/tenants/:tenant/announcements`, autorizados para qualquer requisição com dono resolvido (no canal de tenant, só do mesmo tenant); o cliente espera `random() * spread` (padrão 1000 ms) e busca `GET /:id`; 404 = não é para mim, sem erro. Alternativa: mandar por canal de dono (N mensagens). Custo: com ele ligado, N abas fazem N buscas em 1 s, cada uma rodando os predicados; `spread` é configurável.
11. **Opt-in** (D2): `announcements?: false | InboxAnnouncementsConfig`; desligado = `config.announcements === null`, nenhuma consulta, nenhuma chave nova no prop, nas contagens ou nos itens.
12. **API de publicação** (D13): `inbox.announcements.publish(message, options?)` com o nosso `InboxMessage`. Recusados com `E_INBOX_INVALID_MESSAGE` (a mensagem diz o método): `key()`, `once()`, `group()`, `collapse()`, `unlessReadWithin()`, `push()`, `toast()`, `quiet()`, `mention()`, ação com resultado, e também `actor()`, `type()` e `from()` (afasta-se do levantamento, que não os lista: a referência só expõe `body`, `icon`, `image`, `url`, `action(s)`, `category`, `with`, e um anúncio tem tipo fixo `announcement`). `options.key` torna a publicação idempotente (a segunda devolve a existente sem escrever nem anunciar). `useTransaction()` vale; a mensagem de tempo real sai depois do commit.
13. **Comando** (D14): `node ace inbox:announce` e `node ace inbox:announcements:withdraw`. Texto digitado não é traduzido a menos que seja chave (README).
14. **Auxiliares de teste** (D15): `assertAnnouncementVisible` e `assertAnnouncementHidden`, que leem pela mesma consulta de visibilidade e casam pela chave não traduzida e pelos valores (decisão I-1 da Etapa 5).
15. **Wire** (D16): como o §5.8 do levantamento, com uma diferença: `InboxItem.announcement` e `InboxItem.expiresAt` são opcionais no tipo (o servidor sempre manda), como `tag` da Etapa 5. O levantamento os queria obrigatórios; opcionais não quebram o tipo de fixtures e stories que o app já monta à mão, e o cliente lê ausência como `false`/`null`.
16. **Sem início agendado** (D17): o app publica de um job na hora que quiser.
17. **Escopo no kit** (D18), sem ⚠: a migração de criação, `announcements` na config com `broadcast: true`, as chaves pt/en e a publicação pelo comando da lib. Público `admins` com os papéis do kit só se custar menos de dez linhas; senão fica de fora. Detalhe do kit não vira pergunta ao autor.
18. **Tabelas e nomes:** `announcementsTable` (padrão `inbox_announcements`) e `announcementStatesTable` (padrão `inbox_announcement_states`) no topo da config, como `digestTable`. Nenhuma coluna da tabela de estados tem o nome de uma da tabela de anúncios (levantamento §1.3), para os fragmentos sem tabela (`notSnoozedCondition`, `tabCondition`) servirem à consulta unida. A chave idempotente se chama `unique_key`, não `key` como no levantamento: `KEY` é palavra reservada no MySQL e os fragmentos crus não citam colunas.
19. **Custo por leitura:** cada ponto de entrada de leitura (`counts()`, `page()`, a rota da lista, `GET /:id`, o prop compartilhado, as contagens de `#announce` e `#changed`) monta um `AnnouncementScope` uma vez: uma consulta (`DISTINCT audience, category` dos anúncios vivos do tenant); nenhuma linha → `null` e nenhum ramo de anúncio nas consultas seguintes; senão uma chamada por público distinto e, se houver categoria e `preferences`, uma leitura de preferências. O escopo passa adiante para a lista, as contagens e a revisão do mesmo ponto de entrada.
20. **Id fora do público = inexistente:** um id que não é linha do dono nem anúncio visível para ele responde 404, sem dizer se existe.
21. **`list()` e `find()` públicos continuam só notificações** (como a relação `inbox` da referência, docs `:200`); a central usa `listEntries()` e `findEntry()`, novos. README diz isso.
22. **Relógio:** `list()` (`inbox_manager.ts:3984-3986`, `whereSnoozed`/`whereActive` sem `now`) e `#apply` (`:4914`, `new Date()`) passam a usar o relógio do manager, para soneca, validade e carimbos de estado andarem juntos com `testing.setClock`.
23. **Critério de pronto:** no harness de navegador do kit, um anúncio publicado pelo comando da lib aparece no sino e em `/notifications` de dois usuários existentes e de um criado depois da publicação, em pt e en, e ler para um não lê para o outro.

## Global Constraints

- **Branches:** `feat/kit-adoption` (pacote) e `feat/adonis-inertia-notifications` (kit). Nada de merge, push ou publicação sem o autor pedir. Nunca `--no-verify`.
- **TDD estrito:** o teste que falha vem antes do código, em todo passo; nenhum passo "implementar" sem teste vermelho antes.
- **Verificações do pacote em toda task:** `pnpm test` (SQLite), `PG_PORT=5440 pnpm test:pg`, `pnpm typecheck`, `pnpm build`.
- **MySQL uma vez por task, no fim:** só as tasks que mexem em SQL ou migração (0, 1, 2, 3 e 6) rodam `MYSQL_PORT=3317 pnpm test:mysql`, **uma vez**, na árvore final da task, num MySQL 8 temporário (docker, `tmpfs`) removido ao fim da task. As outras não rodam MySQL. Falha nessa rodada é corrigida e só a suíte afetada roda de novo no MySQL.
- **SQL portável:** nenhum índice passa de 3072 bytes; sem índice parcial; sem função JSON de banco (`data` lido e escrito em JS); nenhuma coluna com nome reservado (`key`); os dois ramos de um `UNION ALL` com as mesmas colunas, todas por `SUM(CASE …)`/`MAX`/`MIN`, nunca um `NULL` solto; lista vazia num `IN` vira condição falsa; nada depende de `ON DELETE CASCADE` (o SQLite só o aplica com o pragma); tempos em `DATETIME`, escritos por `sqlDateTime()` e comparados com instante calculado em JS, nunca `NOW()`.
- **Relógio:** nenhuma regra nova lê `Date.now()` ou `new Date()` direto; tudo passa pelo relógio do manager (`#now`, `testing.setClock`).
- **Leitura logo depois de um commit vai na conexão de escrita** (`db.connection(nome, { mode: 'write' })`): a publicação que relê a linha, o upsert que relê o estado.
- **README:** bloco de código novo ou mudado tem espelho em `tests/types/readme/*.ts` e muda junto (`tests/readme_mirrors.spec.ts`).
- **Desligado = custo zero:** sem `announcements`, as contagens, o prop compartilhado, os itens e a contagem de consultas de `page()`, do prop e de `#announce` são idênticos aos da Etapa 6 (testes contam consultas). Recurso desligado = chave ausente, não `null`.
- **Público falha fechado** (decisão 2), ao contrário dos ganchos das etapas anteriores, que falham abertos.
- **Logs só com identificadores:** dono (`type`, `id`, `tenantId`), id do anúncio, nome do público, código do erro. Nunca título, corpo, parâmetros do público ou `data`.
- **Kit:** testes só contra `app_test` em 127.0.0.1:5440 (Postgres temporário) e Redis 6390; migrações só ali; nunca abrir `.env*`; nunca tocar no `pnpm dev` da porta 3333 nem nas portas dele; o harness de navegador roda num `git worktree` separado do kit, com portas próprias (inclusive a do HMR), sem deixar `apps/web/build`, rotas ou contêineres para trás. O kit mantém só a migração de criação (editada, nunca uma de alteração); o autor roda `migration:fresh` no banco de dev. O kit mostra a lib em uso com o mínimo de código; regras do `AGENTS.md` do kit valem inteiras.
- **Textos:** chaves novas do cliente em `src/client/ui/translations.ts`; o kit acrescenta pt e en de todas.
- **Nomes nossos:** arquivos em snake_case, tabelas `inbox_announcements` e `inbox_announcement_states`, atributos `data-inbox-*` (o `data-announcement` do `li` segue `data-read`/`data-archived`, que já existem). Adaptação da referência com crédito no topo do arquivo e no `NOTICE.md`. Contrato só em `src/wire.ts`.
- **`./testing` não importa `@adonisjs/*`** (guarda em `tests/build.spec.ts`).

## Review Focus

1. **Invariantes da leitura combinada (risco 1 do levantamento):** um anúncio entre duas páginas de notificações (nem repetido, nem perdido); `latest` e `visible` movem quando um anúncio é publicado, volta da soneca, entra no público ou tem a categoria religada; a revisão muda com publicação, edição, retirada, validade e estado; as contagens continuam um comando só (Task 2).
2. **Predicados:** que lança, que devolve `'true'` ou `1`, nome tirado da config; chamados uma vez por público por ponto de entrada; chamados nas contagens de uma chegada vinda de um job, sem requisição (Tasks 1 e 2).
3. **SQL nos três bancos:** o `UNION ALL` das contagens e da revisão, o upsert com `COALESCE` no MySQL (`ON DUPLICATE KEY UPDATE`), `expires_at` depois de 2038, `IN ()` vazio, estados apagados sem cascata no SQLite (Tasks 0, 1, 2, 3 e 6).
4. **Validade no instante exato:** `expires_at == agora` já some; o timer do cliente tira o item e a contagem cai sem requisição de lista; anúncio vencido não é achado por `GET /:id` nem aceita ação (Tasks 1, 2, 3 e 5).
5. **Tenants:** anúncio do tenant A invisível no B e num app sem tenants; anúncio sem tenant visível em todos; lido em A, lido em B; canal de tenant recusa assinatura de outro tenant e de visitante (Tasks 1, 3 e 4).
6. **Tudo desligado:** sem `announcements`, nenhuma consulta e nenhuma chave nova (Tasks 0, 2 e 4).
7. **Cliente diante de servidor antigo e vice-versa:** item sem `announcement`/`expiresAt`, prop sem `announcements`, mensagem `announcement` recebida por um cliente antigo (descartada por `isRealtimeMessage`) (Task 5).

## Aprendizados da Etapa 6 (valem como requisitos aqui)

- **MySQL no fim da task, uma vez** (Global Constraints). A Etapa 6 levou ~14 h, boa parte em rodadas de MySQL a cada passo.
- **Menos tasks, maiores:** peças que não podem ser recusadas em separado ficam na mesma task. Esta etapa tem dez tasks (0 a 9), contra quinze da Etapa 6.
- **Leitura logo depois de um commit na conexão de escrita; espelho do README; auxiliar de teste casa pela chave não traduzida; recurso desligado esconde o controle; pergunta sem resposta não é aprovação; um escritor por vez na árvore; rodadas de correção pequenas com status curto ao autor** (valem como nas Etapas 5 e 6).

---

### Task 0: Contrato, configuração e migração

**Ler:** levantamento §1.3, §5.1, §5.8, §6; decisões 11, 15 e 18; `src/define_config.ts:990-1063`, `src/types.ts:118-272,714-772`, `src/wire.ts:133-247,361-408,605-614,747-749`, `stubs/make/migration/inbox_notifications.stub:1-195`, `configure.ts:120-150`.

**Files:**
- Create: `stubs/make/migration/inbox_announcements.stub`, `src/announcements/models/inbox_announcement.ts`, `tests/migrations/6_inbox_announcements.ts`, `tests/types/announcements_config.ts`
- Modify: `src/wire.ts`, `src/types.ts`, `src/define_config.ts`, `src/errors.ts`, `stubs/config/inbox.stub` (bloco comentado), `stubs/make/migration/inbox_notifications.stub`, `configure.ts`, `index.ts`
- Test: `tests/define_config.spec.ts`, `tests/inbox/schema.spec.ts`, `tests/stubs.spec.ts`, `tests/configure.spec.ts`, `tests/wire.spec.ts`

**Interfaces — Produces:**
- `src/wire.ts`:
  - `InboxItem.announcement?: boolean` e `InboxItem.expiresAt?: string | null` (decisão 15);
  - `InboxCounts.nextExpiry?: string` (ISO; só presente enquanto um anúncio visível tem validade);
  - `InboxAnnouncementSettings = { channels: string[]; spread: number }` e `InboxSharedProp.announcements?: InboxAnnouncementSettings` (ausente com o recurso desligado; `channels: []` sem tempo real de anúncios);
  - `ItemResponse.quiet?: true` (só para anúncio, decisão 6);
  - `AnnouncementMessage = { event: 'announcement'; id: string; action: 'published' | 'updated' | 'withdrawn' }` (fora de `RealtimeMessage`: canal próprio, sem `counts`).
- `src/types.ts`: `InboxAudience = (owner: NotifiableRef, ...params: string[]) => boolean | Promise<boolean>`; `InboxAnnouncementsConfig = { audiences?: Record<string, InboxAudience>; broadcast?: boolean; spread?: number }`; `InboxConfig.announcements?: false | InboxAnnouncementsConfig`, `announcementsTable?: string`, `announcementStatesTable?: string`; `ResolvedInboxAnnouncements = { audiences: Record<string, InboxAudience>; broadcast: boolean; spread: number }`; `ResolvedInboxConfig.announcements: ResolvedInboxAnnouncements | null`.
- Padrões: `broadcast: false`, `spread: 1000`, `audiences: {}`.
- Erros no boot (`E_INBOX_INVALID_CONFIG`, a mensagem diz a chave): nome de público vazio, com `:` ou `,`, ou maior que 100; público que não é função; `spread` não inteiro ou fora de 0 a 60 000.
- `src/errors.ts`: `E_INBOX_UNKNOWN_AUDIENCE<[string]>` e `E_INBOX_ANNOUNCEMENTS_OFF` (publicar, editar ou retirar com o recurso desligado).
- `inbox_announcements`: `id` string(36) primária; `unique_key` string(255) nulo, único; `audience` string(255) nulo, indexado; `tenant_id` string(100) nulo (nulo = todo tenant), indexado; `type` string(100) (`'announcement'`); `category` string(255) nulo (mesmo tamanho da coluna do inbox, conferir no stub); `data` como o `data` de `inbox_notifications`; `expires_at` DATETIME nulo, indexado; `created_at`, `updated_at` DATETIME.
- `inbox_announcement_states`: `announcement_id` string(36) com FK para `inbox_announcements.id` `ON DELETE CASCADE` (só higiene; o código não depende dela); `notifiable_type` 100; `notifiable_id` 100; `read_at`, `seen_at`, `archived_at`, `snoozed_until`, `dismissed_at`, `state_changed_at` DATETIME (só `state_changed_at` não nulo); primária `(announcement_id, notifiable_type, notifiable_id)` (944 bytes em utf8mb4); índice `(notifiable_type, notifiable_id)` para `forgetOwner`.
- `InboxAnnouncement` (Lucid), tabela lida da config como `InboxDigestItem`; `data` com o mesmo `prepare`/`consume` de `InboxNotification`.
- O stub de criação cria também as duas tabelas; o stub novo cria só elas, para apps instalados; `configure` publica o que falta (mesma regra de `inbox_digest_items.stub`).

- [ ] Testes de `defineConfig`: `announcements` ausente ou `false` → `null`; `{}` → os padrões; cada erro de boot; tabelas padrão e trocadas; a config da Etapa 6 continua válida sem mudança.
- [ ] Testes de migração nos três bancos (`tests/inbox/schema.spec.ts`): `unique_key` recusa duplicata e aceita vários `NULL`; a primária de estados recusa o mesmo par; `expires_at` de 2040-01-01T00:00:00 e de 2027-03-28 01:30 voltam iguais; tamanho dos índices no MySQL ≤ 3072 bytes; nenhuma coluna de estados com nome de coluna de anúncios (lista de colunas comparada); `configure` publica o stub novo num app que já tem os outros cinco.
- [ ] Testes de tipo e de wire: config de entrada sem cast; um `InboxItem` montado sem `announcement`/`expiresAt` compila; `AnnouncementMessage` não é atribuível a `RealtimeMessage`.
- [ ] Implementar. Verificações + MySQL (uma vez). Commit.

### Task 1: Publicar, editar, retirar e quem vê

**Ler:** levantamento §1.2, §1.4, §2.1, §2.2, §2.3 ("Visible to"), §4 inteiro, §5.4; decisões 1 a 5, 7, 9, 12, 14, 18, 19 e 20; `src/inbox/inbox_query.ts:24-36,88-160,221-290`, `src/inbox/inbox_manager.ts:2673-2700` (`#skipsAsSwitchedOff`), `:3285-3303` (`allows`/`#allowsOn`), `:3576-3614` (`#storedPreferences`), `src/testing/inbox.ts:1-105`. Especificação: `REF/src/Announcement.php:84-382`, `REF/src/Models/InboxAnnouncement.php:107-191,438-470`, os testes de público, validade, contexto e preferências de `REF/tests/AnnouncementTest.php`. **Conferir antes de depender:** `v7({ msecs })` do quadro do levantamento (primeiro teste).

**Files:**
- Create: `src/announcements/announcement_manager.ts`, `src/announcements/audiences.ts`, `src/announcements/visibility.ts`, `src/testing/announcements.ts`
- Modify: `src/inbox/inbox_manager.ts` (expõe `announcements`), `src/testing/main.ts`, `index.ts`
- Test: `tests/announcements/publish.spec.ts`, `tests/announcements/visibility.spec.ts`, `tests/testing/announcements.spec.ts`

**Interfaces — Consumes:** config, erros, modelo e tabelas da Task 0.

**Interfaces — Produces:**
- `AnnouncementOptions = { audience?: string | readonly [name: string, ...params: string[]] | null; tenant?: string | number | null; expiresAt?: Date | null; key?: string | null }`.
- `class AnnouncementManager` em `inbox.announcements` (o manager o cria como `digests`):
  - `publish(message: InboxMessage, options?: AnnouncementOptions): Promise<InboxAnnouncement>` — id `v7({ msecs: now })`; recusas da decisão 12; `expiresAt` no passado ou inválida, parâmetro com `,`, público serializado acima de 255 → `E_INBOX_INVALID_MESSAGE`; público desconhecido → `E_INBOX_UNKNOWN_AUDIENCE`; tamanhos por `checkFieldLengths`; `key` existente → devolve a existente; grava na transação da mensagem; depois do commit chama o gancho de tempo real (a Task 4 o preenche; aqui um no-op testável).
  - `update(idOrKey: string, message: InboxMessage | null, options?: Omit<AnnouncementOptions, 'key'>): Promise<InboxAnnouncement | null>` — chave dada substitui, ausente mantém; mesmas validações; `null` quando não acha.
  - `withdraw(idOrKey: string): Promise<boolean>` — apaga estados, depois o anúncio.
  - `find(idOrKey: string): Promise<InboxAnnouncement | null>` — primeiro por id, depois por `unique_key`.
  - `scopeFor(target: NotifiableRef, client?: QueryClientContract): Promise<AnnouncementScope | null>`, com `AnnouncementScope = { now: Date; tenantId: string | null; audiences: string[]; switchedOff: string[] }` (decisão 19); `null` também com o recurso desligado, sem consulta.
  - `findVisible(target: NotifiableRef, id: string, scope: AnnouncementScope | null): Promise<AnnouncementRow | null>`.
  - Todos os de escrita lançam `E_INBOX_ANNOUNCEMENTS_OFF` com o recurso desligado.
- `src/announcements/audiences.ts`: `formatAudience(audience: AnnouncementOptions['audience']): string | null` (`'name:p1,p2'`); `parseAudience(stored: string): { name: string; params: string[] }`; `evaluateAudiences(stored: string[], audiences: Record<string, InboxAudience>, owner: NotifiableRef, logger: Logger): Promise<string[]>` (os que incluem; falha fechada da decisão 2).
- `src/announcements/visibility.ts`: `visibleAnnouncements(client: QueryClientContract, tables: { announcements: string; states: string }, target: NotifiableRef, scope: AnnouncementScope): AnnouncementQuery` — `LEFT JOIN` do estado da pessoa; `dismissed_at IS NULL`; `expires_at IS NULL OR expires_at > :now`; `audience IS NULL OR audience IN (:audiences)`; `tenant_id IS NULL OR tenant_id = :tenant` (com tenant `null`, só `tenant_id IS NULL`); `category IS NULL OR category NOT IN (:switchedOff)`. `AnnouncementRow = { id: string; type: string; category: string | null; data: InboxData; expiresAt: Date | null; createdAt: Date; readAt: Date | null; seenAt: Date | null; archivedAt: Date | null; snoozedUntil: Date | null }`.
- `src/testing/announcements.ts`: `assertAnnouncementVisible(assert, inbox, target, matcher?: string | ((row: AnnouncementRow) => boolean))` e `assertAnnouncementHidden(assert, inbox, target, matcher)`; a mensagem de falha lista o que está visível; falham com o recurso desligado. Exportados em `src/testing/main.ts`.

- [ ] Teste do v7 com `msecs` (as três comparações do quadro do levantamento).
- [ ] Testes de publicação (`publish.spec.ts`): grava uma linha com `type: 'announcement'`, `data` = `toData()` e id ordenado pelo relógio do manager; cada recusa da decisão 12 com o nome do método na mensagem; `expiresAt` no passado e exatamente agora recusadas; público desconhecido e parâmetro com `,`; `key` repetida devolve a mesma linha e não chama o gancho; `useTransaction` com rollback não deixa linha nem chama o gancho (três bancos); `update` mantém id e estados e move `updated_at`; `update` e `withdraw` por id e por chave; `withdraw` apaga os estados mesmo no SQLite sem pragma; recurso desligado lança `E_INBOX_ANNOUNCEMENTS_OFF`.
- [ ] Testes de visibilidade (`visibility.spec.ts`), com `assertAnnouncementVisible/Hidden`: sem público → todos os donos; usuário criado depois da publicação vê; público `role` com parâmetros inclui e exclui; quem sai do público deixa de ver, lido ou não; predicado que lança, que devolve `'true'`, `1` ou `undefined`, e nome tirado da config → escondido e um `warn` com só nome e dono; uma chamada por público distinto por `scopeFor`, mesmo com dez anúncios do mesmo público; validade (`expires_at` = agora → escondido; 1 ms antes → visível; 2040 → visível) com `setClock`; tenant A × B × `null`, anúncio sem tenant em todos; categoria desligada no inbox esconde e religada mostra; categoria travada sempre mostra; `dismissed_at` esconde; nenhum anúncio vivo → `scopeFor` faz uma consulta e devolve `null`; recurso desligado → zero consultas.
- [ ] Testes dos auxiliares: cada um passa e falha quando deve, casando pela chave não traduzida e pelos valores.
- [ ] Implementar com crédito (`REF/src/Announcement.php`, `REF/src/Models/InboxAnnouncement.php`). Verificações + MySQL (uma vez). Commit.

### Task 2: Leituras combinadas (lista, contagens, revisão, prop e `GET /:id`)

**Ler:** levantamento §1.2, §1.6, §3 (coluna B), §5.2, §6, §9 item 1; decisões 1, 4, 6, 8, 19, 20, 21 e 22; `src/inbox/inbox_manager.ts:2405-2435` (`counts`/`#read`), `:3959-4046` (`list`, `find`, `findByAnyId`), `:4700-4832` (`page`, `revision`), `:4931-5110` (`#counts`, `#summary`, `#announce`, `#changed`); `src/http/shared_props.ts:35-80`; `src/http/inbox_controller.ts:95-134`; `src/inbox/serializer.ts:55-140`. Especificação: `REF/src/Concerns/IncludesAnnouncements.php:31-131`, `REF/src/Concerns/PaginatesInbox.php:37-53`, `REF/src/Concerns/SummarizesInbox.php:119-141`, `REF/src/Concerns/ReadsInboxWithSummary.php:59-61`, `REF/src/Models/InboxAnnouncement.php:389-413`.

**Files:**
- Create: `src/announcements/serializer.ts`
- Modify: `src/inbox/inbox_manager.ts`, `src/inbox/serializer.ts` (extrai a tradução de texto e ações para uma função interna usada pelos dois; sem mudança de comportamento), `src/http/shared_props.ts`, `src/http/inbox_controller.ts`
- Test: `tests/announcements/reads.spec.ts`, `tests/http/announcements.spec.ts`, `tests/http/shared_props.spec.ts`, `tests/inbox/counts.spec.ts`, `tests/inbox/serializer.spec.ts`

**Interfaces — Consumes:** `scopeFor`, `visibleAnnouncements`, `findVisible`, `AnnouncementRow` da Task 1.

**Interfaces — Produces:**
- `InboxEntry = { kind: 'notification'; row: InboxNotification } | { kind: 'announcement'; row: AnnouncementRow }`.
- `manager.listEntries(target: NotifiableRef, opts?: ListOptions, scope?: AnnouncementScope | null): Promise<{ entries: InboxEntry[]; nextCursor: string | null }>` — `perPage + 1` de cada lado com o mesmo filtro (`all`/`unread`/tab: não arquivado, não adiado; `archived`; `snoozed`), tab por `tabCondition` e categoria sobre a consulta unida; intercala por id decrescente; corta em `perPage`. `list()` continua igual (decisão 21).
- `manager.findEntry(target: NotifiableRef, id: string, scope?: AnnouncementScope | null): Promise<InboxEntry | null>` — `findByAnyId` e depois `findVisible`.
- `manager.latestIds(target: NotifiableRef, limit: number, scope?: AnnouncementScope | null): Promise<string[]>` (o prop deixa de montar a consulta ele mesmo).
- `#summary(client, target, pause, scope)`: um comando, o agregado atual `UNION ALL` o agregado dos anúncios visíveis com as mesmas colunas posicionais (`unread`, `unseen`, `latest`, `visible`, `due` = 0, `wake_at`, `next_expiry`, `c0…`, `t0…`); somado em JS; `latest` = o maior, `wakeAt` = o menor, `due` só das notificações, `nextExpiry` = `MIN(expires_at)` dos visíveis (ausente sem nenhum). Sem escopo (`null`), o comando é o de hoje.
- `revision(target, scope?)`: um comando com `UNION ALL` (`MAX(updated_at)` e contagens das notificações; `MAX(updated_at)`, `MAX(state_changed_at)` e as mesmas contagens dos anúncios visíveis); `null` só quando os dois lados estão vazios.
- `serializeAnnouncement(row: AnnouncementRow, translator: Translator, tabs: Pick<InboxTabConfig, 'key' | 'category' | 'meta'>[]): InboxItem` — `type: 'announcement'`, `announcement: true`, `expiresAt`, `group: null`, `toast: null`, `actor: null`, `muted: false`, `actors: []`, `actorCount: 0`, `total: 1`, `result: null`, `tag: id`. `serializeItem` passa a mandar `announcement: false` e `expiresAt: null`.
- Pontos de entrada montam o escopo uma vez e o passam adiante: `counts()`/`#read`, `page()`, a rota `index`, `show`, `build` do prop, `#announce` e `#changed`.
- `show`: anúncio responde com `quiet: true` quando `quietState(target)` diz pausa ou fora do horário agora (decisão 6); notificação sem a chave.

- [ ] Testes de lista (`reads.spec.ts`): anúncio entre duas páginas de notificações, sem repetir nem perder, com `perPage` 1, 2 e 20; só anúncios; filtros `unread`, `archived`, `snoozed`, tab por categoria e por meta, categoria; cursor que é id de anúncio; `listEntries` com o recurso desligado = `list()`.
- [ ] Testes de contagens (`counts.spec.ts`): `unread`, `unseen`, categorias e tabs somam os anúncios; `latest` é o anúncio quando é o mais novo; `visible` sobe quando a soneca de um anúncio acaba sem mudar `latest`; `wakeAt` pega a soneca do anúncio, `due` não; `nextExpiry` presente e ausente; um comando só (contar consultas: escopo + 1); com o recurso desligado, as contagens e o número de consultas iguais aos da Etapa 6.
- [ ] Testes de revisão: muda com publicação, edição, retirada, validade vencida (relógio), entrada no público e mudança de estado; não muda com uma leitura sem mudança.
- [ ] Testes HTTP (`tests/http/announcements.spec.ts`, `shared_props.spec.ts`): `GET /` e `page()` trazem o anúncio serializado; `GET /:id` acha anúncio visível, 404 para fora do público, vencido, removido ou de outro tenant; `quiet: true` em pausa e fora do horário, ausente fora disso; `latestIds` intercala; o prop chama cada predicado uma vez; contagens de uma chegada vinda de um job (`#announce` sem requisição) contam o anúncio.
- [ ] Testes do serializador: campos fixos do anúncio; `serializeItem` com `announcement: false`, `expiresAt: null` e o resto igual.
- [ ] Trocar o relógio de `list()` pelo do manager (decisão 22), com um teste de soneca que vence pelo `setClock`.
- [ ] Implementar com crédito (`REF/src/Concerns/IncludesAnnouncements.php`). Verificações + MySQL (uma vez). Commit.

### Task 3: Ações da pessoa sobre um anúncio

**Ler:** levantamento §5.3, §6 ("Upserts of state"); decisões 3, 8 e 20; `src/inbox/inbox_manager.ts:4115-4263` (`mark`, `snooze`, `unsnooze`, `#mark`, `markAll`, `complete`), `:2864-2895` (`mute`), `:4865-4929` (`#pending`, `#apply`); `src/http/inbox_controller.ts:142-200,467-600` (`mark`, `snooze`, `#muting`, `complete`, `markAll`, `batch`, `seenItems`, `open`). Especificação: `REF/src/Models/InboxAnnouncementState.php:207-222`, `REF/src/Concerns/RunsBatchActions.php:76,123-127`, `REF/src/Concerns/UpdatesNotificationsInBulk.php:34-130`.

**Files:**
- Modify: `src/announcements/visibility.ts` (upsert de estado), `src/inbox/inbox_manager.ts`, `src/http/inbox_controller.ts`
- Test: `tests/announcements/state.spec.ts`, `tests/http/announcements.spec.ts`

**Interfaces — Consumes:** Tasks 1 e 2 (`findEntry`, `scopeFor`, `visibleAnnouncements`).

**Interfaces — Produces:**
- `applyAnnouncementState(trx: TransactionClientContract, tables, target: NotifiableRef, ids: string[], action: ChangeAction, stamp: string, until?: string): Promise<string[]>` — só os ids visíveis que a ação de fato muda (a regra de `#pending`); upsert em blocos de `CHUNK` com `onConflict(['announcement_id', 'notifiable_type', 'notifiable_id']).merge(...)`; `read` = `COALESCE` em `read_at` e `seen_at` como `#apply`; `delete` = `dismissed_at`; sempre `state_changed_at`.
- `mark`, `snooze`, `unsnooze`, `markAll` (o mesmo escopo de hoje, inclusive `before` e `onlyRead`), lote e `/seen/items` separam os ids por tabela e devolvem um só `InboxChange` com todos os ids; `#changed` anuncia como hoje.
- `complete`, `mute`, `unmute` com id de anúncio → 404; `snooze` mantém `MAX_SNOOZE_DAYS`; a volta da soneca (`wake`) não toca anúncios.
- `GET /:id/open` de anúncio: marca lido para a pessoa e redireciona para a `url` segura, como uma notificação.
- `#apply` passa a carimbar pelo relógio do manager (decisão 22).

- [ ] Testes do manager (`state.spec.ts`), nos três bancos: ler, desfazer, ver, arquivar, desarquivar, adiar, acordar e apagar um anúncio criam e mudam só a linha de estado daquela pessoa; outra pessoa continua não lida; `read` depois de `seen` mantém o `seen_at` antigo (MySQL incluído); `delete` esconde para ela e não para outra; ação repetida devolve `ids: []`; anúncio fora do público, vencido ou de outro tenant não é tocado; `markAll('read', { before })` inclui anúncios até o id; `markAll` com tab e categoria; `archiveAll({ onlyRead })`; lido no tenant A aparece lido no B (decisão 3); 600 ids no lote (blocos); carimbos pelo `setClock`.
- [ ] Testes HTTP: cada rota de ação com id de anúncio (200 com `change.ids`), `complete`/`mute`/`unmute` 404, lote misturado, `/seen/items` misturado, `open` redireciona e marca, id de anúncio de fora do público 404 em toda rota.
- [ ] Implementar com crédito. Verificações + MySQL (uma vez). Commit.

### Task 4: Tempo real no servidor

**Ler:** levantamento §1.5, §2.4, §5.5; decisões 6 e 10; `src/realtime/channels.ts`, `src/realtime/transmit_broadcaster.ts:22-101`, `src/types.ts:860-883` (`InboxBroadcaster`), `src/http/shared_props.ts:35-80`. Especificação: `REF/src/Events/AnnouncementPublished.php:279-324`, `REF/src/NotificationsServiceProvider.php:173-178`.

**Files:**
- Modify: `src/realtime/channels.ts`, `src/realtime/transmit_broadcaster.ts`, `src/types.ts`, `src/announcements/announcement_manager.ts`, `src/http/shared_props.ts`
- Test: `tests/realtime/channels.spec.ts`, `tests/realtime/transmit_broadcaster.spec.ts`, `tests/announcements/broadcast.spec.ts`, `tests/http/shared_props.spec.ts`

**Interfaces — Consumes:** o gancho pós-commit de `publish`/`update`/`withdraw` da Task 1.

**Interfaces — Produces:**
- `ANNOUNCEMENT_CHANNEL_PATTERNS = ['notifications/announcements', 'notifications/tenants/:tenant/announcements'] as const` (dois e quatro segmentos, sem colisão com os padrões de dono).
- `announcementChannel(tenantId: string | null): string | null` (o canal de um anúncio; tenant `''` → `null`) e `announcementChannelsFor(target: NotifiableRef): string[]` (o geral e, com tenant, o do tenant).
- `InboxBroadcaster.announced?(payload: { id: string; action: AnnouncementMessage['action']; tenantId: string | null }): void | Promise<void>` e `announcementChannelsFor?(target: NotifiableRef): string[]`, opcionais (um broadcaster do app sem eles não anuncia).
- `authorizeInboxChannels` autoriza também os dois padrões: requisição com `targetFor(ctx)` não nulo; no de tenant, o tenant decodificado igual ao do dono.
- Com `broadcast: true`, `publish`, `update` e `withdraw` chamam `announced` depois do commit; com `false`, nada.
- Prop: `announcements: { channels, spread }` com o recurso ligado (`channels: []` sem `broadcast` ou sem transporte); chave ausente com ele desligado.

- [ ] Testes de canais: nomes, segmentos codificados, tenant vazio, um nome de anúncio nunca casa um padrão de dono e vice-versa.
- [ ] Testes de autorização com o `TransmitLike` falso: dono resolvido assina o geral; visitante recusado; tenant A recusa assinatura do canal do B.
- [ ] Testes de envio (`broadcast.spec.ts`): publicar, editar e retirar mandam uma mensagem só de id no canal certo (geral ou do tenant), depois do commit; rollback não manda; `key` repetida não manda; `broadcast: false` não manda; a mensagem não leva título, público nem contagens.
- [ ] Testes do prop: chave com canais e `spread`, com `channels: []` sem `broadcast`, ausente com o recurso desligado.
- [ ] Implementar com crédito. Verificações (sem MySQL: nenhum SQL novo). Commit.

### Task 5: Cliente — store, tempo real, validade e o item na UI

**Ler:** levantamento §2.4, §2.5, §5.6; decisões 4, 6, 8, 10 e 15; `src/client/core/realtime.ts:80-160,435-526`, `src/client/core/inbox_store.ts:1589-1620` (`fetchToPlace`), `:3995-4015` (chegada e `announce`), `:3200-3290` (`armWake`), `src/client/core/arrival_toasts.ts:60-76`, `src/client/ui/inbox_item.ts:28-140` (`itemControls`), `src/client/ui/icons.ts:30-45`, `src/client/react/item_group.tsx:150-180`, `src/client/react/notification_item.tsx:460-545`. Especificação: `REF/js/realtime.ts:15-16,80-135`, `REF/js/inbox.ts:210-225,341-342,868,1490-1530`, `REF/react/src/NotificationItem.tsx:113,155`, `REF/react/src/ItemGroup.tsx:75`, `REF/js/icons.ts:73`, `REF/js/translations.ts:104`.

**Files:**
- Modify: `src/client/core/realtime.ts`, `src/client/core/inbox_store.ts`, `src/client/core/arrival_toasts.ts`, `src/client/ui/inbox_item.ts`, `src/client/ui/icons.ts`, `src/client/ui/translations.ts`, `src/client/react/item_group.tsx`, `src/client/react/notification_item.tsx`, `src/client/core/index.ts`, `NOTICE.md`
- Test: `tests/client/inbox_announcements.spec.ts` (novo), `tests/client/realtime.spec.ts`, `tests/client/ui/inbox_item.spec.ts`, `tests/client/ui/translations.spec.ts`, `tests/client/react/notification_item.spec.tsx`, `tests/client/react/notification_list.spec.tsx`, `tests/client/react/ssr.spec.tsx`

**Interfaces — Consumes:** wire da Task 0; servidor das Tasks 2 a 4.

**Interfaces — Produces:**
- `isAnnouncementMessage(value: unknown): value is AnnouncementMessage`; `isRealtimeMessage` continua recusando a mensagem de anúncio (sem `counts`).
- `InboxSharedState.announcementChannels: string[]` e `announcementSpread: number` (de `announcements`; servidor antigo → `[]` e `0`).
- `connectRealtime` assina também cada canal de `announcementChannels` e entrega a `inbox.receiveAnnouncement(msg)`; troca de dono troca as assinaturas.
- `InboxApi.receiveAnnouncement(msg: AnnouncementMessage): Promise<void>`: `published` → espera `random() * spread` (timers e `random` injetáveis) → `GET /:id`; 404 → nada (sem erro, sem toast); 200 → aplica as contagens e põe o item nas listas como uma chegada; `onArrival` salvo `quiet`; `updated` → busca e troca no lugar, 404 tira; `withdrawn` → tira das listas e relê as contagens.
- Itens normalizados onde o store os recebe: ausência = `announcement: false`, `expiresAt: null`.
- Validade: um timer para o menor entre `counts.nextExpiry` e os `expiresAt` dos itens carregados; ao disparar, tira os vencidos das listas e chama `refresh()`; rearmado como `armWake`.
- `arrivalToast` devolve `undefined` para anúncio em qualquer modo.
- `itemControls` sem `mute`, `unmute` e `complete` para anúncio; o rótulo de `delete` vira `inbox_announcement_remove`.
- Ícone `announcement` (megafone) em `icons.ts`, usado quando o anúncio não tem ícone nem imagem; prefixo `sr-only` `inbox_announcement` + `": "` antes do título; `data-announcement="true"` no `li` (ausente nas notificações).
- Chaves: `inbox_announcement` ("Announcement"), `inbox_announcement_remove` ("Remove").

- [ ] Testes do store (`inbox_announcements.spec.ts`): `published` busca depois do atraso (relógio falso, `random` = 0,5 → 500 ms) e não antes; 404 silencioso; item entra no topo, contagens aplicadas, `onArrival` chamado uma vez e nenhum toast com `arrivalToasts: 'all'`; `quiet` não chama `onArrival`; `updated` troca no lugar, 404 tira; `withdrawn` tira e relê; o timer de validade tira o item e relê as contagens sem requisição de lista; `nextExpiry` arma o timer sem item carregado; item de servidor antigo sem os campos; troca de usuário cancela buscas pendentes.
- [ ] Testes de tempo real: `connectRealtime` assina dono + anúncios, solta tudo ao trocar de dono, não assina nada de anúncio com `announcementChannels: []`; `isRealtimeMessage` recusa a mensagem de anúncio.
- [ ] Testes de UI e React: controles do anúncio; megafone sem ícone e o ícone do item quando houver; prefixo lido em en e pt; `data-announcement` só no anúncio; hidratação sem aviso com um anúncio na lista; nada muda para uma lista sem anúncio.
- [ ] Implementar com crédito. Verificações (sem MySQL). Commit.

### Task 6: Limpeza, comandos e documentação

**Ler:** levantamento §2.6, §5.7; decisões 5, 13, 14 e 21; `commands/inbox_prune.ts`, `commands/inbox_digests_send.ts`, `commands/main.ts`; `README.md` (seções de testes e de comandos).

**Files:**
- Create: `commands/inbox_announce.ts`, `commands/inbox_announcements_withdraw.ts`, `tests/types/readme/announcements_config.ts`, `tests/types/readme/announcements_publish.ts`, `tests/types/readme/testing_announcements.ts`
- Modify: `src/announcements/announcement_manager.ts`, `commands/inbox_prune.ts`, `commands/main.ts`, `README.md`, `CHANGELOG.md`, `NOTICE.md`, `tests/readme_mirrors.spec.ts`
- Test: `tests/announcements/prune.spec.ts`, `tests/commands/announcements.spec.ts`, `tests/commands.spec.ts`

**Interfaces — Produces:**
- `inbox.announcements.prune(days?: number): Promise<number>` (decisão 5; estados apagados antes) e `inbox.announcements.forgetOwner(target: NotifiableRef): Promise<number>` (estados da pessoa, para exclusão de conta). `inbox:prune` chama `prune` com o recurso ligado e imprime a contagem.
- `node ace inbox:announce <title> [--body] [--url] [--icon] [--category] [--audience name:p1,p2] [--tenant] [--expires 30m|12h|7d|ISO] [--key]`: publica e imprime o id; erro de validação sai com código 1 e a mensagem do erro; recurso desligado → código 1 com uma linha dizendo isso.
- `node ace inbox:announcements:withdraw <idOrKey>`: código 0 quando retirou, 1 quando não achou.
- README "Announcements": início rápido (config, migração, `publish`); públicos (assinatura, dono em vez de requisição, falha fechada e por quê, custo por leitura e o aviso da referência); `update`/`withdraw`/`key`; tenants e estado por pessoa; validade; o que chega e o que nunca chega; preferências; ações e a soneca no lugar; tempo real, `spread` e a busca em massa; limpeza; comandos; `list()`/`find()` só de notificações; "Testando anúncios". CHANGELOG; NOTICE com os arquivos adaptados.

- [ ] Testes de `prune` nos três bancos: vencido apagado; mais velho que `days` apagado lido ou não; vivo e novo mantido; estados apagados junto (SQLite sem pragma); relógio do manager. Teste de `forgetOwner`.
- [ ] Testes dos comandos: publica com cada opção (`--expires 7d` vira agora + 7 dias pelo relógio do manager; ISO aceito; `--expires 0d` e lixo recusados); público desconhecido sai com 1; `--key` repetida não duplica; withdraw por id e por chave; comandos listados em `commands/main.ts`.
- [ ] README e espelhos; `tests/readme_mirrors.spec.ts` verde. CHANGELOG, NOTICE.
- [ ] Implementar. Verificações + MySQL (uma vez). Commit.

### Task 7: Kit — anúncio para todos

**Ler:** levantamento §8 inteiro; decisão 17; `AGENTS.md` do kit (raiz e `apps/web`); `packages/skills/notifications/SKILL.md`. **Antes de começar:** o "ok" do autor nas dez decisões do topo.

**Files (kit, `apps/web`):**
- Modify: a migração de criação `app/notifications/database/migrations/1796144913058_create_inbox_notifications_table.ts` (igual ao stub atual, com as duas tabelas), `config/inbox.ts` (`announcements: { broadcast: true }`), `app/notifications/resources/lang/{en,pt}/inbox.json` (as duas chaves do cliente), `app/notifications/resources/lang/{en,pt}/notifications.json` (`announcements.welcome` e `announcements.welcome_body`), `packages/skills/notifications/SKILL.md` (um parágrafo: publicar pelo comando, público na config)
- Test: `app/notifications/tests/functional/notifications/announcements.spec.ts`

- [ ] Teste funcional: publicar com `inbox.announcements.publish()`; dois usuários e um criado depois veem o anúncio em `GET /notifications` (rota da lib); ler para um deixa o outro não lido; `inbox:announcements:withdraw` tira de todos.
- [ ] Testes, typecheck, lint e stories do kit verdes. Commit pequeno.

### Task 8: Validação no navegador

**Ler:** levantamento §8 ("The browser check") e §9 item 5; decisão 23. O harness roda num `git worktree` separado do kit, com portas próprias, contra `app_test` (Postgres 5440) e Redis 6390, e não deixa nada para trás.

- [ ] A1, critério de pronto: `node ace inbox:announce announcements.welcome --body announcements.welcome_body --expires 7d` no harness; dois usuários existentes e um convidado depois veem o anúncio no sino e em `/notifications`, com o megafone e "Anúncio:"/"Announcement:" na árvore de acessibilidade, em pt-BR e em inglês.
- [ ] A2: ler, arquivar, adiar (volta no lugar ao vencer) e remover para um usuário não muda nada para o outro.
- [ ] A3: aba aberta recebe o anúncio em até ~1 s sem recarregar, sem toast, com a contagem no título; usuário em pausa recebe sem alerta.
- [ ] A4: `--expires 2m`: o item e a contagem somem na hora numa aba aberta, sem recarregar; `withdraw` tira de abas abertas.
- [ ] A5: SSR de `/notifications` com um anúncio, sem aviso de hidratação em build de desenvolvimento.
- [ ] Regressão: as suítes das Etapas 1 a 6 continuam passando.
- [ ] `evidence.md` em `kit-e2e/etapa7/`, dizendo o que foi provado e o que não foi (navegadores não verificados; carga de muitas abas).
- [ ] Bug do pacote achado aqui é corrigido no pacote, com teste. Commit.

### Task 9: Roteiro e documentos

**Files:** `docs/superpowers/roteiro.md`, `docs/superpowers/notes/2026-12-0X-etapa-7-evidencia-navegador.md` (cópia da evidência), `CHANGELOG.md` se faltar algo.

- [ ] Linha "Estado" da Etapa 7 no `roteiro.md` com os fatos: commits do pacote e do kit, número de testes em SQLite, Postgres e MySQL 8, testes e stories do kit, cenários de navegador e o que ficou sem verificação; a linha de "Planos detalhados" com este plano e o levantamento, e quais ⚠ o autor confirmou.
- [ ] Cópia da evidência em `docs/superpowers/notes/`. Mostrar ao autor o que foi entregue e escrever o plano da Etapa 8. Commit.

## Fora desta etapa

- Início agendado (`startsAt`, decisão 16).
- Push, e-mail ou resumo de anúncio (decisão 6).
- Estado por tenant (decisão 3) e "marcar como não lido de novo" ao editar (decisão 9).
- Eventos `inbox:announcement_*` para auditoria: só se o autor pedir.
- Página de administração de anúncios no kit e `inbox:announcements:list`.
- Anúncio para visitante (sem inbox, sem anúncio; um banner público é conteúdo da página do app).
- Vue (Etapa 8).
