# Etapa 5 — Alertas do navegador e push

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Com o app aberto, a aba mostra a contagem de não lidas no título, toca um som e mostra a notificação do sistema quando chega algo. Com o app fechado, o usuário recebe um push no aparelho em que ligou o recurso, vê a lista dos seus aparelhos e desliga qualquer um. Tudo é opcional: um app que não configura alertas nem push não vê nada novo.

**Architecture:** Os alertas são um módulo sem framework ligado por `initNotifications({ alerts })`, que escuta `onArrival` e as contagens do store; uma eleição entre abas por Web Lock garante um som e uma notificação por chegada. O push viaja junto do canal `inbox`: `InboxMessage.push()` pede, e `#deliver` despacha depois de decidir se a chegada é silenciosa, de modo que pausa, throttle, silenciar e preferências valem sem código novo. O envio (criptografia RFC 8291 e assinatura VAPID) é nosso, em `node:crypto` e `fetch`, sem dependência nova. As assinaturas ficam numa tabela nossa, por pessoa. O service worker é servido por uma rota do pacote, com escopo estreito.

**Tech Stack:** o das Etapas 1 a 4. Nenhuma dependência nova (decisão 7).

**Pré-requisito:** Etapa 4 concluída. A decisão 18 da Etapa 4 (o convite do kit também por e-mail) continua em aberto com o autor e precisa de resposta antes da Task 8.

**Spec:** `docs/superpowers/roteiro.md` (linha 5), o mapa de lacunas (`docs/superpowers/notes/2026-12-01-gap-map-inertiaui.md`, itens B1, W1 e as partes de push de P1, N10, C1, X1) e o levantamento desta etapa, `docs/superpowers/notes/2026-12-03-etapa-5-levantamento.md`. O levantamento traz, por recurso, os arquivos e linhas da referência, o que já temos e os testes da referência que servem de especificação; cada task aponta a seção dele que deve ser lida. O quadro "Still unverified" no topo lista o que foi só lido: a task dona de cada item confere antes de depender dele.

**Referência (somente leitura), `REF/`:** a mesma das etapas anteriores (caminho no cabeçalho do levantamento).

## Decisões de desenho (as marcadas com ⚠ divergem da referência ou do mapa de lacunas e esperam a confirmação do autor antes da execução)

