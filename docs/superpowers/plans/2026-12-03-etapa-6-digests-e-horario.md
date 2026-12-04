# Etapa 6 — Digests e horário de notificação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O usuário escolhe, por categoria, receber os e-mails na hora ou num resumo por hora, por dia ou por semana, no fuso dele. Ele também define o horário em que aceita ser notificado: fora dele a chegada no inbox é silenciosa e o e-mail espera o horário começar, como já espera o fim de uma pausa. Uma notificação pode pedir que e-mail ou push só saiam se o item continuar não lido depois de N minutos (`unlessReadWithin`). Tudo é opcional: um app que não configura `digests` nem `notificationHours` não vê nada novo.

**Architecture:** O e-mail retido vai para uma tabela nossa, `inbox_digest_items`, por dono e tenant. Quem decide reter é o mixin `withInboxRules()`: depois das preferências, ele troca o `as<Canal>Message()` do canal retido por um que grava o item na transação do envio e devolve `null`, que é como o Facteur pula um canal só. O item guarda um id de envio criado pelo mixin, que `store()` usa como id da linha do inbox; assim o resumo sabe se o item foi removido ou lido. Um remetente, `inbox.digests.sendDue()`, reivindica os itens vencidos com token e prazo (portável nos três bancos), confere de novo as regras, monta o resumo a partir dos dados guardados, no idioma e no fuso do dono, e envia uma `InboxDigestNotification` pelo Facteur. O app agenda o remetente: comando `inbox:digests:send` por cron, ou um workflow durável a cada minuto, que é o que o kit faz. Horário de notificação e fuso ficam na linha de ajustes da pessoa, junto da pausa; a conta de horário usa Luxon, carregado sob demanda.

**Tech Stack:** o das Etapas 1 a 5. `luxon` vira dependência par opcional (decisão 10); `@adonisjs/mail` entra só como dependência de desenvolvimento (decisão 24).

**Pré-requisito:** Etapa 5 concluída (a metade manual dela, com serviço de push real, continua com o autor e não bloqueia). A decisão 18 da Etapa 4 (o convite do kit também por e-mail) foi confirmada pelo autor em 2026-12-04 ("pode manter").

**Confirmação do autor (2026-12-04, "segue"):** ele confirmou as decisões 1, 5, 6, 7, 11, 12 e 13, apresentadas em termos da lib, e deixou as demais marcadas com ⚠ (2, 3, 4, 8, 9, 10, 14) para o executor decidir e registrar. Orientação dele: o foco é a lib; o kit serve para avaliar o uso. Na Task 12 o kit recebe o mínimo que mostra o recurso funcionando, e detalhe do kit não vira pergunta para o autor.

**Spec:** `docs/superpowers/specs/2026-12-01-adonis-notifications-design.md`, `docs/superpowers/roteiro.md` (linha 6), o mapa de lacunas (`docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`, itens P5, P6, N7, a metade de e-mail de P4, a chave `digest` de P1, o seletor de P2, C1, X1) e o levantamento desta etapa, `docs/superpowers/notes/2026-12-03-etapa-6-levantamento.md`. O levantamento traz, por recurso, os arquivos e linhas da referência, o que já temos e os testes da referência que servem de especificação; cada task aponta a seção dele que deve ser lida. As decisões D1 a D18 do levantamento (§13) viraram as decisões abaixo; onde este plano se afasta da recomendação, a decisão diz por quê. O quadro "Still unverified" no topo do levantamento lista o que foi só lido: a task dona de cada item confere antes de depender dele.

**Referência (somente leitura), `REF/`:** a mesma das etapas anteriores (caminho no cabeçalho do levantamento).

## Decisões de desenho (as marcadas com ⚠ mudam o que o usuário do pacote recebe ou dependem do autor; esperam o "ok" dele antes da task dona)

