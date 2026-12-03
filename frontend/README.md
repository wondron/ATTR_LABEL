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

### Run in the Background with PM2

Run these from the `frontend/` directory. PM2 is installed globally (`npm install -g pm2`).

```sh
pm2 start ecosystem.config.cjs
pm2 logs attr-label-frontend
pm2 restart attr-label-frontend
pm2 stop attr-label-frontend
```

`pm2 start` uses Node from the active Conda environment, then `node` on `PATH`, and refuses to start if neither satisfies `engines` in `package.json`. To switch Node, run `pm2 delete attr-label-frontend` and start again.

Only errors are written to PM2's default log directory. If the status is `errored`, or `online` but the page does not load, run `pm2 logs attr-label-frontend --err --lines 50 --nostream`.

Source changes are hot-reloaded; restart only after changing `vite.config.ts`, the frontend port or the backend address.

### Run in the Foreground

```sh
npm run dev
```

Both ways start only the Vite dev server on `http://127.0.0.1:5173`. Change the port with `LABEL_WEB_PORT` in `config/config.yaml`; if the port is taken, Vite exits with an error. Start the FastAPI backend separately from the repository root with `scripts/backend.sh start`. `/api` requests are proxied to the backend address in `config/config.yaml` (`LABEL_HOST` / `LABEL_PORT`, default `127.0.0.1:8577`), or to `LABEL_API_TARGET` if set. A non-empty `ENV_FILE` is used instead of `config/config.yaml`, and non-empty environment variables take precedence over the file. See the repository README for all settings.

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