1. **Alertas num módulo sem framework,** ligado por `initNotifications({ alerts: { titleCount, appBadge, desktopNotifications, sound } })`, tudo desligado por padrão e reconfigurável por `configure()`. O Vue herda na Etapa 8.
2. **Eleição entre abas por Web Lock** (`steal` quando a aba fica visível), como a referência; sem Web Locks (origem insegura), alerta a aba visível.
3. ⚠ **No máximo um som a cada 2 s** numa rajada (`soundInterval`). A referência toca um por chegada. Custo: de duas chegadas com 1 s de diferença, a segunda não toca (título e toast mostram).
4. **Sem ajuste de "mudo" no pacote:** o app passa `sound: false` a partir do próprio interruptor. Receita no README.
5. **Contagem no título só no navegador** (um observador no `<head>` reaplica depois que o Inertia troca o `<title>`); o servidor não a renderiza.
6. ⚠ **A notificação do sistema de uma aba aberta sai pelo registro do service worker de push** quando ele existe (`registration.showNotification`), senão por `new Notification`. Funciona no Android, e o clique passa pelo mesmo caminho do push. A referência usa só `new Notification`.
7. ⚠ **O envio do push é código nosso:** RFC 8291 (`aes128gcm`) e VAPID (JWT ES256) em `node:crypto` e `fetch`, sem dependência. Alternativas: `web-push` como dependência opcional, ou deixar o envio para o app. Custo: mantemos umas 300 linhas de criptografia; um erro ali aparece como push recusado pelo serviço, não como vazamento. O primeiro teste é o exemplo da RFC 8291.
8. ⚠ **O push viaja no canal `inbox`** (`InboxMessage.push()`, despachado em `#deliver`), não pelo canal `webpush` do Facteur como o mapa de lacunas previa. O canal do Facteur lê os alvos de forma síncrona, não avisa assinatura morta e não conhece a linha do inbox (levantamento §1.1). Custo: não existe push sem item no inbox.
9. ⚠ **O push sai depois do commit e não é esperado,** atrás de um gancho do app (`push.dispatch`), com `inbox.push.settled()` para scripts que terminam logo depois de enviar. A referência usa um job de fila, que exigiria uma dependência de fila. Custo: um processo que sai no meio do envio perde o push, a menos que espere `settled()`.
10. ⚠ **Aparelhos são da pessoa, não do tenant,** e a rota `open` acha o item em qualquer tenant do dono (hoje só no tenant atual). Custo: quem está em dois tenants não liga o push só num deles. A rota continua filtrando por tipo e id do dono.
11. **O service worker vem de uma rota do pacote,** `{prefixo}/push/worker.js?v=<hash>`, pública (o navegador o busca sem sessão) e com escopo estreito `{prefixo}/push/`, para conviver com um worker do app.
12. ⚠ **Marca (`tag`) estável por conversa:** `k:` + hash da `key`, `g:` + hash do grupo, senão o id. Nossos ids mudam em `key()`, agrupamento e soneca; a referência usa o id. Custo: duas janelas do mesmo grupo dividem a marca, e a mais nova substitui a outra no aparelho.
13. ⚠ **Navegador compartilhado:** além de apagar o aparelho no logout e quando outro usuário entra (como a referência), a página "libera" uma assinatura que o navegador ainda tem e o servidor não reconhece como deste usuário (`POST /push/release`); `push.preview: 'full' | 'generic'` permite esconder título e corpo na tela de bloqueio; o link absoluto usa a origem em que o navegador assinou, com `push.url` para sobrepor. Lacuna que fica: sessão que expira sem logout continua recebendo push naquele navegador. Custo da liberação: remove um aparelho cujo cookie se perdeu; o usuário liga de novo com um clique.
14. ⚠ **A coluna Push das preferências é declarada pelo app** (`push: { label, via: ['push'] }`), não acrescentada sozinha como na referência. Sem ela, o push segue só a escolha do canal "no app". Custo: o app que esquecer a linha fica sem a coluna.
15. **Push depende do canal "no app":** categoria desligada no inbox não grava e não envia push; na tabela, o interruptor de push fica desabilitado com o motivo.
16. **Chegada silenciosa e pausa:** o título e o selo contam; som, notificação do sistema e push não acontecem. Travada e crítica nunca são silenciosas. Push de usuário pausado é descartado, não guardado.
17. ⚠ **`inbox:push:vapid` imprime as chaves** e o trecho de config; não escreve no `.env` (a referência escreve). Mais `inbox:push:check` e `inbox:push:test <id>`.
18. ⚠ **Chaves inválidas impedem o boot,** com a correção na mensagem; na referência cada página falha.
19. **Limites da referência:** 20 aparelhos por pessoa (o mais antigo sai), endpoint ≤ 2048 caracteres, lista de hosts permitidos, TTL 86400, `Urgency: normal`, `Topic` a partir da marca, payload ≤ 3993 bytes (encurta o corpo, depois o título).
20. **Nome do aparelho** (navegador e sistema) lido do user agent guardado.
21. **No kit, só o aviso de convite pede push.** O de redefinição de senha (travado e crítico, que furaria a pausa) fica fora, a menos que o autor peça.
22. **Sem manifest no kit:** iPhone e iPad não assinam; o controle diz "adicione à tela de início".
23. **Selo do app** (`setAppBadge`) entra junto, embora não esteja na linha do roteiro.
24. **Critério de pronto em duas partes:** automático (Chromium com o app fechado, worker real, entrega pelo protocolo de DevTools; o servidor envia de verdade para um serviço de push falso que confere a assinatura e decifra) e manual, feito pelo autor, com um serviço de push real (roteiro em §8.3 do levantamento). A evidência diz com todas as letras que a parte automática não atravessa um serviço de push real.

## Global Constraints

- Todas as das Etapas 1 a 4: branches (`feat/kit-adoption`, `feat/adonis-inertia-notifications`), nada de merge, push ou publicação; TDD; contrato só em `src/wire.ts`; adaptação com crédito no topo do arquivo e no `NOTICE.md`; testes da referência como especificação; regras do kit (`AGENTS.md`, nunca ler `.env`, não tocar no `pnpm dev` da porta 3333 nem nas portas dele).
- **Verificações do pacote em toda task:** `pnpm test`, `PG_PORT=5440 pnpm test:pg`, `pnpm typecheck`, `pnpm build`. As tasks 2, 3 e 4 mexem em SQL ou migração e rodam também `MYSQL_PORT=3317 pnpm test:mysql` num MySQL 8 temporário, removido ao fim.
- **Desligado = custo zero.** Sem `push` na config: nenhuma leitura de aparelhos no envio, rotas de push respondem 404, o prop compartilhado não tem a chave `push`. Sem `alerts`: nenhum listener, observador ou lock.
- **Falhar aberto.** Erro ao ler aparelhos, preferências de push ou ao enviar não derruba nem cancela a gravação no inbox: registra no logger com o id da assinatura e o motivo.
- **O servidor só chama hosts da lista** (`push.hosts`), sempre `https`, sem usuário na URL. Nenhum dado de outro dono em resposta nenhuma.
- **Chaves e segredos nunca vão para log, resposta ou teste versionado;** as chaves de teste são geradas em tempo de execução.
- **Nada pede permissão de notificação ao carregar a página:** só num clique.
- **`./testing` não importa `@adonisjs/*`;** o worker (`src/push/worker.js`) entra no build e um teste confere.
- **Textos:** chaves novas em `src/client/ui/translations.ts` com `{nome}`; o kit acrescenta pt e en.