1. ⚠ **Escopo entre tenants:** a frequência vale por dono e tenant, como toda preferência (decisão 2 da Etapa 4); horário, fuso e pausa valem para a pessoa (tenant `''`); um resumo por dono e tenant, com os links desse tenant. Mantém uma regra só para preferências. Custo: quem está em três tenants com resumo diário recebe três e-mails por dia (README).
2. ⚠ **Só `withInboxRules()` retém:** a classe sem o mixin manda o e-mail na hora, mesmo com frequência diária, pausa ou fora do horário. O canal `inbox` não tem como parar o canal `mail` (levantamento §1.1 e §1.2). Custo: o mesmo limite das preferências da Etapa 4, documentado.
3. ⚠ **Reter exige `digests` configurado, e `digests` exige `preferences`** (erro no boot sem elas). A frequência é uma escolha da tabela de preferências, e o canal retido é um canal de preferência listado em `digests.channels`. Sem `digests`, pausa e horário só silenciam o inbox, e o e-mail sai como hoje (a decisão 8 da Etapa 4 continua valendo para esses apps). Custo: um app que quer "e-mail espera a pausa" precisa configurar `digests` e agendar o remetente.
4. ⚠ **Ligação item retido ↔ linha do inbox por id de envio.** O mixin cria um v7 por envio, e `store()` o usa como id da linha nova ou como o novo id de uma troca (`key`, agrupamento, volta da soneca); o item retido guarda esse id, a `key` e o grupo. No envio: id atual → a linha; id anterior (`collapsed.ids`) → a linha, mostrada uma vez com os dados atuais; não achado → removido, deixado de fora, **a menos que** exista linha viva com a mesma `key` ou grupo (mais de 20 trocas empurraram o id), caso em que entra com essa linha. Afasta-se do levantamento ("não achado = enviar"), porque um item retirado ou apagado também não é achado, e enviar nesse caso perderia a regra de retirada sempre, não só no caso raro. Custo: quatro pontos de `store()` mudam (`inbox_manager.ts:751,1125,1522,1561`); um envio sem `key` nem grupo, acordado da soneca e fora das 200 linhas mais novas do dono, é deixado de fora; um item substituído por `key` aparece com o conteúdo novo em vez de sumir (a referência o tira).
5. ⚠ **De onde vem o fuso:** gancho `timezoneOf(owner)` do app → o fuso do navegador gravado a cada mudança de frequência ou de horário → `digests.timezone` (padrão `'UTC'`); `inbox.digests.reschedule(target, { timezoneChanged: true })` para o app cujo gancho muda de resposta. Validado com `Intl.DateTimeFormat`, recusando deslocamentos fixos (`+03:00`) e aceitando `UTC`. Custo: usuário que nunca mexeu em frequência nem horário, num app sem gancho, recebe o resumo às 08:00 UTC; o kit depende do fuso do navegador.
6. ⚠ **O pacote monta e envia o resumo** pelo Facteur, com a classe `InboxDigestNotification` (e-mail padrão em HTML e texto, escrito em TypeScript, sem Edge) e o gancho obrigatório `digests.notifiableOf(owner)` (`null` = esquece os itens); `digests.notification` troca pela subclasse do app. Alternativa: só entregar a lista e deixar o app enviar. Custo: mais um gancho; o e-mail padrão é simples; app com e-mail de marca escreve uma subclasse (o kit escreve).
7. ⚠ **Agendamento:** o pacote expõe `inbox.digests.sendDue()` e `node ace inbox:digests:send`; o app chama a cada minuto (cron ou workflow durável), e o kit usa um workflow durável agendado. Sem workflow por usuário nem `setInterval` dentro do pacote (levantamento §6). Custo: app sem agendador não envia nada até configurar um (README diz em destaque).
8. ⚠ **`unlessReadWithin(minutes, channels)`** usa a mesma tabela e o mesmo remetente: push espera como item `push` com o `PushJob` e sai por `inbox.push.deliver(job)`; e-mail na hora espera como item `redeliver` e, vencido e ainda não lido, a **própria classe** é reenviada só por aquele canal (`.via`), carregada de `digests.redeliver[name]`, dentro de um contexto (`AsyncLocalStorage`) que faz o mixin não aplicar regras de novo; com frequência de resumo, o item vai para o resumo marcado `unless_read`. Fiel: o e-mail é o do app, montado ao fim da espera. Custo: parâmetros precisam sobreviver a JSON; classe não registrada ou parâmetros que não sobrevivem → o e-mail sai na hora e o logger diz a correção; sem `digests` configurado, idem.
9. ⚠ **Classe sem mensagem de inbox** (só e-mail) nunca é retida: sai na hora, mesmo pausada ou fora do horário, como na referência. Custo: README.
10. ⚠ **Luxon como dependência par opcional,** importada só quando `digests` ou `notificationHours` está configurado; sem ela, o boot falha dizendo o que instalar. Todo app com Lucid já tem Luxon; escrever a conta de fuso sobre `Intl` são ~60 linhas de bordas de horário de verão que passariam a ser nossas, e `Temporal` não existe sem flag no Node 24. Custo: uma dependência par a declarar e uma linha no README.
11. ⚠ **O horário silencia tudo, menos travadas e `critical`,** como a nossa pausa (decisão 9 da Etapa 4); a referência silencia só categorias configuradas. Uma regra para pausa e horário. Custo: aviso sem categoria chega silencioso à noite, e o e-mail dele espera.
12. ⚠ **Entrega pelo menos uma vez:** reivindica com token e prazo, envia, apaga; uma queda entre o envio e a exclusão reenvia depois do prazo (padrão 10 min). É o comportamento da referência. Custo: resumo duplicado, raro.
13. ⚠ **Frequência por categoria,** não por categoria × canal (um seletor por linha, como a referência). Custo: app com dois canais de resumo (e-mail e SMS) não os separa.
14. ⚠ **Escopo no kit:** `team` com `digest: true`, horário de notificação ligado, o workflow agendado, o e-mail de resumo com a marca do kit em pt e en, coluna de frequência e editor de horário em `/settings`. Custo: a página de ajustes cresce uma coluna e um editor, com stories dos dois.
15. ⚠ **A prova no kit depende da decisão 18 da Etapa 4** (o convite também por e-mail), ainda em aberto com o autor: o convite é o único aviso do kit com e-mail que pode ser retido (o de redefinição de senha é travado, e o e-mail de boas-vindas leva um link secreto e não passa pelo mixin). Se o autor disser não, o convite volta a ser só inbox, a Task 12 entrega o resto (config, coluna de frequência, editor de horário, chegada silenciosa fora do horário, o workflow agendado rodando sem nada a enviar) e o critério "um digest é enviado por um workflow no kit" fica **não cumprido** até o autor escolher qual aviso ganha e-mail; a Task 12 para nesse ponto e pergunta, sem inventar um aviso. Custo: sem resposta, a Task 12 não começa.
16. **O remetente confere de novo:** categoria desligada naquele canal (inclusive o interruptor do canal), item removido (decisão 4), item `unless_read` já lido, conversa silenciada depois de reter (uma consulta por dono, levantamento D12). Item lido sem `unless_read`, adiado, arquivado ou do throttle continua no resumo, como na referência.
17. **Padrões:** `channels: ['mail']`, `frequencies: ['hourly', 'daily', 'weekly']`, `time: '08:00'`, `weekday: 'monday'`, `timezone: 'UTC'`, `lease` 600 s, `batch` 100 donos por chamada. Validados no boot (`HH:MM`, nome de dia da semana, subconjunto não vazio).
18. **Horário:** `notificationHours: false | { days? }`, padrão `07:00-22:00` todo dia, desligado para cada usuário até ele ligar; até 4 faixas por dia, `HH:MM-HH:MM` em 24 h, faixa que termina antes do início cruza a meia-noite, `00:00-00:00` é o dia inteiro, pelo menos uma faixa na semana quando ligado. Fica em `settings.notification_hours = { enabled, days }` na linha `('*','*')` do tenant `''`, gravado pela leitura com trava que a pausa já usa.
19. **Tabela e tempo:** `digestTable` no topo da config (padrão `inbox_digest_items`), como `pushTable` da Etapa 5 (o levantamento sugeria `digests.table`; fica o padrão da casa). Colunas de tempo em `DATETIME` (não `TIMESTAMP`), sempre comparadas com tempo calculado em JS por `sqlDateTime()`, nunca `NOW()`. `sqlDateTime` grava o horário local do processo no SQLite e no MySQL, então o README pede o mesmo `TZ` em todo processo que envia ou retém.
20. **Conteúdo do resumo** é montado no envio a partir do `toData()` guardado, traduzido no idioma do dono e com a hora no fuso dele. `localeOf` sobe para o topo da config, com `push.localeOf` mantido como apelido (Task 0).
21. **Higiene:** `notifiableOf` que responde `null` apaga os itens do dono; `inbox.digests.forgetOwner(target)` para exclusão de conta; `inbox:prune` apaga itens com `send_at` mais velho que `pruneAfterDays` (um remetente que nunca rodou).
22. **Evento** `inbox:digest_sent { target, count, channels }` depois de cada envio com sucesso, como `inbox:paused`.
23. **Sem linha "fora do horário" no sino** (a referência só mostra a de pausa): a chegada só é silenciosa. Custo: o usuário não vê na central por que não houve som.
24. **E-mail padrão sem dependência nova em tempo de execução:** `asMailMessage()` importa sob demanda o `MailMessage` de `@facteurjs/adonisjs/channels`, que o app que manda e-mail já tem; `@adonisjs/mail` entra só como dependência de desenvolvimento, para testar esse caminho.
25. **Push não é retido para resumo nem para horário:** chegada silenciosa descarta o push (decisão 16 da Etapa 5). Só `unlessReadWithin([..., 'push'])` atrasa um push.
26. **Critério de pronto:** no kit, o teste do workflow com `createTestEngine()` e `mail.fake()` envia um resumo, e no harness de navegador o workflow agendado, rodando no processo web do harness, envia o resumo que chega ao coletor de e-mail. O harness usa a frequência "A cada hora" e espera a hora cheia; se isso não couber na rodada, o único atalho permitido é mover o `send_at` dos itens retidos no banco do harness, e a evidência diz isso com todas as letras.

## Global Constraints

- **Branches:** `feat/kit-adoption` (pacote) e `feat/adonis-inertia-notifications` (kit). Nada de merge, push ou publicação sem o autor pedir.
- **TDD estrito:** o teste que falha vem antes do código, em todo passo; nenhum passo "implementar" sem teste vermelho antes.
- **Verificações do pacote em toda task:** `pnpm test` (SQLite), `PG_PORT=5440 pnpm test:pg`, `pnpm typecheck`, `pnpm build`. As tasks 1, 3, 4, 5, 6, 7 e 8 mexem em SQL ou migração e rodam também `MYSQL_PORT=3317 pnpm test:mysql` num MySQL 8 temporário (docker, `tmpfs`), removido ao fim da task.
- **SQL portável:** nenhum índice passa de 3072 bytes; sem índice parcial; sem função JSON de banco (`settings` e `data` lidos e escritos em JS); sem `SKIP LOCKED`; `forUpdate()` só fora do SQLite; leitura-e-escrita com trava refaz a tentativa em deadlock (`RELOOKUP_ATTEMPTS`); toda escrita no envio acontece na transação do envio quando há uma (no SQLite, escrever fora dela trava para sempre).
- **Kit:** testes só contra `app_test` em 127.0.0.1:5440 e Redis 6390; nunca abrir `.env*`; nunca tocar no `pnpm dev` da porta 3333 nem nas portas dele; o harness de navegador roda num `git worktree` separado do kit, com portas próprias (inclusive a do HMR), sem deixar `apps/web/build`, rotas ou contêineres para trás. O kit mantém só a migração de criação (editada, nunca uma migração de alteração); o autor roda `migration:fresh` no banco de dev. Regras do `AGENTS.md` do kit valem inteiras.
- **Logs só com identificadores:** dono (`type`, `id`, `tenantId`), id do item, canal, nome e código do erro. Nunca e-mail, assunto, corpo, parâmetros ou resposta do SMTP.
- **Textos:** chaves novas do cliente em `src/client/ui/translations.ts` com `{nome}`; chaves do servidor `inbox.digest_*` com texto em inglês de reserva (como `PUSH_GENERIC_TITLE`, `src/push/payload.ts:19`); o kit acrescenta pt e en de todas.
- **Nomes nossos:** arquivos em snake_case, tabela `inbox_digest_items`, eventos `inbox:*`, atributos `data-inbox-*`. Adaptação da referência com crédito no topo do arquivo e no `NOTICE.md`. Contrato só em `src/wire.ts`.
- **Desligado = custo zero.** Sem `digests`: nenhuma leitura de frequência, nenhum id de envio gravado fora do que `store()` já faz, nenhuma chave nova na resposta de preferências. Sem `notificationHours`: `store()` não lê horário, e a resposta não tem `notificationHours`. Recurso desligado = chave ausente, não `null`.
- **Falhar aberto, nunca perder e-mail:** erro ao ler frequência, horário ou fuso, ou ao gravar o item retido, faz o canal sair na hora e registra no logger. Erro no remetente devolve a reivindicação e tenta no próximo minuto.
- **Relógio:** nenhuma regra nova lê `Date.now()` direto; tudo passa pelo relógio do manager (`#now`, já usado pelo throttle, com `testing.setClock`), e `sendDue({ now })` aceita o instante.
- **`./testing` não importa `@adonisjs/*`** (guarda em `tests/build.spec.ts`).

## Review Focus

