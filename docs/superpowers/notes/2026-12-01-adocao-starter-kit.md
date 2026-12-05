# Adoção no starter-kit — resultado e backlog

Data: 2026-12-01. Branches:

- pacote: `feat/kit-adoption`
- kit: `feat/adonis-inertia-notifications` (sem push)

## Resultado

- O kit troca cerca de 20 arquivos feitos à mão pelo pacote, com o mesmo visual e o mesmo i18n.
- Suítes:
  - pacote: 380 testes;
  - kit: 306/307 (a falha restante é o health check de disco, por causa do ambiente);
  - Storybook: 53 histórias.
- Validação em Chromium headless sobre Postgres, Redis e Transmit, com dois usuários e duas abas cada. Os 7 cenários passaram:
  - chegada em tempo real via Redis vinda de outro processo;
  - sincronização entre abas sem contar em dobro;
  - "marcar tudo";
  - página com agrupamento, filtro, "carregar mais" e deep link;
  - toast exibido uma vez;
  - shutdown em menos de 80 ms, com um controle provando que a correção é necessária.
- O uso real encontrou 7 bugs no pacote. Todos foram corrigidos com teste:
  - nome de rota em colisão;
  - tipos frouxos em `shareInbox`/`flashToasts`;
  - url resolvida pelo nome, e não pela rota registrada;
  - queries paralelas no mesmo client (aviso do pg@9);
  - SSE aberto para visitantes;
  - prop ignorada em `router.replace`/`replaceProp`;
  - `load()` disparado antes de a prop chegar.

## Bloqueio do merge do kit

A dependência `file:` e o lockfile só resolvem nesta máquina. O caminho:

1. publicar a `0.1.0`;
2. trocar a dependência no kit para `^0.1.0` e remover `dependenciesMeta.injected`;
3. regenerar o lockfile;
4. CI verde;
5. merge.

## Backlog

Legenda: (a) corrigir antes da 0.1.0, (b) Plano 2b, (c) só documentar, (d) descartar.

Status em 2026-12-01 (pré-0.1.0). Os commits sem prefixo são do pacote; os com `kit` são da branch do kit.

| Item | Classe | Status |
|---|---|---|
| Visita client-side/histórico reidrata contagens antigas | a | Resolvido (`8928ae2`). Validado no navegador: cenários 8 e 9 |
| `transmitAdapter` preguiçoso: load falho fica inerte; fábrica que lança trava a fila | a | Resolvido (`2aa6d2d`), com testes unitários. A falha de chunk não foi simulada no navegador |
| Migration com `json` | a | Resolvido (`4edc53f`): o stub usa `jsonb`. O kit já usava `jsonb` |
| Saída do `configure` falha no Prettier | a | Resolvido em parte (`4edc53f`): o `configure` avisa para rodar o formatador. A saída continua no estilo dos codemods |
| Nomes de rota padrão `notifications.*` colidem com a página do app | a | Resolvido (`7450a86`): o padrão é `inbox.*`, e o kit mantém `as: 'inbox'` |
| `load()` espera para sempre se a página não tiver a chave da prop | a | Resolvido (`2aa6d2d`) |
| Uma lista por client (sino × página) | b | Aberto: Plano 2b. Exige reestruturar o store, com desenho próprio. O contorno do kit está marcado como temporário (kit `5012761`) |
| Contagens da prop sobrescrevem uma mudança já confirmada (geral) | b | Resolvido (`1d6eae4`): as contagens levam `at` e o cliente só avança. O kit tirou o `await read()` (kit `3968250`, `3775ca4`). Validado no navegador: cenário 11 |
| Fakes do Inertia não modelam `clientVisit` nem o timing da página inicial | b | Aberto |
| Sem estado "realtime conectado" | b | Resolvido (`ac476cb`): `RealtimeAdapter.onStatus` e polling das contagens enquanto cai (`fallbackPoll`, 30 s). Validado no navegador: cenário 12 |
| Reconexão após restart não testada | b | Testado no Playwright (cenário 10). Achou o bug do achado 1, corrigido no kit |
| `send()` de processo curto: publish fire-and-forget | c (+b) | Documentado (`9ef94d9`). PR upstream continua em aberto |
| Multi-node: Redis obrigatório atrás de load balancer | c | Documentado (`9ef94d9`) |
| Migration publicada em `database/migrations` | c | Documentado (`9ef94d9`) |
| `dependenciesMeta.injected` para desenvolver contra um checkout local | c | Documentado no CONTRIBUTING (`9ef94d9`) |
| `config/inbox.ts` com muitos comentários | d | Descartado |
| Vite com pre-bundle velho após reinjetar | d/c | Continua na skill (kit `5012761`) enquanto a dependência for `file:`. Sai no lançamento |