## Review Focus

1. **Navegador compartilhado:** A sai e B entra, B não recebe push de A; cookie apagado e B entra, a liberação remove a assinatura de A; A entra de novo, mantém; outro aparelho remove este, a página percebe (Tasks 4 e 6).
2. **O que não envia push:** chegada silenciosa (pausa, throttle, `.quiet()`), conversa silenciada, categoria desligada no inbox ou no push, envio desfeito por rollback, linha oculta do `once()`; e o que envia mesmo pausado: travada e crítica (Task 3).
3. **Assinatura morta ou trocada:** 404/410 apaga; expirada apaga; host fora da lista e chave VAPID antiga não enviam e não apagam; uma assinatura falha não impede as outras (Task 3).
4. **Várias abas:** três abas, uma chegada, um som e uma notificação; a aba eleita fecha e outra assume; aba visível não mostra notificação do sistema (Task 1).
5. **Título sob o Inertia:** a contagem sobrevive a uma visita que troca o `<Head>`, some ao ler, acompanha leitura feita em outra aba, e não entra em laço com o observador (Task 1).
6. **Tudo desligado:** sem `alerts` e sem `push`, nada novo aparece, o prop compartilhado é idêntico ao da Etapa 4 e o envio não faz leitura extra (Tasks 1, 2, 3).

## Aprendizados da Etapa 4 (valem como requisitos aqui)

- **Quem decide é o servidor.** O que é silencioso, pausado ou desligado é decidido no envio; o cliente só mostra. Relógio do cliente serve para exibir, e mesmo assim pela estimativa do relógio do servidor (`serverNow()`).
- **Nunca cancelar um envio por inferência.** O mixin não enxerga canais de `.via()`; contar canais perdeu e-mail. Push desligado pula só o push.
- **Marca do servidor em vez de aritmética no cliente.** Deduzir por contagem não convergiu em duas etapas; quando o cliente precisa saber "mudou?", o servidor manda um valor para comparar.
- **Recurso desligado = chave ausente** no prop compartilhado (não `null`), para o app que não usa receber o mesmo prop de antes.
- **Hora mostrada no primeiro render usa o fuso do provider;** depois da hidratação, o do navegador. Vale para "ativo há 5 minutos" e para qualquer hora nova.
- **Foco devolvido pelo componente não abre tooltip;** região `aria-live` anuncia só mudança ocorrida com a página aberta.
- **Estado e ações dividem um objeto em `useNotifications()`:** conferir colisão de nomes antes de nomear (`push`, `devices`, `permission`).
- **Exemplo de teste no README prova o que afirma:** primeiro o caso em que envia, depois o que não envia.
- **Pergunta sem resposta não é aprovação.** Decisão marcada com ⚠ espera o "ok" do autor, mesmo que eu avise que vou seguir.
- **Um escritor por vez na árvore;** revisor não roda a suíte enquanto o controlador roda as verificações finais.
- **Harness de navegador num `git worktree` separado do kit,** com portas próprias (inclusive a do HMR), e sem deixar `apps/web/build`, rotas ou contêineres para trás.
- **Rodadas de correção pequenas,** com status curto ao autor sem esperar pergunta.

## Pendências herdadas da Etapa 4 (detalhe e arquivo:linha em §13 do levantamento)