1. **Ligação item retido ↔ linha (risco 1 do levantamento):** item de linha substituída por `key`, agrupada, acordada da soneca, retirada, apagada e importada; mais de 20 trocas numa linha; o inbox desligado para a categoria (`in_inbox = false`). Uma ligação errada perde e-mail ou mostra a mensagem errada (Tasks 4 e 6).
2. **Concorrência do remetente nos três bancos (risco 2):** duas chamadas de `sendDue()` ao mesmo tempo mandam um resumo; o prazo vencido devolve o item; reprogramação durante um envio não toca linhas reivindicadas; deadlock no MySQL refaz a tentativa (Tasks 6 e 7).
3. **Tempo com relógio falso (risco 3):** fuso, horário de verão (lacuna e repetição), `Asia/Kolkata` (+05:30), `Asia/Kathmandu` (+05:45), `Australia/Lord_Howe` (verão de 30 min), São Paulo (sem verão desde 2019), virada de semana e de ano, o mesmo instante salvo e lido nos três bancos (Tasks 2, 5, 6 e 7).
4. **O que nunca é retido:** travada, `critical`, classe sem o mixin, classe sem mensagem de inbox, `once()` repetido, conversa silenciada, envio desfeito por rollback, push (Task 5).
5. **Pausa, horário e resumo juntos:** e-mail "na hora" durante a pausa sai no fim dela, empurrado para o horário seguinte; resumo vencido durante a pausa espera; retomar libera; desligar o horário libera no próximo minuto (Tasks 5 e 7).
6. **Tudo desligado:** sem `digests` e sem `notificationHours`, a resposta de preferências e o prop compartilhado são idênticos aos da Etapa 5 e o envio não faz leitura extra (Tasks 1, 3 e 5).
7. **Cliente diante de servidor antigo:** resposta sem `frequencies`, sem `notificationHours` ou com `frequency: null` mostra a tabela da Etapa 5 (Task 9).

## Aprendizados da Etapa 5 (valem como requisitos aqui)

- **Gancho do app falha aberto e registra:** `notifiableOf`, `timezoneOf` e `localeOf` que lançam usam o padrão (ou devolvem a reivindicação) e o log diz qual gancho.
- **Recurso desligado esconde o controle,** não mostra um interruptor que não faz nada: sem canal de resumo ligado para a categoria, o seletor de frequência fica desabilitado com o motivo; sem `digests`, a coluna nem existe.
- **Leitura logo depois de um commit vai na conexão de escrita** (`db.connection(nome, { mode: 'write' })`): numa réplica atrasada a linha ainda não existe (achado N-1 da revisão final da Etapa 5). Vale para o remetente que relê linhas e itens.
- **Bloco de código do README com espelho** em `tests/types/readme/*.ts` muda junto com o espelho (`tests/readme_mirrors.spec.ts`).
- **`settled()` só espera o que já foi despachado:** o item `push` retido é gravado depois do commit, pelo mesmo gancho do push.
- **`forgetOwner` para exclusão de conta** existe em cada tabela nossa por dono.
- **Auxiliar de teste casa pela chave não traduzida e pelos valores,** além do texto (decisão I-1 da Task 7 da Etapa 5).
- **Pergunta sem resposta não é aprovação;** **um escritor por vez na árvore;** **rodadas de correção pequenas** com status curto ao autor.

## Pendências herdadas (detalhe em §15 do levantamento)

- **Task 0:** `localeOf` no topo da config com `push.localeOf` como apelido; a nota do README sobre pausa e e-mail.
- **Task 12:** "dez convites são dez e-mails até os digests" (plano da Etapa 5, "Fora desta etapa"): o kit mostra um e-mail diário para uma rajada de convites. A decisão 18 da Etapa 4 (decisão 15 acima).
- **Task 8:** a costura "enviar em" do push, proposta no levantamento da Etapa 5 e não construída: o atraso do push passa pela tabela de itens retidos.
- **Fica como está:** item crítico que volta da soneca durante a pausa chega silencioso; o horário segue a mesma regra.
- **Só registradas:** a metade manual da Etapa 5 (serviço de push real) com o autor; `apps/web/.env.example` sem as três variáveis VAPID (nota para o autor); Firefox, WebKit/Safari, leitor de tela e toque reais sem verificação.

---

### Task 0: Correções herdadas no pacote

**Ler:** levantamento §15; `src/types.ts:310-370`, `src/define_config.ts:505-520`, `src/push/push_manager.ts:715-735`; `README.md:1080-1095` e `README.md:6195-6210`.

**Files:**
- Modify: `src/types.ts`, `src/define_config.ts`, `src/push/push_manager.ts`, `src/inbox/inbox_manager.ts` (um `localeOf(owner)` do manager, usado pelo push agora e pelo resumo depois), `README.md`, `CHANGELOG.md`
- Test: `tests/define_config.spec.ts`, `tests/push/payload.spec.ts` (ou o spec que hoje cobre `push.localeOf`), `tests/readme_mirrors.spec.ts`

**Interfaces — Produces:**
- `InboxConfig.localeOf?: (owner: { type: string; id: string }) => string | null | undefined | Promise<string | null | undefined>`; `ResolvedInboxConfig.localeOf: ((owner) => …) | null`.
- `push.localeOf` continua aceito: sem `localeOf` no topo, vale o de `push`; com os dois, erro no boot (`E_INBOX_INVALID_CONFIG`, "use only the top-level `localeOf`"). `ResolvedInboxPush.localeOf` sai do tipo resolvido.
- `manager.localeOf(owner: { type: string; id: string }): Promise<string | undefined>` (gancho que lança: log com o dono, idioma padrão).

- [ ] Testes de config: só no topo; só em `push` (apelido); os dois (erro); não função (erro com a chave certa).
- [ ] Teste do push: o texto sai no idioma do gancho do topo e no do apelido; gancho que lança usa o padrão e registra só o dono.
- [ ] Implementar. A nota do README ("a later release holds them for a digest", nas duas passagens) passa a dizer o que vale hoje, sem prometer versão: e-mail sai durante a pausa; a Task 5 reescreve com o comportamento novo. Espelho do README verde. Verificações. Commit.

### Task 1: Contrato, configuração e migração

**Ler:** levantamento §2A (config e modelo de dados), §2C, §3C, §8.1, §8.2, §10C (wire); decisões 1, 3, 5, 10, 13, 17, 18 e 19.

**Files:**
- Create: `stubs/make/migration/inbox_digest_items.stub`, `src/digests/models/inbox_digest_item.ts`, `tests/migrations/5_inbox_digest_items.ts`
- Modify: `src/wire.ts`, `src/types.ts`, `src/define_config.ts`, `src/errors.ts`, `stubs/config/inbox.stub`, `stubs/make/migration/inbox_notifications.stub`, `configure.ts`, `providers/notifications_provider.ts` (Luxon no boot), `package.json` (`luxon` par opcional), `index.ts`
- Test: `tests/define_config.spec.ts`, `tests/provider.spec.ts`, `tests/configure.spec.ts`, `tests/inbox/schema.spec.ts`, `tests/stubs.spec.ts`, `tests/wire.spec.ts`, `tests/types/*`

**Interfaces — Produces:**
- `src/wire.ts`:
  - `InboxDigestFrequency = 'instant' | 'hourly' | 'daily' | 'weekly'`; `InboxWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'`;
  - `InboxNotificationHours = { enabled: boolean; days: Record<InboxWeekday, string[]> }` (faixas `'HH:MM-HH:MM'`);
  - `PreferencesResponse.channels[].digest: boolean` (era `false`); `categories[].frequency: InboxDigestFrequency | null` (era `null`; `null` = categoria sem resumo); `frequencies?: InboxDigestFrequency[]` (`'instant'` primeiro; ausente sem `digests`); `notificationHours?: InboxNotificationHours` (ausente sem `notificationHours`); `timezone?: string | null` (ausente sem os dois; o fuso gravado da pessoa);
  - `PreferencesUpdate.frequencies?: Record<string, InboxDigestFrequency>`, `timezone?: string`, `notificationHours?: { enabled?: boolean; days?: Partial<Record<InboxWeekday, string[]>> }`.
- Config de entrada (`src/types.ts`): `categories[key].digest?: boolean`; `digestTable?: string`; `timezoneOf?: (owner: { type: string; id: string }) => string | null | undefined | Promise<…>`; `notificationHours?: false | { days?: Partial<Record<InboxWeekday, string[]>> }`;
  `digests?: { channels?: string[]; frequencies?: Array<Exclude<InboxDigestFrequency, 'instant'>>; time?: string; weekday?: InboxWeekday; timezone?: string; url: string; inboxUrl?: string | null; preferencesUrl?: string | null; notification?: () => Promise<{ default: InboxDigestNotificationClass }>; notifiableOf: (owner: { type: string; id: string; tenantId: string | null }) => unknown | null | Promise<unknown | null>; redeliver?: Record<string, () => Promise<{ default: unknown }>>; lease?: number; batch?: number }`.
