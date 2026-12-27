# The documentation site

A [VitePress](https://vitepress.dev) site made from the pages in `../docs`.
The home page runs the package's own components, so build the package first:

```sh
npm install && npm run compile   # in the repository's root
cd site
npm install
npx playwright install chromium  # once, for the tests
npm run dev
```

`npm run build` writes the site to `.vitepress/dist`, and `npm test` checks
that build: links and headings, colours and contrast, the React and Vue
switch, phones, the demo, and what agents read (`llms.txt` and the `.md` of
each page, which only the build writes). A push to `main` publishes it
(`.github/workflows/docs.yml`).

## Where things are

| Path                   | What it is                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `../docs/`             | The pages, a folder per group of the menu. `index.md` is the home                                                                  |
| `.vitepress/config.ts` | The name, the address, the menus and the footer                                                                                    |
| `.vitepress/theme/`    | The look, the home's layout and the React and Vue switch                                                                           |
| `.vitepress/plugins/`  | Headings with GitHub's anchors, links to files outside `docs/`, the React and Vue blocks, `llms.txt` and the Markdown of each page |
| `demo/`                | The demo of the home: `Demo.vue`, and the server it talks to, in memory                                                            |

## Use it for another package

Nothing in `theme/` or `plugins/` is about this package. Copy `site/`, then
change `config.ts`, `package.json`, `docs/index.md`, `demo/` and the names in
`tests/`, and copy `.github/workflows/docs.yml`. The layout
asks two things of `demo/Demo.vue`: to render, and to expose `run()`, which
the button calls. A package without React and Vue pairs needs no change: the
switch shows only on pages that have one.