- **Task 0:** pastas temporárias por execução em `tests/configure.spec.ts` e `tests/build.spec.ts` (hoje duas rodadas simultâneas se atropelam); `page()` usa `counts(target)` em vez de uma leitura completa a mais; `lowerVisible` sem condição no prop compartilhado; `judge()` compara revisões nas linhas hidratadas.
- **Task 3:** quando `notificationCategory()` lança, decidir se o push segue o inbox e se a linha oculta do `once()` é guardada.
- **Task 6:** `<NotificationPreferences locale>` passa a ser usado (primeira data que o componente mostra).
- **Task 8 (kit):** dizer na skill que a retentativa do e-mail do convite cobre cerca de 3 s; log de falha com o admin e o motivo (uma linha por falha, `err` serializável); uma frase sobre reexecução manual repetir e-mail e push.
- **Fora desta etapa:** dez convites são dez e-mails até os digests (Etapa 6); o Facteur repete o destinatário no "Para" a cada retentativa (texto de issue para o projeto dele, sem código aqui); item crítico que volta da soneca durante a pausa chega silencioso (não "corrigir" enviando push em soneca).
- **Só registradas:** Firefox, WebKit/Safari, leitor de tela e toque reais continuam sem verificação; esta etapa acrescenta "serviço de push real" à lista, a menos que o roteiro manual seja feito.

---

### Task 0: Correções herdadas no pacote

**Ler:** levantamento §13, itens 3, 4, 9 e 10.

**Files:**
- Modify: `tests/configure.spec.ts`, `tests/build.spec.ts`, `src/inbox/inbox_manager.ts` (`page()`), `src/client/core/inbox_store.ts` (`judge()`, a leitura do prop)
- Test: os dois acima, `tests/http/shared_props.spec.ts`, `tests/client/inbox_store.spec.ts`

- [ ] Teste: duas execuções simultâneas de `configure.spec.ts` e de `build.spec.ts` passam (pasta de `fs.mkdtemp` por execução, removida ao fim).
- [ ] Teste de contagem de consultas em `page()`: uma leitura de contagens, feita antes das linhas; a pausa não é lida duas vezes.
- [ ] Testes do store: o prop sempre baixa o `visible` de uma lista hidratada; linha hidratada com revisão mais antiga que a do prop é recarregada uma vez.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 1: Alertas do navegador (B1)

**Ler:** levantamento §1.3, §1.4, §2, §3, §4. Especificação: `REF/js/browserAlerts.test.ts:149-496`.

**Files:**
- Create: `src/client/core/browser_alerts.ts`
- Modify: `src/client/core/init.ts`, `src/client/core/index.ts`, `src/client/react/index.ts`, `src/client/ui/translations.ts`, `README.md`, `CHANGELOG.md`, `NOTICE.md`
- Test: `tests/client/browser_alerts.spec.ts`, `tests/client/ui/translations.spec.ts`

**Interfaces — Produces:**
- `InitOptions.alerts?: { titleCount?: boolean; appBadge?: boolean; desktopNotifications?: boolean; sound?: boolean | string; soundInterval?: number }` (padrão: tudo `false`, `soundInterval` 2000).
- `requestNotificationPermission(): Promise<'granted' | 'denied' | 'default'>` (`'denied'` sem a API), exportada de `./client` e `./react`.
- Título: `inbox_title_count: '({count}) {title}'` com `{count}` (limitado a "99+"), `{number}`, `{title}`; some com 0 não lidas.
- Nome do lock: `adonis-inertia-notifications`. Marca da notificação: a mesma do push (Task 3 exporta `pushTagOf(item)`; até lá, o id do item).
- Notificação do sistema: só na aba eleita e escondida; clique foca a janela e chama `open(item)`. Som: só na aba eleita, também visível; nada antes de um gesto do usuário (`navigator.userActivation.hasBeenActive`).

- [ ] Testes do título: aplica, reaplica depois de trocarem o `<title>`, não escreve duas vezes o mesmo valor (sem laço), tira com 0, acompanha contagem vinda de outra aba, limpa na troca de usuário.
- [ ] Testes do selo: só quando a contagem muda; rejeição ignorada; limpa ao sair.
- [ ] Testes da eleição: uma aba eleita entre três; visível rouba; a eleita fecha e outra assume; sem Web Locks vale a visível; só participa com som ou notificação ligados.
- [ ] Testes de som e notificação: chegada silenciosa, lida ou arquivada não alerta; rajada de cinco em 2 s toca uma vez; `sound` como URL; `Notification` que lança (Android) não quebra; `configure()` liga e desliga em tempo de execução.
- [ ] Implementar com crédito. README (opções, eleição, autoplay, permissão, título sob o Inertia, pausa, receita de mudo). Verificações. Commit.

### Task 2: Base do push no servidor (W1, P1, N10)

**Ler:** levantamento §5 (A, B e C inteiros), §7, decisões 10, 11, 14, 18 e 19 acima. Especificação: `REF/tests/PushSubscriptionTest.php:64-561`, `PushWorkerRouteTest.php:28-84`.

