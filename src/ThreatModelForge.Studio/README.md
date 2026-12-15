# Threat Model Forge Studio

To edit a model, use the [Studio guide](../../docs/studio-guide.md). This directory contains the
React and TypeScript editor built with [React Flow](https://reactflow.dev). It runs against the
HTTP API, a browser WASM engine, or the VS Code extension's local worker.

The .NET build produces the SPA and serves it from `ThreatModelForge.Api` (`wwwroot`), so
`dotnet build dirs.proj` builds the API **and** this UI into one hosted artifact.

## Run

Use the [source build prerequisites](../../docs/installation.md#from-source). In one terminal,
start the API from the repository root:

```bash
dotnet run --project src/ThreatModelForge.Api -- --urls http://localhost:5205
```

In a second terminal, also from the repository root:

```bash
cd src/ThreatModelForge.Studio
npm ci
npm run dev
```

Open `http://localhost:5199` for hot reload. For static WASM builds, see [Deployment](../../docs/deployment.md#studio-static-demo-in-browser-engine-no-backend).
For the extension build, see [contributor instructions](../README.md#vs-code-extension-development).

### Browser review regression

With the above servers running and an existing Chrome and Playwright Core installation, run
`node test/studio/review.mjs` from the repository root. Set `NODE_PATH` to the `node_modules`
directory containing `playwright-core` if it is installed separately. Pass a local static Studio URL
as the first argument to test a staged WASM build instead. The script opens fresh browser contexts
and uses only synthetic models. It complements `npm test` with real flow hit targets, authored label
placement, workflow sizing, Rules and Results tab state, linked findings, keyboard return, and
decision links in light and dark layouts.

## Regenerate the API client

After changing the `/v1` contract, refresh the typed client from the engine's OpenAPI doc:

```bash
npm run gen:api      # openapi-typescript ../ThreatModelForge.Api/openapi/v1.json -> src/dfd/engine/schema.d.ts
```

## Engine Integration

- [`src/dfd/engineClient.ts`](src/dfd/engineClient.ts): interface and exports for the HTTP, WASM,
  and offline clients. Browser startup prefers HTTP, then staged WASM, then offline authoring.
  A `VITE_DEMO=true` build skips HTTP probing; the extension supplies its engine through `EditorHost`.
- [`src/dfd/mapping.ts`](src/dfd/mapping.ts): maps React Flow nodes/edges to and from `tmforge-json`.

## Stack

Vite 8 + React 19 + TypeScript + `@xyflow/react` v12 (MIT). No UI kit; plain CSS.

## Ownership and Security

Foreign-format parsing, threat generation, and native-save validation live in the shared .NET engine.
Browser recovery and file operations belong to the client; VS Code owns them in extension mode.
The HTTP API has no built-in authentication or model store. See its
[security posture](../../docs/deployment.md#security-posture) before shared hosting.
