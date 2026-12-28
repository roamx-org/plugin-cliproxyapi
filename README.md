# CLIProxyAPI

A model provider for a CLIProxyAPI gateway: discovers its models, reads their limits and capabilities, and fills in names, prices and thinking levels from models.dev.

A port of [pi-cliproxyapi-provider](https://github.com/0xRichardH/pi-cliproxyapi-provider) 0.17.6 (MIT) to Pi Roam.
`upstream/` holds its discovery, matching and capability code, nearly unchanged, with its license.

## Use it

1. In a place's Settings, **+ New → Model provider → CLIProxyAPI** (Global: every session has it).
2. Enter the gateway's address (`http://localhost:8317/v1`; `/v1` is added to a host alone) and its API key. A gateway
   without keys takes any.
3. Choose **Make**. Its models are in the model picker once the gateway answered.

Only a person can make one or sign in; the address is reached from the machine Pi Roam's server and its sessions run on.

## What it does

- **Models** come from `GET /v1/models`, their capabilities from `/v1/models?client_version=pi`, their limits from
  `/v1beta/models`; names, prices and the rest from models.dev. They are checked every four hours while in use, after
  each change of the settings, and by **Refresh models**. A failed check keeps the last ones, over a restart too.
- **APIs:** Codex GPT models (`gpt-5.3-codex` and later) use Responses, Claude models Anthropic Messages, everything
  else Chat Completions.
- **The key** is kept in Secrets and sent only to the address it was given for. After a change of the address, sign in
  again.

## Choose the models offered

**Offered models** in its Settings opens a checklist of everything the gateway lists. Tick the ones people and agents
may choose, then **Save**; nothing ticked (**All models**) offers all of them, also those the gateway adds later.

This is stricter than pi's `/scoped-models`, which only narrows Ctrl+P: a model left out is gone from every picker, and
a session using it gets no answers until another is chosen. For another selection in one project, make a second gateway
in that project.

## Settings

For its Admins (whoever made it). The first two are switches, the others are under **Advanced settings** as JSON.

| Setting | What it does |
| --- | --- |
| Use models.dev (`modelsDev`) | Off: only what the gateway says |
| Full context for Codex GPT models (`contextWindow`) | Off: pi's conservative windows (272,000 for most) |
| `headers` | Sent with every request. Shown to every Admin: no secrets. `Authorization` and `x-api-key` are the key's |
| `modelAliases` | The models.dev entry of a model it doesn't recognize: `{ "my-opus": "anthropic/claude-opus-5-6" }` |
| `metadataFallbackProvider` | The models.dev provider asked last (`"openrouter"`); `null`: none |
| `modelOverrides` | `{ "<model>": { "reasoning", "contextWindow", "maxTokens" } }` |
| `grammarToolModels` | Responses models that take grammar-constrained tools |

## Different from the pi extension

- Settings live in Pi Roam: no `config.json`, `CLIPROXYAPI_*` variables or `/cliproxyapi` commands. Several gateways can
  live side by side, each shared through its place; a project's own settings are a gateway made in that project.
- No key commands (`!op read …`): the key is typed once and kept in Secrets.
- No bundled models.dev snapshot (8 MB): a first check without models.dev lists the models with plain defaults, and
  tries it again after 15 minutes.
- No tokens-per-second notice: it replaced the process's `fetch`, which a session's worker shares with other plugins.
- `authRequired` and `authHeader` are gone: the key is always sent, as `Authorization: Bearer` too.

## Develop

```sh
npm install --ignore-scripts
npm run format && npm run check
npm test            # the server, a real session, the requests
npm run test:page   # the make form, in Chromium (CHROMIUM_BIN names one it doesn't find)
```

After an edit, apply it: **Apply** on the Plugins page.