## Achados da revalidação (Task 5)

1. **O cliente do Transmit desiste de reconectar.** O padrão é `maxReconnectAttempts: 5`, uma tentativa a cada 3 s. Depois de uns 15 s fora do ar, ele fecha o `EventSource` de vez. Como uma aba Inertia nunca recarrega, ela ficava sem realtime até um F5. Reproduzido com 25 s de queda: nenhuma aba voltou a assinar.
   - A opção é do cliente Transmit que o app cria, então a correção fica no kit (`2ee1b92`, `maxReconnectAttempts: Number.POSITIVE_INFINITY` em `use_transmit.ts`).
   - O README do pacote passou a recomendar a mesma opção (`224cec0`).
   - Depois da correção, as abas voltam a assinar uns 300 ms depois de o servidor subir.
   - Resolvido depois (`ac476cb`): enquanto o tempo real está fora, o pacote faz polling das contagens. Cobre também o stream fechado por erro HTTP (cenário 12).
2. **Reinício curto funciona.** Com 1,5 s de queda, as 4 abas voltam a assinar entre 30 e 40 ms depois de o servidor subir. Uma notificação enviada durante a queda aparece pelo refresh da reconexão em cerca de 120 ms, e a seguinte chega em tempo real.
3. **Configuração do `release-it`:**
   - O repo não tem remote, e o `release-it` exige upstream e faz push.
   - O plugin `conventional-changelog` não tem `infile`, então não escreve o `CHANGELOG.md`: a entrada da versão é escrita à mão.
   - Com `feat!` no histórico, o preset angular sugeriria `1.0.0`, então a versão tem que ser passada explicitamente.
4. Os cenários 8 e 9 não tiveram rodada de controle com o pacote antigo nesta revalidação. O bug foi reproduzido na adoção, e o amostrador agora registra cada estado do DOM (MutationObserver + rAF), não só polling.

## Pendências do kit (mesma branch, antes do merge)

- Comentário e skill marcam o contorno do sino como temporário: resolvido (kit `5012761`).
- `packages/skills/migrations/SKILL.md:37` citava a migration removida: resolvido (kit `5012761`).
- Erro de `loadMore` ou de recarga invisível numa aba já carregada: resolvido (kit `6a38262`). O erro aparece embaixo da lista, com "Tentar de novo", tem i18n en/pt e a story `LoadMoreFailed`.
- O pacote foi reinjetado e o lockfile tem o novo piso do Inertia (kit `26242f4`). Nada quebrou com as Tasks 1–3.
- Realtime não voltava depois de uma queda longa: resolvido (kit `2ee1b92`, achado 1).
- O toast do pacote só leva a primeira ação para o sonner: resolvido (kit `bfcf52e`). A segunda vira o botão `cancel`. O sonner mostra no máximo dois botões.
- Um fluxo real com `ctx.toast`: aberto (PR separado).
- "0 segundos atrás" vira "agora há pouco": resolvido (kit `f6561e8`). Abaixo de 10 s, en e pt, com teste unitário do formatador.
- `UserWelcomeNotification` continua com `link: urlFor(...)` vindo do workflow. Trocar para `toRoute` mexeria no tipo dos params e no workflow, então ficou de fora. A skill já cita `toRoute`.

## Suítes (pré-0.1.0, depois do adendo)

- Pacote: 411 testes em SQLite e os mesmos 411 em Postgres (`pnpm test:pg`). Typecheck e build verdes. `npm pack --dry-run`: 74 arquivos, 75,7 kB.
- Kit: 309/310 (a falha é o health check de disco), typecheck, lint e 55 histórias.
- Navegador: os 12 cenários passam, mais os 2 extras da adoção e o 10c (queda de 25 s).

## Como lançar a 0.1.0

No pacote:

