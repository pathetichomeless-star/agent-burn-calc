# AgentBurnCalc

**Live Demo:** https://pathetichomeless-star.github.io/agent-burn-calc/

A zero-dependency, 100% client-side engineering utility for AI agent harness builders. Everything executes locally in browser memory with **zero backend servers and zero network uploads**.

## Features

### 1. Multi-Turn Agent Loop Cost & Runaway Burn Calculator
- Models **quadratic context bloat** across multi-turn tool loops:
  $$\text{Total Input Tokens} = N \cdot B + \frac{N(N - 1)}{2} \cdot (D_{\text{tool}} + D_{\text{model}})$$
- Editable USD-per-1M-token pricing presets (Claude Sonnet/Opus-class, GPT-4o / Mini-class, Gemini 2.5 Pro-class, or custom rates).
- Accounts for prompt cache hit rates, retry/failure overhead, and **uncapped runaway loop incidents** across concurrent stuck workers.
- Exports a plain-text estimate summary in one click for PRs, RFCs, or budget reviews.

### 2. Offline `mcp.json` Security Auditor & Auto-Redactor
Supports both `mcpServers` (Claude Desktop, Cursor, Windsurf) and `servers` (VS Code) config schemas completely offline, scanning for six misconfiguration categories:
1. **Critical — Hardcoded secrets** in `env`, `headers`, or CLI `args` (known provider token prefixes, raw `Bearer` tokens, and sensitive key literals).
2. **High — Direct shell / destructive command exposure** (`bash`, `sh`, `powershell`, `sudo`, `--allow-all`, `--no-sandbox`, etc.).
3. **High — Over-broad filesystem root mounts** (`/`, `~`, `$HOME`, `/Users`, `/etc`, `C:\`).
4. **Medium — Unencrypted remote `http://` endpoints** (excluding localhost/127.0.0.1) or disabled TLS verification (`NODE_TLS_REJECT_UNAUTHORIZED=0`, `--insecure`).
5. **Low — Empty environment variables** and **unpinned `npx -y` packages** (floating `latest` supply-chain risk).
6. **Error — JSON syntax and schema validation** (missing `mcpServers`/`servers` or missing `command`/`url`).

Outputs an **A–F security grade** plus an **auto-redacted JSON copy** replacing literal secrets with `${ENV_VAR}` placeholders.

## Run Locally & Verify

No build step or package installation is required:

```bash
# Serve locally
python3 -m http.server 4322 --bind 127.0.0.1

# Verify core calculation and audit engine in Node.js
node -e 'const e = require("./engine.js"); console.log(e.calculateAgentBurn({ inputRate: 3, cachedInputRate: 0.3, outputRate: 15, tasksPerDay: 200, turnsPerTask: 8, basePromptTokens: 2500, toolOutputTokens: 1200, modelOutputTokens: 450, cacheHitRate: 60, retryRate: 15, runawayTurns: 120, stuckWorkers: 3 }));'
```

## Architecture

- `index.html` — Semantic static markup with embedded technical guide and FAQ
- `styles.css` — Lightweight responsive stylesheet (`tabular-nums`, zero external fonts/CDNs)
- `engine.js` — Pure, testable UMD calculation & `mcp.json` audit engine
- `app.js` — Browser UI bindings