- Config resolvida: `digests: ResolvedInboxDigests | null`, `notificationHours: { days: Record<InboxWeekday, string[]> } | null`, `digestTable: string`, `timezoneOf: … | null`; `ResolvedPreferenceCategory.digest: boolean` (sempre `false` em categoria travada).
- Erros no boot (`E_INBOX_INVALID_CONFIG`, a mensagem diz a chave): `digests` sem `preferences`; canal de `digests.channels` que não é canal de preferência, ou é `inbox`/`push`; `digest: true` em categoria travada ou sem canal de resumo; `time` fora de `HH:MM`; dia inválido; `frequencies` vazio ou com valor desconhecido; fuso inválido ou deslocamento fixo; `url` que não é `http(s)` absoluta; `notifiableOf` ausente; `lease` < 60; faixa de horário inválida, mais de 4 num dia, nenhuma na semana. No provider: `luxon` não importável com `digests` ou `notificationHours` ligado ("install luxon").
- Tabela `inbox_digest_items`: `id` incremento de 64 bits (`bigIncrements`, revisão final); `notifiable_type` 100, `notifiable_id` 100, `tenant_id` 100 `NOT NULL DEFAULT ''`; `send_id` char(36); `kind` 16 (`digest` | `redeliver` | `push`); `channel` 100; `category` 100 nulo; `item_key` 255 nulo e `item_group` 255 nulo (decisão 4; mesmo tamanho das colunas do inbox, conferir no stub); `data` JSON; `unless_read` e `in_inbox` boolean; `digest_at` DATETIME nulo; `send_at` DATETIME; `claimed_by` char(36) nulo; `claimed_until` DATETIME nulo; `row_stored` boolean, `mention` boolean, `attempts` inteiro e `wait_until` DATETIME nulo (acrescentadas nas Tasks 4 a 8: marca de linha gravada, menção, tentativas e espera do recuo); `created_at`/`updated_at` em DATETIME. Único `(notifiable_type, notifiable_id, tenant_id, send_id, channel)`; índices `(send_at)` e `(claimed_by)` (sem índice próprio do dono: o único já o atende; revisão da Task 1, M-2 e M-3).
- O stub de criação passa a criar também `inbox_digest_items`; o stub novo cria só ela, para apps já instalados; `configure` publica o que falta (mesma regra de `inbox_preferences.stub`).
- `package.json`: `luxon` em `peerDependencies` (`^3.0.0`) e `peerDependenciesMeta.luxon.optional`; `@adonisjs/mail` em `devDependencies`.

- [ ] Testes de `defineConfig`: padrões da decisão 17; cada erro de boot acima; `digests: null` e `notificationHours: null` quando ausentes; `digest` ignorado sem `digests`; config da Etapa 5 continua válida sem mudança.
- [ ] Teste do provider: com `digests` e sem Luxon (import simulado que falha), o boot falha com a mensagem; sem `digests` nem horário, Luxon nunca é importado.
- [ ] Testes de migração nos três bancos: a chave única recusa duplicata com `tenant_id ''`; tamanho do índice no MySQL (≤ 3072 bytes); `DATETIME` volta igual (ida e volta de `send_at` a 2027-03-28 01:30, a 2040-01-01 e no segundo exato); `configure` publica o stub novo num app que já tem os outros.
- [ ] Testes de tipo: config de entrada sem cast; `PreferencesResponse` com e sem as chaves novas.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 2: Conta de tempo (fuso, resumo, horário)

**Ler:** levantamento §3A, §7 inteiro e o quadro "Still unverified" (as saídas do Luxon já rodadas); decisões 5, 10 e 18. Especificação: `REF/tests/DigestTest.php:587,608`, `REF/tests/NotificationHoursTest.php:101-203`, `REF/src/NotificationHours.php:164-233`, `REF/src/DoNotDisturbSchedule.php:32-75`. **Conferir antes de depender:** as quatro saídas do Luxon do quadro, como primeiros testes.

**Files:**
- Create: `src/digests/zone_math.ts`, `src/digests/hours.ts`
- Test: `tests/digests/zone_math.spec.ts`, `tests/digests/hours.spec.ts`

**Interfaces — Produces:**
- `src/digests/hours.ts` (sem Luxon): `parseRange(range: string): { start: number; end: number } | null` (minutos do dia); `normalizeDays(days: Partial<Record<InboxWeekday, string[]>>, base: Record<InboxWeekday, string[]>): Record<InboxWeekday, string[]>`; `validateDays(days): string | null` (a mensagem do problema); `DEFAULT_HOURS` (`07:00-22:00` todo dia); `isValidZone(zone: string): boolean` (`Intl`; aceita `UTC` em qualquer caixa e nomes com `/`; recusa deslocamento fixo).
- `src/digests/zone_math.ts`: `createZoneMath(luxon: typeof import('luxon')): ZoneMath` com
  - `nextDigestAt(frequency: 'hourly' | 'daily' | 'weekly', schedule: { time: string; weekday: InboxWeekday }, zone: string, now: Date): Date` (estritamente depois de `now`);
  - `withinHours(days: Record<InboxWeekday, string[]>, zone: string, at: Date): boolean` (hoje + cauda das faixas de ontem que cruzam a meia-noite, no relógio de parede);
  - `nextHoursStart(days, zone, at): Date | null` (procura 8 dias);
  - `quietEndsAt(state: { pausedUntil: Date | null; hours: Record<InboxWeekday, string[]> | null }, zone: string, at: Date): Date` (= `at` quando nada silencia; senão o fim da pausa empurrado para o próximo horário).
- O manager guarda um `ZoneMath` criado no boot (só com o recurso ligado).

- [ ] Testes das quatro saídas do Luxon do quadro (lacuna em Amsterdã e Nova York, repetição em Nova York resolve na segunda, hora cheia em Kolkata cai em `:30` UTC).
- [ ] Testes de tabela de `nextDigestAt`: hora cheia em Kolkata, Kathmandu (`:15` UTC) e Lord Howe; diário antes e depois da hora; diário dentro da lacuna (`02:30` → `03:30`); diário na repetição (`01:30` uma vez só, mesmo chamado de novo logo depois da primeira); semanal no dia, antes e depois da hora; virada de ano; São Paulo sem verão.
- [ ] Testes de `withinHours` e `nextHoursStart`: faixa que cruza a meia-noite (inclusive domingo → segunda), `00:00-00:00`, dia vazio, várias faixas, bordas exatas (início entra, fim não), horário de verão em Amsterdã e Nova York (os casos de `NotificationHoursTest.php:182-203`).
- [ ] Testes de `quietEndsAt`: sem pausa e dentro do horário; pausa que termina fora do horário; horário só; pausa vencida; pausa de 366 dias.
- [ ] Testes de `parseRange`, `validateDays`, `normalizeDays`, `isValidZone` (`UTC`, `utc`, `Etc/GMT+3`, `America/Sao_Paulo`, `Asia/Calcutta` aceitos; `+03:00`, `Foo/Bar`, vazio recusados).
- [ ] Implementar. Verificações. Commit.

### Task 3: Frequência, horário e fuso nas preferências (servidor)

**Ler:** levantamento §2A "Frequency", §3A (gravação com trava), §10A e §10C; decisões 1, 5, 13 e 18; `src/inbox/inbox_manager.ts:2301-2440` (`preferencesFor`, `setPreferences`, `channelVerdicts`) e `:2513-2640` (`pause`, `#rewriteSettings`). Especificação: `REF/src/Concerns/UpdatesPreferences.php:100-112,157-167,264-290,330-400`, `REF/tests/NotificationHoursTest.php:415,447`.

**Files:**
- Modify: `src/inbox/preferences.ts`, `src/inbox/inbox_manager.ts`, `src/http/validators.ts`, `src/http/inbox_controller.ts`, `src/types.ts`
- Test: `tests/inbox/preferences.spec.ts`, `tests/http/preferences.spec.ts`, `tests/http/validators.spec.ts`

**Interfaces — Consumes:** config e tipos da Task 1; `hours.ts` da Task 2.