**Files:**
- Create: `stubs/make/migration/inbox_push_subscriptions.stub`, `src/push/models/push_subscription.ts`, `src/push/push_manager.ts`, `src/push/worker.js`, `src/push/keys.ts`
- Modify: `src/wire.ts`, `src/types.ts`, `src/define_config.ts`, `src/errors.ts`, `stubs/config/inbox.stub`, `stubs/make/migration/inbox_notifications.stub`, `configure.ts`, `providers/notifications_provider.ts`, `src/inbox/preferences.ts`, `src/http/routes.ts`, `src/http/inbox_controller.ts`, `src/http/validators.ts`, `src/http/shared_props.ts`, `index.ts`, `package.json` (cópia do worker no build)
- Test: `tests/define_config.spec.ts`, `tests/provider.spec.ts`, `tests/configure.spec.ts`, `tests/inbox/schema.spec.ts`, `tests/push/subscriptions.spec.ts`, `tests/http/push.spec.ts`, `tests/http/shared_props.spec.ts`, `tests/inbox/preferences.spec.ts`, `tests/build.spec.ts`, `tests/types/*`

**Interfaces — Produces:**
- Config: `push?: { publicKey, privateKey, subject, ttl?, urgency?, icon?, url?, hosts?, preview?: 'full' | 'generic', dispatch?: (send: () => Promise<void>) => void }`, `pushTable?: string` (padrão `inbox_push_subscriptions`). Resolvida: `push: null` quando ausente.
- Erros de boot (`E_INBOX_INVALID_CONFIG`): `subject` que não é `mailto:` nem `https:`; host mal formado; `push` em `via` sem `push` configurado. No provider: chaves que não formam um par P-256 (decisão 18).
- `src/wire.ts`: `InboxPushSettings = { publicKey: string; worker: string; subscribed: boolean }`; `InboxSharedProp.push?: InboxPushSettings` (ausente com o push desligado); `PushSubscribeRequest = { endpoint, expirationTime: number | null, keys: { p256dh, auth }, refresh?: boolean }`; `PushSubscribeResponse = { subscribed: boolean }`; `PushDevice = { id, browser: string | null, platform: string | null, activeAt: string, current: boolean }`; `PushDevicesResponse = { devices: PushDevice[] }`; `PushPayload` (Declarative Web Push, como no levantamento §5C).
- Tabela: `id` (uuid v7), `notifiable_type` 100, `notifiable_id` 100, `endpoint` text, `endpoint_hash` char(64) único, `p256dh`, `auth`, `origin` 255, `user_agent` text nulo, `expires_at` nulo, `vapid_public_key`, timestamps. Sem tenant.
- `inbox.push`: `subscribe(target, request, { origin, userAgent }): Promise<PushSubscription>`, `unsubscribe(target, endpoint): Promise<boolean>`, `release(endpoint): Promise<boolean>`, `devices(target, currentHash?): Promise<PushDevice[]>`, `removeDevice(target, id): Promise<boolean>`, `hasDevices(target): Promise<boolean>`.
- Rotas no grupo do inbox (404 com o push desligado): `POST /push/subscribe`, `POST /push/unsubscribe`, `POST /push/release`, `GET /push/devices`, `DELETE /push/devices/:id`. Fora do middleware do grupo: `GET /push/worker.js` (`text/javascript`, `Cache-Control: no-cache`).
- Cookie do aparelho: assinado, `httpOnly`, `sameSite: lax`, um ano, com o hash do endpoint.
- Preferências: `push` é pseudo-canal aceito em `via`; a listagem marca `push: true` no canal que o cobre; `inbox.allows(target, category, 'push')` responde como para um canal do Facteur.

- [ ] Testes de config e boot (cada erro; `push: null`; chaves erradas param o provider com a correção na mensagem).
- [ ] Testes de migração nos três bancos (único por hash; `configure` publica o que falta).
- [ ] Testes do manager e HTTP: assinar, validar (host fora da lista, `http`, usuário na URL, chave que não é ponto P-256, `auth` sem 16 bytes), endpoint que era de outro usuário passa para o atual, 20 no máximo, `refresh` não ressuscita aparelho removido, cookie, aparelhos com `current`, remover só o próprio, liberar por endpoint, 404 desligado, rota do worker pública e com o arquivo do build.
- [ ] Testes do prop compartilhado e da coluna `push` nas preferências; consultas extras com o push desligado = zero.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 3: Envio do push (W1)

