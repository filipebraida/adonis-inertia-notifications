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

| Item | Classe | Ação |
|---|---|---|
| Visita client-side/histórico reidrata contagens antigas (reproduzido: `markAllRead` → `replace` → badge volta) | a | Contagens só de páginas vindas do servidor (inicial, `success`); em `clientVisit`/histórico, ignorar prop idêntica e chamar `refresh({ list: false })` após navegar no histórico; testes |
| `transmitAdapter` preguiçoso: load falho fica inerte; fábrica que lança síncrono trava a fila | a | `Promise.resolve().then(...)`, reset do `loading` na falha, `schedule` nunca deixa `tail` rejeitado; testes |
| Migration com `json` | a | Stub com `jsonb`; rodar a suíte em SQLite |
| Saída do `configure` falha no Prettier | a | Vírgulas finais e newline nos stubs/codemods; teste de snapshot |
| Nomes de rota padrão `notifications.*` colidem com a página do app | a | Padrão vira `inbox.*` (alinha com config/prop/comando); manter `as` |
| `load()` espera para sempre se a página não tiver a chave da prop | a | Liberar a espera num evento de página sem a chave; uma linha no README |
| Uma lista por client (sino × página) | b | Lista por view/filtro; o contorno do kit fica, marcado como temporário |
| Contagens da prop sobrescrevem uma mudança já confirmada (geral) | b | Versão/timestamp nas contagens; até lá, README: `await read()` antes do visit |
| Fakes do Inertia não modelam `clientVisit` nem o timing da página inicial | b | Testes de integração com o router real do `@inertiajs/core` em happy-dom |
| Sem estado "realtime conectado" | b | `realtime: 'idle' \| 'connecting' \| 'connected' \| 'error'` no hook |
| Reconexão após restart não testada | b | Teste no Playwright |
| `send()` de processo curto: o publish no Redis do Transmit é fire-and-forget | c (+b) | Documentar (encerramento gracioso; `process.exit` abrupto perde o evento); avaliar PR upstream |
| Multi-node: Redis obrigatório atrás de load balancer | c | README |
| Migration publicada em `database/migrations` | c | README: apps modulares podem mover |
| `dependenciesMeta.injected` para desenvolver contra um checkout local | c | CONTRIBUTING |
| `config/inbox.ts` com muitos comentários | d | Convenção do Adonis |
| Vite com pre-bundle velho após reinjetar | d/c | Some com a dependência do registry; remover a gotcha da skill do kit |

## Pendências do kit (mesma branch, antes do merge)

- O comentário e a skill devem marcar o contorno do sino como temporário.
- `packages/skills/migrations/SKILL.md:37` ainda cita a migration removida.
- O toast do pacote só leva a primeira ação para o sonner. Documentar isso ou mapear a segunda ação para `cancel`.
- Erro de `loadMore` invisível numa aba já carregada.
- Um fluxo real com `ctx.toast` (PR separado).
- "0 segundos atrás" vira "agora há pouco".