**Interfaces — Produces:**
- Frequência em `settings.frequency` da linha `(categoria, '*')` do dono e tenant; ausente, de frequência não oferecida, ou categoria sem `digest` = `'instant'`.
- `preferencesFor(target, translator)`: `channels[].digest` = canal listado em `digests.channels`; `categories[].frequency` = a frequência lida (ou `null` sem `digest`/travada); `frequencies`, `notificationHours` (o da pessoa, ou `{ enabled: false, days: config }`) e `timezone` só com o recurso ligado. Ainda uma consulta (passa a selecionar `settings` e a linha `('*','*')` do tenant `''` na mesma leitura).
- `setPreferences(target, update, translator)`: grava `frequencies` (frequência não oferecida é ignorada pelo manager); `timezone` e `notificationHours` gravados na linha da pessoa com `#rewriteSettings` (merge por dia: uma gravação de segunda não apaga a de terça feita ao mesmo tempo); devolve `{ changed: { frequencies: string[]; hours: boolean; timezone: boolean } }` internamente, para a Task 7 reprogramar.
- `manager.timezoneOf(owner: NotifiableRef): Promise<string>` (gancho → gravado → `digests.timezone` → `'UTC'`; gancho que lança ou responde fuso inválido: registra e cai para o próximo).
- `manager.quietState(owner: NotifiableRef, client?): Promise<{ pausedUntil: Date | null; hours: Record<InboxWeekday, string[]> | null; timezone: string }>` (uma leitura da linha da pessoa).
- HTTP (`POST {prefixo}/preferences`): 422 para frequência não oferecida, fuso inválido ou deslocamento fixo, faixa inválida, mais de 4 por dia, semana sem faixa com o horário ligado; recurso desligado = a chave é recusada com 422 (a rota em si continua como na Etapa 4).
- Evento `inbox:preferences_changed` também quando só frequência, horário ou fuso mudam.

- [ ] Testes do manager: gravar e reler frequência; frequência não oferecida ignorada; categoria travada sem frequência; sem `digests` nenhuma chave nova e nenhuma consulta a mais (contar consultas); horário desligado por padrão; ligar com os dias da config; gravar um dia mantém os outros; fuso gravado junto; tenant A × B para frequência, horário igual nos dois; outro dono intocado.
- [ ] Teste de concorrência nos três bancos: duas gravações simultâneas de dias diferentes terminam com os dois dias; gravação de horário e pausa ao mesmo tempo mantêm as duas.
- [ ] Testes de `timezoneOf`: ordem das fontes; gancho que lança; gancho com fuso inválido.
- [ ] Testes HTTP: cada 422; resposta com as chaves novas; resposta igual à da Etapa 5 com os recursos desligados.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 4: Id de envio e ligação com a linha do inbox (risco 1)

**Ler:** levantamento §1.3, §9 (linhas `key()`, agrupamento, retirada, inbox desligado); decisão 4; `src/inbox/inbox_manager.ts:740-760,1105-1135,1515-1570,2685-2715`; `src/inbox/internal.ts`.

**Files:**
- Modify: `src/inbox/internal.ts` (`MARK_SEND_ID`), `src/inbox/inbox_message.ts`, `src/inbox/inbox_manager.ts`
- Test: `tests/inbox/send_id.spec.ts` (novo), `tests/inbox/collapse.spec.ts`, `tests/inbox/key_once.spec.ts`, `tests/inbox/snooze.spec.ts`

**Interfaces — Produces:**
- `message[MARK_SEND_ID](id: string)` e o getter interno `getSendId(): string | null`; mensagem de outra cópia do pacote sem a marca segue sem id de envio (sem ligação, e o item retido dela fica com `in_inbox = false`).
- `store()` usa o id de envio, quando há, nos quatro pontos que hoje criam `v7()` (linha nova, troca por `key`/agrupamento, volta da soneca e o caminho de `#insertIgnore`); sem ele, `v7()` como hoje. O id anterior vai para `collapsed.ids` como já vai.
- `manager.linkHeld(target: NotifiableRef, links: Array<{ sendId: string; key: string | null; group: string | null }>, client?: QueryClientContract): Promise<Map<string, HeldLink>>`, com `HeldLink = { state: 'row'; row: InboxNotification; current: boolean } | { state: 'gone' }`. Consultas: uma por `id IN (…)`; a varredura de `collapsed.ids` (as `PREVIOUS_ID_SCAN` mais novas) só se sobrar; uma por `key`/grupo vivos só se ainda sobrar.

- [ ] Testes de `store()`: linha nova com o id de envio; troca por `key`, agrupamento e volta da soneca com o id de envio novo e o anterior em `collapsed.ids`; sem id de envio, comportamento de hoje (os specs existentes passam sem mudança de expectativa); id de envio repetido (nova tentativa do Facteur) não cria duas linhas.
- [ ] Testes de `linkHeld` nos três bancos: id atual (`current: true`); id anterior por agrupamento e por `key` (`current: false`, os dados atuais); linha apagada → `gone`; retirada por `key` → `gone`; 25 trocas numa linha com `key` → `row` pela `key`; 25 trocas num grupo → `row` pelo grupo; envio sem `key` nem grupo que sumiu → `gone`; outro dono e outro tenant nunca são achados; número de consultas no caso feliz = 1.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 5: Reter no envio e chegada silenciosa fora do horário

**Ler:** levantamento §1.1, §1.2, §1.4, §2A "When an item is held", §5, §8.3 (idempotência e transação), §9 inteiro; decisões 2, 3, 9, 11, 16, 18 e 25; `src/inbox/with_inbox_rules.ts:186-360`; `src/inbox/inbox_manager.ts:715-735,2095-2120`. Especificação: `REF/src/Listeners/HoldForDigest.php`, `REF/src/Digest.php:78-104`, `REF/tests/DigestTest.php:1-140,260,638`, `REF/tests/NotificationHoursTest.php:279-337`, `REF/tests/PauseTest.php:67-218`.

**Files:**
- Create: `src/digests/hold.ts`
- Modify: `src/inbox/with_inbox_rules.ts`, `src/inbox/inbox_manager.ts` (`#quietedByPause` → `#quietedByDnd`, `holdPlan`, `hold`), `README.md` (a nota da pausa, as duas passagens)
- Test: `tests/digests/hold.spec.ts`, `tests/inbox/hours_quiet.spec.ts`, `tests/inbox/pause.spec.ts`, `tests/inbox/with_inbox_rules.spec.ts`, `tests/inbox/preferences_delivery.spec.ts`

**Interfaces — Consumes:** Tasks 2, 3 e 4.

**Interfaces — Produces:**
- `manager.holdPlan(owner: NotifiableRef, category: string | null, message: InboxMessage | null, trx: TransactionClientContract | null): Promise<{ verdicts: Record<string, boolean>; hold: Record<string, HoldDecision> }>`, com `HoldDecision = { kind: 'digest'; digestAt: Date | null; sendAt: Date }` por canal do Facteur retido. Uma consulta: as linhas do dono no tenant e a linha `('*','*')` da pessoa juntas. Substitui a chamada a `channelVerdicts` no mixin quando `digests` está ligado.
- Regra: canal ligado, coberto por um canal de `digests.channels`, categoria não travada, mensagem não `critical`, com mensagem de inbox (decisão 9), e (frequência ≠ `instant` **ou** a pessoa em pausa ou fora do horário agora). `digestAt` = `nextDigestAt` (ou `null` em `instant`); `sendAt` = `quietEndsAt(…, digestAt ?? now)`.
- No mixin: só quando algum canal é retido, o mixin cria o id de envio (v7) e o marca na mensagem antes de o canal `inbox` gravar; o builder de cada canal retido vira `async () => { await manager.hold(owner, item, message.getTransaction()); return null }`. Gravar falhou → o builder original roda (o e-mail sai) e o log diz o dono e o canal.
- `manager.hold(target: NotifiableRef, item: HeldItemInput, trx: TransactionClientContract | null): Promise<void>`, com `HeldItemInput = { sendId: string; kind: 'digest' | 'redeliver' | 'push'; channel: string; category: string | null; data: unknown; key: string | null; group: string | null; unlessRead: boolean; inInbox: boolean; digestAt: Date | null; sendAt: Date }`; inserção que ignora conflito na chave única, num savepoint de `trx`.
- `store()`: a chegada fica silenciosa também fora do horário (`#quietedByDnd`, uma leitura da linha da pessoa para pausa e horário); mesmas isenções da pausa.

- [ ] Testes de reter, com um `TestChannel('mail')` ao lado do inbox: categoria diária grava a linha do inbox e retém o e-mail (o canal não recebe nada); `instant` dentro do horário envia; `instant` em pausa retém com `sendAt` no fim da pausa; `instant` fora do horário retém até o próximo início; resumo cujo horário cai fora do horário é empurrado.
- [ ] Testes do que nunca retém (Review Focus 4): travada, `critical`, sem o mixin, sem `asInboxMessage`, `once()` repetido, conversa silenciada, categoria desligada no e-mail (pulada, não retida), `digests` desligado (e-mail sai na pausa, como hoje), push de chegada silenciosa descartado.
- [ ] Testes de transação: envio dentro de transação desfeita não deixa item retido (três bancos, inclusive o SQLite de conexão única); nova tentativa do Facteur com o mesmo id de envio não duplica; gravação que falha envia na hora e registra só identificadores.
- [ ] Testes de chegada: fora do horário grava, conta e anuncia `quiet: true`, sem push; travada e `critical` chegam com som; dentro do horário normal; horário desligado da pessoa = nenhuma leitura extra; relógio pelo `setClock` (nada lê `Date.now()` direto).
- [ ] Testes de consultas: com `digests` ligado, uma leitura de preferências por envio, como hoje.
- [ ] Implementar. Reescrever a nota da pausa no README (com `digests`, o e-mail espera o fim da pausa e o horário seguinte; sem, sai). Verificações + MySQL. Commit.