**Ler:** levantamento §1.2, §5A "Sending", decisões 7, 8, 9, 12, 13, 15, 16 e 19 acima; pendência herdada da Task 3. **Conferir antes de depender:** os fatos de protocolo do quadro "Still unverified" (RFC 8291, 8292, 8030) contra o exemplo da RFC, que é o primeiro teste. Especificação: `REF/tests/WebPushEncryptionTest.php:10-166`, `PushSenderTest.php:52-268`, `PushPayloadTest.php`, `PushNotificationTest.php:95-567`.

**Files:**
- Create: `src/push/encryption.ts`, `src/push/vapid.ts`, `src/push/payload.ts`, `src/push/sender.ts`
- Modify: `src/push/push_manager.ts`, `src/inbox/inbox_message.ts`, `src/inbox/inbox_manager.ts` (`#deliver`), `src/inbox/internal.ts`, `index.ts`
- Test: `tests/push/encryption.spec.ts`, `tests/push/vapid.spec.ts`, `tests/push/payload.spec.ts`, `tests/push/sender.spec.ts`, `tests/push/delivery.spec.ts`

**Interfaces — Consumes:** `inbox.push.*`, `allows(…, 'push')`, a tabela e a config da Task 2.

**Interfaces — Produces:**
- `InboxMessage.push(on = true)`.
- `encrypt(payload: Buffer, keys: { p256dh, auth }): Buffer` (um registro `aes128gcm`); `vapidHeader(endpoint, config, now): string`; `buildPayload(row, config, origin): PushPayload` (≤ 3993 bytes: encurta corpo, depois título; `preview: 'generic'` troca título e corpo por um texto traduzível); `pushTagOf(row | item): string` (decisão 12), exportada também para o cliente.
- Despacho em `#deliver`, depois de `quiet` e throttle estarem decididos e depois do commit: só quando a mensagem pediu push, o push está ligado, a chegada não é silenciosa, a linha não é a oculta do `once()`, `allows(…, 'push')` e o dono tem aparelho. A leitura de aparelhos só acontece quando as condições anteriores passam.
- `sender.send(target, payload)`: em paralelo, tempo limite de 10 s, cabeçalhos `Content-Encoding: aes128gcm`, `TTL`, `Urgency`, `Topic`, `Authorization: vapid t=…, k=…`; 404/410 e expirada apagam; host fora da lista e chave VAPID antiga não enviam nem apagam; o resto vai para o log.
- `config.push.dispatch` (padrão: não espera) e `inbox.push.settled(): Promise<void>`.

- [ ] Teste com o vetor da RFC 8291 e ida e volta (cifrar aqui, decifrar no teste); VAPID verificado com a chave pública.
- [ ] Testes do payload (tamanho, marca por `key`/grupo/id, ícone, origem, `generic`).
- [ ] Testes de entrega contra um serviço de push falso em HTTP local: cada item do Review Focus 2 e 3; rollback não envia; duas assinaturas, uma morta; `settled()`; erro de leitura falha aberto; push desligado = nenhuma consulta.
- [ ] Decidir com teste o caso de `notificationCategory()` que lança (pendência herdada) e registrar no relatório.
- [ ] Implementar com crédito. Verificações + MySQL. Commit.

### Task 4: Navegador compartilhado e a rota `open`

**Ler:** levantamento §7 inteiro e decisões 10 e 13. **Conferir antes de depender:** os nomes e o payload dos eventos `session_auth:login_succeeded` e `session_auth:logged_out` no `@adonisjs/auth` do kit.

**Files:**
- Create: `src/push/session_listeners.ts`
- Modify: `providers/notifications_provider.ts`, `src/push/push_manager.ts`, `src/http/inbox_controller.ts` (`open`), `src/inbox/inbox_manager.ts` (`findByAnyId` entre tenants)
- Test: `tests/push/shared_browser.spec.ts`, `tests/http/open.spec.ts`

**Interfaces — Produces:**
- Listeners registrados só com o push ligado, pelo nome do evento (sem importar `@adonisjs/auth`): logout apaga o aparelho do cookie e o cookie; login de outro usuário idem; login do mesmo usuário mantém.
- `inbox.push.forgetDevice(ctx): Promise<void>` para fluxos próprios.
- `GET /:id/open` acha o item em qualquer tenant do dono (filtrando por tipo e id do dono), marca como lido e redireciona.

- [ ] Testes: cada linha da tabela de §7 que é do servidor; `open` de item de outro tenant do mesmo dono funciona; de outro dono, 404.
- [ ] Implementar. Verificações + MySQL. Commit.