1. Revisar e fazer o merge de `feat/kit-adoption` em `main`.
2. Criar o repo público `github.com/filipebraida/adonis-inertia-notifications`, o mesmo de `repository`/`homepage`/`bugs` no `package.json`. Depois, `git remote add origin ...` e push de `main`.
3. Conferir que o nome está livre (`npm view adonis-inertia-notifications` dá 404), fazer `npm login` (com 2FA, se ativo) e confirmar com `npm whoami`.
4. Criar o `CHANGELOG.md` com uma entrada curta, `## 0.1.0` (primeira versão), e commitar. O arquivo antigo, só com "Unreleased", foi removido na revisão da documentação (05/12/2026); o plugin não escreve o arquivo.
5. Com a árvore limpa, rodar `pnpm test && pnpm test:pg && pnpm typecheck && pnpm build` e `npm pack --dry-run`. O `test:pg` precisa de um Postgres (variáveis `PG_*`). O esperado são 74 arquivos e uns 75 kB: `build/` e os stubs, sem `tests/`, `bin/` ou `playground/`.
6. Exportar `GITHUB_TOKEN` para a release no GitHub (sem ele, o `release-it` abre o formulário no navegador).
7. Rodar `pnpm release 0.1.0`, com a versão explícita. Ele faz o bump, o commit `chore(release): 0.1.0`, a tag `v0.1.0`, o push, o `npm publish` (público) e a release no GitHub.
8. Conferir com `npm view adonis-inertia-notifications version`, que deve dar `0.1.0`.

No kit:

1. Em `apps/web/package.json`, trocar para `"adonis-inertia-notifications": "^0.1.0"` e remover o bloco `dependenciesMeta`.
2. Rodar `pnpm install` para regenerar o `pnpm-lock.yaml`, agora com o tarball do registry. Depois, apagar `apps/web/node_modules/.vite` e o cache do Storybook uma última vez.
3. Na skill `notifications`, remover a gotcha de Vite/`file:` e a menção ao checkout local do README.
4. Rodar `pnpm ace codegen`, `pnpm typecheck && pnpm lint`, `pnpm test` e `pnpm test:stories`. Commitar como `chore(deps): adonis-inertia-notifications 0.1.0`.
5. Fazer push da branch, abrir o PR, esperar a CI verde e fazer o merge.

## Revisão final do pré-0.1.0 (2026-12-01)

Corrigido depois da revisão independente:

- **`toRoute()` em comandos e workers** (pacote `357d34a`). Só o servidor HTTP faz o commit das rotas, e fora dele a chamada falhava com "Cannot lookup route". Agora as rotas são commitadas sob demanda. O teste roda sem `router.commit()`.
- **Loader do Transmit no kit** (`d9b406e`). Uma falha de download ficava guardada como promise rejeitada, e as novas tentativas do pacote recebiam a mesma rejeição. Agora a falha é esquecida. Não tem teste automatizado, porque o kit não tem harness de teste unitário para hooks do cliente.
- **Texto sobre reconexão** (README do pacote, comentário e skill do kit). Reconectar para sempre cobre servidor inacessível. Um erro HTTP de proxy (502/503 num deploy) fecha o stream de vez, e o navegador não tenta de novo. A recomendação é usar `poll` como reserva.

O que ficou em aberto nessa revisão foi resolvido no adendo (abaixo), menos o histórico entre tenants.

## Adendo: problemas conhecidos corrigidos (2026-12-01)

Pacote:

- **Contagens com hora do servidor** (`1d6eae4`, breaking no fio). `InboxCounts` passa a ser `{ unread, unseen, at }`. O cliente guarda a mais nova e descarta as mais velhas, venham de onde vierem. Isso resolve:
  - a corrida entre visita e mutação: não é mais preciso esperar o `read()` antes de navegar;
  - a página de prefetch usada num `replace`;
  - `pageProps` como função em visitas instantâneas;
  - respostas de `refresh` fora de ordem.
  - Também corrigido ali: uma ação que falha não devolve um item apagado em outro lugar nesse meio-tempo.
- **Polling enquanto o tempo real cai** (`ac476cb`). `RealtimeAdapter.onStatus` e a opção `fallbackPoll` (30 s por padrão; `false` desliga).
- **Suíte em Postgres** (`08b0767`). `pnpm test:pg` e um job no CI.
- `toRoute()` em comandos e workers (`357d34a`, da revisão final).

Kit (branch `feat/adonis-inertia-notifications`):

- `4b54c9e`: fixtures das histórias e specs com `at`.
- `3968250`: o sino e a página abrem a notificação sem esperar o `read()`. O popover fecha no clique.
- `c87401e`: "Tentar de novo" recarrega a aba atual (`load(slice)`). Um "carregar mais" que falhou continua oferecendo "carregar mais". Nova história `ChangeFailed`.
- `bfcf52e`: a segunda ação do toast vira o `cancel` do sonner.
- `f6561e8`: "agora há pouco" abaixo de 10 s (en e pt), também no "último uso" dos tokens.
- `3775ca4`: a skill troca a gotcha do `await read()` por uma linha sobre `at` e cita o `fallbackPoll`.