### Task 6: O remetente (`sendDue`), o resumo e o comando (risco 2)

**Ler:** levantamento §1.5, §1.6, §2A "The sender" e "The digest notification", §6, §8.3, §9; decisões 6, 7, 12, 16, 17, 20, 21, 22 e 24. Especificação: `REF/src/Digest.php:261-467`, `REF/src/Notifications/NotificationDigest.php`, `REF/resources/views/mail/digest-text.blade.php`, `REF/tests/DigestTest.php` (envio, agrupamento, falha, `467`). **Conferir antes de depender:** a assinatura de `deliverBy.if` (`FCORE/notifications/channel_resolver.mjs:37-50`), se o Facteur espera um builder assíncrono (`#buildMessageContent`), o nome do binding do Facteur no container (`FADON/facteur_provider.mjs`) e o caminho não-`BaseMail` do canal de e-mail (`FADON/channels/mail.mjs`).

**Files:**
- Create: `src/digests/digest_manager.ts`, `src/digests/inbox_digest_notification.ts`, `src/digests/render.ts`, `commands/inbox_digests_send.ts`
- Modify: `src/inbox/inbox_manager.ts` (o manager expõe `digests`), `src/i18n.ts` (chaves `inbox.digest_*`), `commands/inbox_prune.ts`, o índice de comandos, `index.ts`, `providers/notifications_provider.ts` (carrega e confere `digests.notification` no boot)
- Test: `tests/digests/send_due.spec.ts`, `tests/digests/concurrency.spec.ts`, `tests/digests/render.spec.ts`, `tests/commands/digests.spec.ts`, `tests/commands.spec.ts`

**Interfaces — Consumes:** Tasks 2 a 5; `manager.localeOf` da Task 0; o serializador (`src/inbox/serializer.ts`).

**Interfaces — Produces:**
- `inbox.digests.sendDue(options?: { now?: Date; limit?: number }): Promise<{ owners: number; sent: number; left: number; failed: number; moved: number }>`.
  1. Reivindica: `UPDATE … SET claimed_by = :token, claimed_until = :now + lease WHERE send_at <= :now AND (claimed_until IS NULL OR claimed_until < :now)` restrito aos `limit` primeiros donos com item vencido; depois `SELECT … WHERE claimed_by = :token`. Deadlock refaz a tentativa.
  2. Por dono: `quietState`; ainda em pausa ou fora do horário → `send_at = quietEndsAt`, solta a reivindicação (`moved`).
  3. `notifiableOf(owner)`: `null` → apaga os itens; lança → solta e registra.
  4. Itens `digest` por canal: confere (decisão 16) com uma leitura de preferências, uma de silenciadas e `linkHeld`; agrupa os da mesma linha no mais novo, com os dados atuais.
  5. Monta `InboxDigest` e envia `facteur.notification(Classe).params(digest).to(notifiable).tenant(tenantId).retries(3).throwOnError(false).send()`; canal com sucesso → apaga os itens dele (`WHERE claimed_by = :token`); falha → solta a reivindicação e mantém `send_at`; todos deixados de fora → apaga sem enviar.
  6. Itens `push` e `redeliver` são da Task 8 (aqui só ficam reivindicados e soltos, com teste).
- `InboxDigest` (JSON puro, nos parâmetros): `{ owner: { type: string; id: string; tenantId: string | null }; locale: string | null; timezone: string; channels: string[]; count: number; subject: string; lead: string | null; sections: Array<{ category: string | null; label: string; items: Array<{ id: string; title: string; body: string | null; url: string | null; actors: string | null; avatar: string | null; initials: string | null; at: string; time: string }> }>; inboxUrl: string | null; preferencesUrl: string | null; texts: { viewAll: string; manage: string; footer: string } }`. Seções na ordem da config, sem categoria por último, itens do mais novo; URLs absolutas a partir de `digests.url`.
- `class InboxDigestNotification` (Facteur): `static options = { name: 'inbox-digest', deliverBy: { mail: { if: ({ params }) => params.channels.includes('mail') } } }`; `renderMail(): { subject: string; html: string; text: string }` (HTML com escape de todo valor, modo escuro por `prefers-color-scheme`, sem imagem externa além dos avatares do próprio item); `asMailMessage(): Promise<unknown>` (importa `MailMessage` de `@facteurjs/adonisjs/channels` sob demanda e preenche assunto, HTML e texto). A subclasse do app troca `asMailMessage` ou `renderMail`. No boot: a classe configurada precisa de `as<Canal>Message` para cada canal de Facteur coberto por `digests.channels`.
- Chaves do servidor: `inbox.digest_subject` ("You have {count} new notifications", plural), `inbox.digest_lead` ("{count} in {category}", juntadas), `inbox.digest_view_all`, `inbox.digest_manage`, `inbox.digest_footer`, com reserva em inglês.
- `inbox.digests.forgetOwner(target: NotifiableRef): Promise<number>`; `inbox:prune` apaga itens com `send_at` anterior a `pruneAfterDays`.
- `node ace inbox:digests:send [--limit=N]`: chama `sendDue()` e imprime as contagens; com `digests` desligado, sai com código 0 e uma linha dizendo isso.
- Evento `inbox:digest_sent { target: NotifiableRef; count: number; channels: string[] }`.

- [ ] Testes de envio ponta a ponta com `TestChannel('mail')` e relógio falso (`setClock` + `sendDue({ now })`): diário retido às 15:00 sai no dia seguinte às 08:00 no fuso da pessoa e não antes; horário, diário e semanal vencidos juntos saem num resumo; dois tenants = dois resumos com os links de cada um; idioma do `localeOf`; hora formatada no fuso.
- [ ] Testes de conferência (decisão 16): categoria desligada depois de reter; interruptor do canal desligado; item retirado ou apagado; `unless_read` lido; lido sem `unless_read` continua; silenciado depois; tudo deixado de fora → nada enviado, itens apagados; itens da mesma linha agrupados uma vez com os dados atuais e o texto de atores.
- [ ] Testes de falha: canal que lança mantém os itens (próximo `sendDue` envia); um dono que falha não impede o próximo; `notifiableOf` `null` apaga; `notifiableOf` que lança solta; pausa ativa no envio empurra (`moved`).
- [ ] Testes de concorrência nos três bancos (Review Focus 2): dois `sendDue()` ao mesmo tempo mandam um resumo por dono; reivindicação com prazo vencido é retomada por outro remetente (entrega pelo menos uma vez, decisão 12); `limit` limita donos, não itens; deadlock simulado no MySQL refaz.
- [ ] Testes do HTML e do texto: escape, seções, botões ausentes com `null`, plural do assunto, nenhuma chave sem tradução.
- [ ] Testes do comando, de `forgetOwner`, do `prune` e do evento.
- [ ] Implementar com crédito. Verificações + MySQL. Commit.

### Task 7: Reprogramar quando algo muda

**Ler:** levantamento §2A "Changes after holding", §8.4; decisões 5 e 18. Especificação: `REF/src/Digest.php:186-256`, `REF/tests/DigestTest.php:481,497,515,536`, `REF/tests/PauseTest.php:219-368`, `REF/tests/NotificationHoursTest.php:326,337`.

**Files:**
- Modify: `src/digests/digest_manager.ts`, `src/inbox/inbox_manager.ts` (`setPreferences`, `pause`, `resume`)
- Test: `tests/digests/reschedule.spec.ts`

**Interfaces — Produces:**
- `inbox.digests.reschedule(target: NotifiableRef, options?: { category?: string; timezoneChanged?: boolean }): Promise<number>` (itens movidos).
- Chamado sozinho depois do commit de: mudança de frequência (só a categoria; de volta a `instant` → `send_at = quietEndsAt(now)`); mudança de fuso (todos os itens do dono, em todo tenant); pausa, retomada e mudança de horário (`send_at = quietEndsAt(digest_at ?? now)` para cada item; resumo já vencido sai no fim da pausa ou no início do horário).
- Um `UPDATE` por grupo de itens com o mesmo novo `send_at`, calculado em JS; **nunca** toca linha reivindicada (`claimed_until >= now`).

