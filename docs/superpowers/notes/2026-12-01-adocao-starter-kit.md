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
| Uma lista por client (sino × página) | b | Aberto. O contorno do kit está marcado como temporário (kit `5012761`) |
| Contagens da prop sobrescrevem uma mudança já confirmada (geral) | b | Aberto. O `await read()` continua no README e na skill (kit `5012761`) |
| Fakes do Inertia não modelam `clientVisit` nem o timing da página inicial | b | Aberto |
| Sem estado "realtime conectado" | b | Aberto. Ver também o achado 1 abaixo |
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
   - Fica para o 2b: o pacote poderia perceber a desistência (`onReconnectFailed`) e cair para polling das contagens, junto com o estado de realtime.
2. **Reinício curto funciona.** Com 1,5 s de queda, as 4 abas voltam a assinar entre 30 e 40 ms depois de o servidor subir. Uma notificação enviada durante a queda aparece pelo refresh da reconexão em cerca de 120 ms, e a seguinte chega em tempo real.
3. **Configuração do `release-it`:**
   - O repo não tem remote, e o `release-it` exige upstream e faz push.
   - O plugin `conventional-changelog` não tem `infile`, então não escreve o `CHANGELOG.md`: a seção "Unreleased" precisa ser fechada à mão.
   - Com `feat!` no histórico, o preset angular sugeriria `1.0.0`, então a versão tem que ser passada explicitamente.
4. Os cenários 8 e 9 não tiveram rodada de controle com o pacote antigo nesta revalidação. O bug foi reproduzido na adoção, e o amostrador agora registra cada estado do DOM (MutationObserver + rAF), não só polling.

## Pendências do kit (mesma branch, antes do merge)

- Comentário e skill marcam o contorno do sino como temporário: resolvido (kit `5012761`).
- `packages/skills/migrations/SKILL.md:37` citava a migration removida: resolvido (kit `5012761`).
- Erro de `loadMore` ou de recarga invisível numa aba já carregada: resolvido (kit `6a38262`). O erro aparece embaixo da lista, com "Tentar de novo", tem i18n en/pt e a story `LoadMoreFailed`.
- O pacote foi reinjetado e o lockfile tem o novo piso do Inertia (kit `26242f4`). Nada quebrou com as Tasks 1–3.
- Realtime não voltava depois de uma queda longa: resolvido (kit `2ee1b92`, achado 1).
- O toast do pacote só leva a primeira ação para o sonner: aberto (PR separado do kit).
- Um fluxo real com `ctx.toast`: aberto (PR separado).
- "0 segundos atrás" vira "agora há pouco": aberto (PR separado).
- `UserWelcomeNotification` continua com `link: urlFor(...)` vindo do workflow. Trocar para `toRoute` mexeria no tipo dos params e no workflow, então ficou de fora. A skill já cita `toRoute`.

## Suítes (pré-0.1.0)

- Pacote: 402 testes, typecheck e build verdes.
- Kit: 306/307 (a falha é o health check de disco), typecheck, lint e 54 histórias.
- Navegador: os 10 cenários passam, mais os 2 extras da adoção e o 10c (queda de 25 s).

## Como lançar a 0.1.0

No pacote:

1. Revisar e fazer o merge de `feat/kit-adoption` em `main`.
2. Criar o repo público `github.com/filipebraida/adonis-inertia-notifications`, o mesmo de `repository`/`homepage`/`bugs` no `package.json`. Depois, `git remote add origin ...` e push de `main`.
3. Conferir que o nome está livre (`npm view adonis-inertia-notifications` dá 404), fazer `npm login` (com 2FA, se ativo) e confirmar com `npm whoami`.
4. No `CHANGELOG.md`, trocar `## Unreleased` por `## 0.1.0` e commitar. O plugin não escreve o arquivo.
5. Com a árvore limpa, rodar `pnpm test && pnpm typecheck && pnpm build` e `npm pack --dry-run`. O esperado são 74 arquivos e uns 75 kB: `build/` e os stubs, sem `tests/`, `bin/` ou `playground/`.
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

Ficam em aberto (menores, candidatos ao Plano 2b):

- Página de prefetch usada numa visita `replace` chega como "do servidor" e pode aplicar contagens antigas.
- `pageProps` como função em visitas instantâneas recebe uma cópia das props compartilhadas e pode piscar contagens antigas.
- Respostas de `refresh` das contagens fora de ordem em voltar/avançar rápido; se corrige no evento seguinte.
- Voltar no histórico para uma página de outro tenant mistura caixas. A causa é a higiene do histórico no app (`clearHistory`/`encryptHistory`).
- No kit, o "Tentar de novo" depois de uma mutação que falhou chama `loadMore`, e não repete a mutação.
- Reserva automática para polling quando o tempo real fica muito tempo em `reconnecting`.