### Task 5: Comandos

**Ler:** levantamento §5A "Commands", decisão 17.

**Files:**
- Create: `commands/push_vapid.ts`, `commands/push_check.ts`, `commands/push_test.ts`
- Modify: o índice de comandos do pacote, `README.md`
- Test: `tests/commands/push.spec.ts`

- [ ] `inbox:push:vapid` imprime o par, as três linhas de ambiente e o trecho de `config/inbox.ts`; não escreve arquivo nenhum.
- [ ] `inbox:push:check` confere cada parte (config, chaves, tabela, rota do worker, coluna Push) e diz a correção de cada falha; código de saída diferente de zero se algo falhar.
- [ ] `inbox:push:test <id>` envia um push de teste e imprime a resposta de cada serviço; espera `settled()`.
- [ ] Testes, implementar. Verificações. Commit.

### Task 6: Push no cliente (W1)

**Ler:** levantamento §6 inteiro, decisões 6, 13 e 15. Especificação: `REF/js/push.test.ts:273-1166`, `REF/js/pushWorker.test.ts:69-185`, `REF/js/pushArrivals.test.ts:118-153`.

**Files:**
- Create: `src/client/core/push_store.ts`, `src/client/ui/push_device.ts`, `src/client/react/use_push.ts`
- Modify: `src/push/worker.js`, `src/client/core/http.ts`, `src/client/core/init.ts`, `src/client/core/index.ts`, `src/client/core/preferences_store.ts` (`receives`), `src/client/ui/preferences.ts`, `src/client/ui/translations.ts`, `src/client/react/notification_preferences.tsx`, `src/client/react/index.ts`, `src/client/core/browser_alerts.ts` (decisão 6), `theme.css`, `shadcn.css`, `NOTICE.md`
- Test: `tests/client/push_store.spec.ts`, `tests/push/worker.spec.ts`, `tests/client/ui/push_device.spec.ts`, `tests/client/ui/preferences.spec.ts`, `tests/client/react/notification_preferences.spec.tsx`, `tests/client/react/ssr.spec.tsx`

**Interfaces — Consumes:** `InboxSharedProp.push`, as rotas e os tipos da Task 2, `pushTagOf` da Task 3.

**Interfaces — Produces:**
- `pushStore`: estado `{ available, supported, permission, subscribed, busy, reason: null | 'insecure' | 'unsupported' | 'home-screen' | 'blocked' | 'brave' | 'failed', devices: PushDevice[] | null }`; `enable()`, `disable()`, `loadDevices()`, `removeDevice(id)`, `reset()`.
- `enable()` pede a permissão primeiro (ainda dentro do gesto), registra o worker no escopo estreito, assina com a chave pública e grava; desfaz a assinatura se gravar falhar. `disable()`: servidor primeiro, depois o navegador.
- Conferência por página (com permissão concedida): troca assinatura de chave VAPID antiga; regrava aparelho conhecido (`refresh: true`); nunca assina aparelho que o servidor não conhece; **libera** (`POST /push/release` e `unsubscribe()`) a assinatura que o navegador tem quando o prop diz `subscribed: false`.
- Worker: `push` sempre mostra uma notificação (`silent` com janela do app em foco) e avisa as janelas (`adonis-inertia-notifications:shown`, com a marca); `notificationclick` fecha, pede a uma janela que visite o link pelo Inertia e, sem resposta em 500 ms, abre uma janela.
- A página fecha o push de um item quando mostra o toast dele e quando o usuário lê, arquiva ou apaga.
- `pushDeviceView(state, labels)` (`data-state` = `off | on | busy | blocked | home-screen | insecure | brave | failed`) e `otherPushDevices(devices, labels, locale, now)`; `usePush()`; o controle e a lista dentro de `<NotificationPreferences>`, abaixo da tabela, só com o push ligado.
- `receives()` e a regra de desabilitado ganham "push depende do canal no app", com o motivo `inbox_preferences_needs_inbox`.
- Chaves `inbox_push_*` (cerca de 22) nos nossos nomes.

- [ ] Testes do store (os da referência adaptados: estado por ambiente, ligar/desligar, conferência por página, liberação, aparelhos, troca de usuário, mensagens do worker).
- [ ] Testes do worker contra um `self` falso.
- [ ] Testes de UI e componente: cada estado do controle com `aria-live`; lista de outros aparelhos com "ativo há…" no fuso do provider no primeiro render; remover com desfazer na falha; interruptor de push desabilitado com o motivo; nada aparece com o push desligado; hidratação sem aviso.
- [ ] Implementar com crédito. Verificações. Commit.