- [ ] Testes: diário → semanal move; diário → `instant` sai no próximo `sendDue`; fuso trocado move tudo; pausa empurra o e-mail na hora; retomar libera no próximo `sendDue`; horário desligado libera; horário mudado reprograma; reprogramação concorrente com um `sendDue` em andamento não toca os reivindicados e não gera dois envios (três bancos).
- [ ] Teste de horário de verão: um resumo diário agendado antes da mudança cai na hora local certa depois dela.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 8: `unlessReadWithin`

**Ler:** levantamento §4 inteiro, §13 D7; decisões 8 e 25; `src/inbox/inbox_manager.ts:900-990` (`#pushAfter`, `#deliverJob`); `src/types.ts` (`PushJob`). Especificação: `REF/src/InboxMessage.php:378-389,560-563`, `REF/src/Listeners/ApplyDeliveryRules.php:41-87`, `REF/tests/DeliveryTest.php:72-270,331,502`, `REF/tests/DigestTest.php:260`.

**Files:**
- Create: `src/digests/redelivery.ts`
- Modify: `src/inbox/inbox_message.ts`, `src/inbox/with_inbox_rules.ts`, `src/inbox/inbox_manager.ts` (push com atraso), `src/digests/digest_manager.ts`, `src/digests/hold.ts`
- Test: `tests/digests/unless_read.spec.ts`, `tests/inbox/inbox_message.spec.ts`

**Interfaces — Produces:**
- `InboxMessage.unlessReadWithin(minutes: number, channels: string[]): this` (1 a 10 080 minutos, inteiro; `'inbox'` na lista → `E_INBOX_INVALID_MESSAGE`); `getReadDelay(channel: string): number | null`.
- Push: com atraso, `#pushAfter` grava um item `push` (`data` = o `PushJob`, `send_at = now + minutos`) depois do commit, em vez de despachar; `sendDue` entrega por `inbox.push.deliver(job)` (que já descarta lido, arquivado, removido, silencioso) e apaga.
- E-mail com frequência `instant`: o mixin grava um item `redeliver` (`data = { notification: options.name, params, tenantId }`, `send_at = quietEndsAt(now + minutos)`); `sendDue`, vencido: linha lida, removida (`linkHeld` → `gone`) → apaga; senão carrega `digests.redeliver[name]`, reenvia com `.via({ [canal]: true })` dentro de `redeliveryScope.run(…)` e apaga se deu certo.
- E-mail com frequência de resumo: item `digest` com `unless_read = true` e `digest_at` = o maior entre o próximo resumo e `now + minutos`.
- `redeliveryScope: AsyncLocalStorage<{ sendId: string }>`; dentro dele o mixin não aplica regra nenhuma e não retém.
- Sem `digests`, classe ausente de `digests.redeliver` ou parâmetros que mudam em `JSON.parse(JSON.stringify(p))`: o canal sai na hora e o logger diz a correção (nome da classe e do canal, nunca os parâmetros).

- [ ] Testes da mensagem: limites, `inbox` recusado, `getReadDelay`.
- [ ] Testes de push: lido dentro da espera → nada; não lido → um push; arquivado → nada; chegada silenciosa → nada; rollback → nenhum item.
- [ ] Testes de e-mail: lido dentro da espera → nada; não lido → a classe do app reenviada uma vez, só por e-mail, sem item novo no inbox e sem ser retida de novo; retirado ou substituído → nada; pausa durante a espera empurra; classe não registrada → sai na hora com log; parâmetros não-JSON → sai na hora com log; com frequência diária → no resumo com `unless_read`, fora dele se lido.
- [ ] Teste de relógio: espera de 30 min com `sendDue({ now })` em 29 e em 31.
- [ ] Implementar com crédito. Verificações + MySQL. Commit.

### Task 9: Cliente — store e UI sem framework

**Ler:** levantamento §10 inteiro; decisões 5 e 18; `src/client/core/preferences_store.ts`, `src/client/ui/preferences.ts`. Especificação: `REF/js/preferences.ts:5-300,427-430,520-524`, `REF/js/translations.ts:112-150`.

**Files:**
- Create: `src/client/ui/notification_hours.ts`
- Modify: `src/client/core/preferences_store.ts`, `src/client/ui/preferences.ts`, `src/client/ui/translations.ts`, `src/client/core/index.ts`, `NOTICE.md`
- Test: `tests/client/preferences_store.spec.ts`, `tests/client/ui/preferences.spec.ts`, `tests/client/ui/notification_hours.spec.ts`, `tests/client/ui/translations.spec.ts`

**Interfaces — Consumes:** `PreferencesResponse` e `PreferencesUpdate` da Task 1.

**Interfaces — Produces:**
- Store: `setFrequency(category: string, frequency: InboxDigestFrequency): Promise<void>` e `setNotificationHours(patch: { enabled?: boolean; days?: Partial<Record<InboxWeekday, string[]>> }): Promise<void>`, otimistas, com o fuso do navegador (`Intl.DateTimeFormat().resolvedOptions().timeZone`) no corpo; as mesmas regras de ordem de chegada, desfazer e tempo limite das preferências da Etapa 4. Normaliza servidor antigo: sem `frequencies` = recurso desligado; `frequency` ausente = `null`; sem `notificationHours` = editor ausente.
- `src/client/ui/preferences.ts`: `frequencyColumn(response): boolean`; `frequencyCell(category, response, labels): { value: InboxDigestFrequency; options: Array<{ value; label }>; disabled: boolean; reason: string | null; label: string } | null` (desabilitado quando nenhum canal de resumo está ligado para a categoria, com o motivo).
- `src/client/ui/notification_hours.ts`: `hoursView(hours: InboxNotificationHours, labels, locale: string): { enabled: boolean; days: Array<{ day: InboxWeekday; name: string; on: boolean; ranges: Array<{ start: string; end: string }>; canTurnOff: boolean }> }` (nomes dos dias por `Intl` no `locale`, segunda primeiro); `toggleDay`, `addRange`, `removeRange`, `setRange` (funções puras que devolvem o próximo `days`); dia novo copia a primeira faixa do dia anterior mais próximo, senão `09:00-17:00`; o último dia com horário não desliga; no máximo 4 faixas.
- Chaves: `inbox_preferences_frequency`, `inbox_preferences_frequency_label` ("{category}: frequency"), `…_instant`, `…_hourly`, `…_daily`, `…_weekly`, `…_frequency_needs_digest_channel`, `inbox_preferences_hours`, `…_hours_description`, `…_hours_start`, `…_hours_end`, `…_hours_day` ("Notification hours on {day}"), `…_hours_off`, `…_hours_add`, `…_hours_add_label`, `…_hours_remove`, `…_hours_remove_label`.

- [ ] Testes do store: os da referência adaptados (otimista, falha desfaz, ordem de chegada, troca de usuário), fuso no corpo, tempo limite relê, servidor antigo.
- [ ] Testes de UI: coluna ausente sem `frequencies`; célula desabilitada com o motivo; nomes dos dias em pt e en; virada de domingo para segunda; último dia não desliga; quinta faixa recusada; cópia do dia anterior.
- [ ] Implementar com crédito. Verificações. Commit.

### Task 10: React — coluna de frequência e editor de horário

**Ler:** levantamento §10A e §10C; `src/client/react/notification_preferences.tsx`. Especificação: `REF/react/src/NotificationPreferences.tsx:142-145,230-246,324-431`.

**Files:**
- Create: `src/client/react/notification_hours_editor.tsx`
- Modify: `src/client/react/notification_preferences.tsx`, `src/client/react/use_preferences.ts`, `src/client/react/index.ts`, `theme.css`, `shadcn.css`, `NOTICE.md`
- Test: `tests/client/react/notification_preferences.spec.tsx`, `tests/client/react/notification_hours_editor.spec.tsx`, `tests/client/react/ssr.spec.tsx`

**Interfaces — Produces:**
- Coluna "Frequência" depois dos canais quando `frequencyColumn`; um `<select data-inbox-frequency="{categoria}" aria-label="{categoria}: frequência">` por linha, desabilitado com `aria-describedby` apontando o motivo.
- `<NotificationHoursEditor>` abaixo da tabela (e exportado sozinho): interruptor geral `role="switch"`, uma linha por dia com interruptor e `<input type="time">` "De"/"Até" por faixa, botões de acrescentar e remover com rótulos que dizem o dia; atributos `data-inbox-hours-*`; nomes dos dias pelo `locale` do componente.
- `usePreferences()` ganha `setFrequency` e `setNotificationHours`.

