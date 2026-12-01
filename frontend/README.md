# frontend

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VS Code](https://code.visualstudio.com/) + [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Recommended Browser Setup

- Chromium-based browsers (Chrome, Edge, Brave, etc.):
  - [Vue.js devtools](https://chromewebstore.google.com/detail/vuejs-devtools/nhdogjmejiglipccpnnnanhbledajbpd)
  - [Turn on Custom Object Formatter in Chrome DevTools](http://bit.ly/object-formatters)
- Firefox:
  - [Vue.js devtools](https://addons.mozilla.org/en-US/firefox/addon/vue-js-devtools/)
  - [Turn on Custom Object Formatter in Firefox DevTools](https://fxdx.dev/firefox-devtools-custom-object-formatters/)

## Type Support for `.vue` Imports in TS

TypeScript cannot handle type information for `.vue` imports by default, so we replace the `tsc` CLI with `vue-tsc` for type checking. In editors, we need [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) to make the TypeScript language service aware of `.vue` types.

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

```sh
npm install
```

### Compile and Hot-Reload for Development

Run this from the `frontend/` directory (from the repository root: `cd frontend && npm run dev`).

```sh
npm run dev
```

This single command starts both the Vite dev server on `http://127.0.0.1:5173` and the FastAPI backend (`python -m backend`, default `127.0.0.1:8577`). Open port 5173 in the browser to annotate; `/api` requests are proxied to the backend address and port that `dev.mjs` starts it on (`LABEL_HOST` / `LABEL_PORT`). It reads `config/config.yaml` (copy the template `config/config.example.yaml` and do not commit the local file) for the data directory (`LABEL_DATA_DIR`, default `10-temp_label`), port, and Python settings. Python defaults to the current environment (`python` on Windows, `python3` elsewhere); `PYTHON_BIN` is an optional override. You do not need to set `CONDA_*` to start. A non-empty `ENV_FILE` must point to a readable YAML file and is used instead of `config/config.yaml`; if neither is present, code defaults apply. The example file is a template only and is not read at runtime. You can also pass a data directory after `--`, for example `npm run dev -- sample-data` or an absolute path; like `LABEL_DATA_DIR`, a relative path is resolved from the repository root, not from `frontend/`.

### Type-Check, Compile and Minify for Production

```sh
npm run build
```

### Run Unit Tests with [Vitest](https://vitest.dev/)

```sh
npm run test:unit
```

### Lint with [ESLint](https://eslint.org/)

```sh
npm run lint
```