Validação no navegador (build de produção, Postgres, Redis, Chromium headless), os 12 cenários passam:

- **11a, corrida sem atraso.** O clique no sino dispara o POST de leitura e a visita no mesmo milissegundo. A prop da página chegou antes da resposta do POST, com a contagem antiga, e foi descartada porque o `at` dela era mais velho. O DOM só mostrou o valor novo.
- **11b, POST atrasado 400 ms.** A prop da página chega primeiro, e o servidor leu as contagens antes da gravação. O valor antigo aparece por uns 370 ms. Quando o POST responde, o valor novo entra e não volta mais. Isso é esperado: a prop é a leitura mais recente que o servidor tinha.
- **12a, stream respondido com 503 desde o início.** O Transmit emite `disconnected` e `reconnecting` também para erro HTTP, então o pacote vê a queda. O navegador não tenta de novo. O polling buscou as contagens 30,0 s depois da queda, e o sino andou 26 s depois do envio, sem tempo real.
- **12b, deploy com abas abertas.** O servidor reinicia e o proxy responde 503. As abas do usuário perdem o tempo real de vez, e o sino andou 24 s depois do envio, pelo polling. As abas de controle, sem o 503, voltaram e receberam em tempo real em 7 ms.

Ficam em aberto, com motivo:

- **Uma lista por tela** (sino × página): Plano 2b. Exige reestruturar o store, com desenho próprio.
- **Componentes prontos** (sino e página no pacote): é funcionalidade nova, fora do escopo da 0.1.0.
- **Histórico entre tenants**: voltar no histórico para uma página de outro tenant mistura caixas. É higiene de histórico do app (`clearHistory`/`encryptHistory`), não do pacote.
- Fakes do Inertia sem `clientVisit` nem o timing da página inicial: continua no 2b.
- Um fluxo real com `ctx.toast` no kit: continua para um PR separado.

## Revisão independente da rodada de correções (2026-12-01)

Suítes: pacote com 419 testes em SQLite e 419 em Postgres; kit com 309/310 (a falha é o health check de disco, do ambiente); 55 histórias.

Corrigido depois da revisão:

- **Contagens de um envio dentro de transação** (pacote `803fcfc`). Elas eram lidas e carimbadas antes do commit. Em Postgres, uma leitura feita entre o carimbo e o commit ganhava delas e escondia a chegada no sino. Agora são lidas depois do commit. Num savepoint continuam lidas dentro da transação, e isso está documentado.
- **As duas contagens saem de uma única consulta**, do mesmo instante do banco.
- **Mensagem guardada durante um carregamento** não desfaz mais um palpite otimista feito depois dela.
- **`fallbackPoll`** segue as regras do `poll`: `0`, `false` e `null` desligam, e um valor inválido falha na inicialização.
- **Cliente do Transmit que nunca carrega** passa a ser reportado como "caído", e o polling de reserva entra.
- **Reset do Postgres nos testes** se recusa a rodar num banco cujo nome não termine em `_test`.
- **Kit: um único "Tentar de novo"**, que repete o que falhou. Depois de um "carregar mais" que falhou ele pede a página seguinte de novo, sem descartar as páginas já mostradas.

Em aberto, por decisão registrada:

- Lista por tela (sino × página): reestrutura o store; desenho próprio no Plano 2b. O contorno do kit continua.
- Componentes prontos: funcionalidade, Plano 2b.
- Histórico entre tenants: depende de o app limpar o histórico ao trocar de tenant.
- Relógios dessincronizados entre servidores: limitado ao tamanho do desvio e documentado (NTP). Usar o relógio do banco fica como melhoria.
- Página renderizada antes de o servidor gravar uma leitura pode mostrar a contagem anterior por um instante, até a resposta da leitura (cerca de 370 ms no teste com atraso forçado). Documentado.
- Durante uma queda, o contador pode atrasar até 30 s (o intervalo do polling de reserva).
- Os testes de polling usam timers reais com intervalos curtos; podem oscilar no CI do Windows.
- Cada visita agora re-renderiza quem usa `useNotifications`, porque o carimbo muda. É custo, não defeito.