- [ ] Testes de componente: coluna presente e ausente; trocar frequência salva e volta na falha com toast; desabilitado anunciado; editor ligar e desligar; acrescentar, remover e editar faixa; último dia não desliga; teclado (Tab em ordem, Espaço no interruptor); RTL; hidratação sem aviso (SSR com o mesmo `locale`); nada novo com os recursos desligados.
- [ ] Implementar com crédito. Verificações. Commit.

### Task 11: Auxiliares de teste e documentação (X1)

**Ler:** levantamento §11; `src/testing/inbox.ts`, `src/testing/push.ts`. Especificação: `REF/src/Testing/InteractsWithNotificationCenter.php:195-322,490-520`.

**Files:**
- Create: `src/testing/digests.ts`
- Modify: `src/testing/main.ts`, `README.md`, `CHANGELOG.md`, `NOTICE.md`, `tests/readme_mirrors.spec.ts`, `tests/types/readme/*`, `tests/build.spec.ts`
- Test: `tests/testing/digests.spec.ts`

**Interfaces — Produces:**
- `assertHeldForDigest(assert, inbox, target, matcher: string | ((item) => boolean), options?: { channel?: string; times?: number })` (casa pela chave não traduzida do título e pelos valores); `assertNothingHeldForDigest(assert, inbox, target)`; `assertDigestSent(assert, channel: TestChannel, target, matcher?)`; `assertNoDigestSent(assert, channel, target?)`; `assertDigestFrequency(assert, inbox, target, category, frequency)`; `assertWithinNotificationHours(assert, inbox, target, at?: Date)` e `assertOutsideNotificationHours(…)` (falham com o recurso desligado); `sendDueDigests(inbox, at: Date)`.
- README: "Digests" (início rápido, `digests`, `notifiableOf`, o e-mail padrão e a subclasse, agendamento com a linha de cron e a receita durável em destaque, o mesmo `TZ` em todo processo, tenants, o que nunca é retido, o que o remetente confere, entrega pelo menos uma vez, `forgetOwner`, `prune`, evento), "Horário de notificação", "`unlessReadWithin`" (registro em `digests.redeliver`, parâmetros JSON, o que acontece sem registro), "Fuso" (fontes e `reschedule`), Luxon como par opcional, "Testando digests" (o `fake()` do Facteur não chama `shouldSend()`: enviar de verdade com `TestChannel`). Cada exemplo de teste mostra primeiro o caso que retém, depois o que não retém.

- [ ] Testes dos auxiliares (cada um falha quando deve, com mensagem que diz o que achou).
- [ ] README e CHANGELOG. Espelho do README verde. Verificações. Commit.

### Task 12: Kit — resumo diário do convite, horário e workflow

**Ler:** levantamento §12 inteiro; `AGENTS.md` do kit (raiz e `apps/web`); a skill `packages/skills/notifications/SKILL.md` e a de workflows do durável (`references/entities-tasks-schedules.md`). **Antes de começar:** a resposta do autor sobre a decisão 18 da Etapa 4 (decisão 15) e o "ok" nas decisões ⚠. **Conferir antes de depender:** o formato de `static schedule` e de `overlap: 'skip'` no durável 1.4.0, se o worker embutido dispara agenda no processo web, e se `createTestEngine()` roda um workflow agendado como um comum.

**Files (kit, `apps/web`):**
- Modify: `config/inbox.ts`, `config/durable.ts` (retenção), a migração de criação `app/notifications/database/migrations/1796144913058_create_inbox_notifications_table.ts` (igual ao stub atual, com `inbox_digest_items`), `app/notifications/resources/lang/{en,pt}/{notifications,inbox}.json`, `eslint.config.js` (só se `notifications` passar a importar `auth`), stories de settings em `apps/storybook/stories/screens/settings.stories.tsx`, `packages/skills/notifications/SKILL.md`, codegen
- Create: `app/notifications/workflows/send_notification_digests_workflow.ts`, `app/notifications/notifications/inbox_digest_notification.ts` (subclasse), `app/notifications/mails/digest_mail.ts`, `app/notifications/ui/emails/digest.edge`
- Test: `app/notifications/tests/unit/workflows/send_notification_digests_workflow.spec.ts`, `app/notifications/tests/functional/notifications/digests.spec.ts`, o spec do convite

**O que entra:**
- Config: `team.digest: true`; `digests: { url: env.get('APP_URL'), inboxUrl: '/notifications', preferencesUrl: '/settings', notification: () => import('#notifications/notifications/inbox_digest_notification'), notifiableOf: (owner) => User.find(owner.id) }`; `notificationHours: {}`; `localeOf` sobe de `push` para o topo; sem `timezoneOf` (fuso do navegador).
- Workflow `notifications.send-digests`, a cada minuto, `overlap: 'skip'`, um `ctx.localStep('digests', () => inbox.digests.sendDue())`; as execuções concluídas entram numa política de retenção curta (uma por minuto).
- E-mail com o layout MJML do kit, no idioma do usuário, com os links de `/notifications` e `/settings`; subclasse troca só `asMailMessage`.
- Textos pt e en das chaves do cliente (lista tirada de `src/client/ui/translations.ts`) e das `inbox.digest_*`.
- Stories: coluna de frequência (normal, desabilitada com motivo, texto longo), editor de horário (desligado, ligado, um dia só, quatro faixas, erro ao salvar), em pt e en.

- [ ] Teste do workflow com `createTestEngine()` e `mail.fake()`: três convites retidos com Equipe em "Diário", relógio no dia seguinte às 08:00 no fuso gravado → um e-mail por admin, com os três convitados; antes da hora → nenhum.
- [ ] Testes funcionais: salvar "Diário" em Equipe pela rota e mandar um convite retém o e-mail e grava o aviso no app; "Na hora" manda; horário fora agora → aviso silencioso e e-mail retido; Equipe/E-mail desligado → seletor desabilitado e nada retido.
- [ ] Log do workflow só com contagens; skill com o agendamento, o resumo, o horário e o que nunca é retido.
- [ ] Codegen; testes, typecheck, lint e stories do kit. Commits pequenos.

### Task 13: Validação no navegador

**Ler:** levantamento §12 ("What the kit would show"); decisão 26. O harness roda num `git worktree` separado do kit, com portas próprias, contra `app_test` (Postgres 5440) e Redis 6390, com um coletor de e-mail de porta própria, e não deixa nada para trás.

- [ ] D1, critério de pronto: um admin põe Equipe em "A cada hora" em `/settings`; outro admin convida três pessoas; nenhum e-mail chega; na hora cheia o workflow agendado do processo web do harness envia **um** resumo, que chega ao coletor com os três convidados, em pt-BR para um admin e em inglês para outro. Atalho, se usado, registrado (decisão 26).
- [ ] D2: horário de notificação que exclui agora: o convite chega silencioso (contado, sem toast, sem som, sem push) e o e-mail espera; desligar o horário libera no minuto seguinte.
- [ ] D3: editor de horário ida e volta (salvar, recarregar, mesmo estado; teclado; último dia não desliga) e o seletor de frequência desabilitado com Equipe/E-mail desligado, nos dois idiomas.
- [ ] D4: pausa de 1 h com Equipe "Na hora": o e-mail espera e sai depois de retomar.
- [ ] D5: SSR de `/settings` com os recursos novos, sem aviso de hidratação em build de desenvolvimento.
- [ ] Regressão: as suítes das Etapas 1 a 5 (116 + 46 + 36 + 56 + 3) continuam passando.
- [ ] `evidence.md` em `kit-e2e/etapa6/`, dizendo o que foi provado e o que não foi (navegadores não verificados; servidor SMTP real).
- [ ] Bug do pacote achado aqui é corrigido no pacote, com teste. Commit.

### Task 14: Roteiro e documentos

**Files:** `docs/superpowers/roteiro.md`, `docs/superpowers/notes/2026-12-0X-etapa-6-evidencia-navegador.md` (cópia da evidência), `CHANGELOG.md` se faltar algo.

- [ ] Linha "Estado" da Etapa 6 no `roteiro.md` com os fatos: commits do pacote e do kit, número de testes em SQLite, Postgres e MySQL 8, testes e stories do kit, cenários de navegador e o que ficou sem verificação; a linha de "Planos detalhados" com este plano e o levantamento, e quais ⚠ o autor confirmou.
- [ ] Cópia da evidência em `docs/superpowers/notes/`. Mostrar ao autor o que foi entregue e escrever o plano da Etapa 7. Commit.

## Fora desta etapa

- `inbox:digests:check` (aviso de itens atrasados mais de 10 min, como `inbox:push:check`): só se o autor pedir.
- Resumo por outros canais além de e-mail no kit (SMS etc.): o pacote aceita, o kit não usa.
- Reter e-mail de classe sem mensagem de inbox (decisão 9) e de classe sem o mixin (decisão 2).
- Linha "fora do horário" no sino (decisão 23).