### Task 7: Auxiliares de teste e documentação (X1)

**Ler:** levantamento §10.

**Files:**
- Create: `src/testing/push.ts`
- Modify: `src/testing/main.ts`, `README.md`, `CHANGELOG.md`, `NOTICE.md`, `tests/readme_mirrors.spec.ts`, `tests/types/readme/*`, `tests/build.spec.ts`
- Test: `tests/testing/push.spec.ts`

**Interfaces — Produces:** `fakePush(inbox)` (grava em vez de enviar; `recorded()`; com chaves ausentes usa um par gerado), `assertPushed(assert, fake, target, tituloOuPredicado)`, `assertNotPushed(…)`, `assertNothingPushed(assert, fake)`, `createPushSubscription(inbox, target, overrides?)`.

- [ ] Testes dos auxiliares (cada um falha quando deve).
- [ ] README: "Alertas do navegador" e "Web push" (início rápido, chaves e rotação, coluna de preferências, controle do aparelho, computadores compartilhados e a lacuna da sessão expirada, payload e `preview`, o que envia e o que não envia, tabela de navegadores, desenvolvimento local, CSP `worker-src`, `settled()` em scripts, tabela de problemas comuns), rotas, prop, "Testando push" (o `fake()` do Facteur não chega ao canal do inbox). Cada limite diz o que o desenvolvedor vê e o que fazer.
- [ ] Espelho do README verde. Verificações. Commit.

### Task 8: Kit — alertas, push e aparelhos

**Ler:** levantamento §9; `AGENTS.md` do kit; pendências herdadas da Task 8. **Antes de começar:** a resposta do autor sobre a decisão 18 da Etapa 4.

**Files (kit, `apps/web`):** `config/inbox.ts`, `start/env.ts` (só os nomes das variáveis; os valores são do autor), a migração de criação do inbox, `app/core/ui/app/notifications.tsx`, `app/users/notifications/member_invited_notification.ts`, `app/users/workflows/notify_member_invited_workflow.ts`, `app/notifications/resources/lang/{en,pt}/notifications.json`, `app/notifications/routes.ts`, codegen, stories de settings, `packages/skills/notifications/SKILL.md`; testes em `app/notifications/tests/functional/notifications/push.spec.ts` e no spec do convite.

- [ ] Config: `push` com as variáveis de ambiente, canal de preferência `push`, `team` com `channels: ['inbox', 'mail', 'push']`; `alerts: { titleCount: true, sound: true, desktopNotifications: true }` em `startNotifications()`.
- [ ] O convite pede `.push()`; specs com `fakePush`: um push por admin; nenhum pausado, com Equipe/Push desligado ou com Equipe/No app desligado.
- [ ] Log de falha do workflow com o admin e o motivo; skill com a janela de retentativa, a reexecução manual e o push.
- [ ] Textos pt e en para todas as chaves novas (lista tirada de `src/client/ui/translations.ts`); stories dos estados do controle; codegen; testes, typecheck, lint e stories do kit. Commits pequenos.

### Task 9: Validação no navegador

**Ler:** levantamento §8 inteiro e os cenários de §9. O harness roda num `git worktree` separado do kit, com portas próprias, contra o `app_test` (Postgres 5440), e não deixa nada para trás.

- [ ] Cenários A1 a A3 (título, som, notificação do sistema) e P1 a P3 (controle do aparelho, outros aparelhos, navegador compartilhado), em inglês e pt-BR onde há texto.
- [ ] P4, app fechado: serviço de push falso que confere a assinatura VAPID e decifra o corpo; worker real registrado pela página; todas as abas do app fechadas; entrega por `ServiceWorker.deliverPushMessage`; a notificação e o link conferidos; o 410 apaga o aparelho. Se a entrega com as abas fechadas ou as notificações em modo headless não funcionarem, registrar o que foi provado e o que não foi.
- [ ] Tentativa em Firefox (§8.2), registrando o resultado mesmo que negativo.
- [ ] As suítes das Etapas 1 a 4 (116 + 46) continuam passando.
- [ ] `evidence.md` em `kit-e2e/etapa5/`, com o roteiro manual de §8.3 pronto para o autor executar e a frase explícita sobre o que a parte automática não atravessa.
- [ ] Bug do pacote achado aqui é corrigido no pacote, com teste. Atualizar a linha "Estado" do `roteiro.md` com os fatos. Commit.
