(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.AgentBurnEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MODEL_PRESETS = {
    sonnet: { label: "Claude Sonnet-class", input: 3.0, cached: 0.3, output: 15.0 },
    opus: { label: "Claude Opus-class", input: 15.0, cached: 1.5, output: 75.0 },
    gpt4o: { label: "GPT-4o-class", input: 2.5, cached: 1.25, output: 10.0 },
    mini: { label: "GPT-4o-mini / Flash-class", input: 0.15, cached: 0.04, output: 0.6 },
    gemini25: { label: "Gemini 2.5 Pro-class", input: 1.25, cached: 0.31, output: 10.0 }
  };

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    if (min !== undefined && n < min) return min;
    if (max !== undefined && n > max) return max;
    return n;
  }

  /**
   * Computes exact multi-turn cumulative token cost and runaway loop burn.
   * For turn k in 0..N-1: input_k = basePrompt + k * (toolOutput + modelOutput)
   * Sum_{k=0}^{N-1} input_k = N * basePrompt + (N * (N - 1) / 2) * (toolOutput + modelOutput)
   */
  function calculateAgentBurn(params) {
    const inputRate = clampNum(params.inputRate, 0, 10000, 3.0);
    const cachedInputRate = clampNum(params.cachedInputRate, 0, 10000, 0.3);
    const outputRate = clampNum(params.outputRate, 0, 10000, 15.0);
    const tasksPerDay = clampNum(params.tasksPerDay, 1, 1000000, 200);
    const turnsPerTask = Math.round(clampNum(params.turnsPerTask, 1, 500, 8));
    const basePromptTokens = clampNum(params.basePromptTokens, 0, 2000000, 2500);
    const toolOutputTokens = clampNum(params.toolOutputTokens, 0, 500000, 1200);
    const modelOutputTokens = clampNum(params.modelOutputTokens, 0, 200000, 450);
    const cacheHitRate = clampNum(params.cacheHitRate, 0, 100, 60);
    const retryRate = clampNum(params.retryRate, 0, 1000, 15);
    const runawayTurns = Math.round(clampNum(params.runawayTurns, 1, 5000, 120));
    const stuckWorkers = Math.round(clampNum(params.stuckWorkers, 1, 1000, 3));

    const growthPerTurn = toolOutputTokens + modelOutputTokens;
    const rawInputPerTask =
      turnsPerTask * basePromptTokens +
      ((turnsPerTask * (turnsPerTask - 1)) / 2) * growthPerTurn;
    const rawOutputPerTask = turnsPerTask * modelOutputTokens;

    const retryMult = 1 + retryRate / 100;
    const effectiveInputPerTask = rawInputPerTask * retryMult;
    const effectiveOutputPerTask = rawOutputPerTask * retryMult;

    const cacheFrac = cacheHitRate / 100;
    const cachedInputPerTask = effectiveInputPerTask * cacheFrac;
    const uncachedInputPerTask = effectiveInputPerTask * (1 - cacheFrac);

    const uncachedInputCostTask = (uncachedInputPerTask / 1e6) * inputRate;
    const cachedInputCostTask = (cachedInputPerTask / 1e6) * cachedInputRate;
    const outputCostTask = (effectiveOutputPerTask / 1e6) * outputRate;
    const costPerTask = uncachedInputCostTask + cachedInputCostTask + outputCostTask;

    const dailyCost = costPerTask * tasksPerDay;
    const monthlyCost = dailyCost * 30;
    const monthlyUncachedCost = uncachedInputCostTask * tasksPerDay * 30;
    const monthlyCachedCost = cachedInputCostTask * tasksPerDay * 30;
    const monthlyOutputCost = outputCostTask * tasksPerDay * 30;

    const flatInputBaseline = Math.max(1, turnsPerTask * basePromptTokens);
    const contextBloatMultiplier = rawInputPerTask / flatInputBaseline;

    // Runaway loop incident across concurrent stuck workers
    const runawayInputPerWorker =
      runawayTurns * basePromptTokens +
      ((runawayTurns * (runawayTurns - 1)) / 2) * growthPerTurn;
    const runawayOutputPerWorker = runawayTurns * modelOutputTokens;
    const runawayCached = runawayInputPerWorker * cacheFrac;
    const runawayUncached = runawayInputPerWorker * (1 - cacheFrac);
    const runawayCostPerWorker =
      (runawayUncached / 1e6) * inputRate +
      (runawayCached / 1e6) * cachedInputRate +
      (runawayOutputPerWorker / 1e6) * outputRate;
    const runawayTotalCost = runawayCostPerWorker * stuckWorkers;
    const runawayEquivalentDays = dailyCost > 0 ? runawayTotalCost / dailyCost : 0;

    return {
      rawInputPerTask,
      rawOutputPerTask,
      effectiveInputPerTask,
      effectiveOutputPerTask,
      costPerTask,
      dailyCost,
      monthlyCost,
      monthlyUncachedCost,
      monthlyCachedCost,
      monthlyOutputCost,
      contextBloatMultiplier,
      runawayCostPerWorker,
      runawayTotalCost,
      runawayEquivalentDays,
      runawayTokensTotal: (runawayInputPerWorker + runawayOutputPerWorker) * stuckWorkers
    };
  }

  // ---- MCP.JSON SECURITY AUDITOR ----

  const SECRET_VALUE_PATTERNS = [
    { name: "OpenAI-style API key prefix", re: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}/ },
    { name: "Stripe-style live/test key prefix", re: /\bsk_(?:live|test)_[A-Za-z0-9]{10,}/ },
    { name: "GitHub token prefix", re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{10,}/ },
    { name: "Slack token prefix", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
    { name: "AWS access key prefix", re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "Google API key prefix", re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
    { name: "Hardcoded Bearer token", re: /\bBearer\s+(?!\$\{|<)[A-Za-z0-9._-]{10,}/i }
  ];

  const SENSITIVE_KEY_RE = /(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key|access[_-]?key)/i;
  const PLACEHOLDER_RE = /^(\$\{[A-Za-z0-9_.-]+\}|\$[A-Z0-9_]+|<[A-Za-z0-9_.-]+>|YOUR_[A-Z0-9_]+|REPLACE_ME|changeme)$/i;

  const DANGEROUS_COMMANDS = new Set([
    "bash", "sh", "zsh", "fish", "cmd", "cmd.exe", "powershell", "pwsh", "sudo", "rm", "eval"
  ]);

  const DANGEROUS_FLAGS = [
    "--allow-all",
    "--no-sandbox",
    "--dangerously-skip-permissions",
    "--yolo",
    "--disable-security"
  ];

  const BROAD_ROOT_PATHS = new Set([
    "/", "~", "$HOME", "${HOME}", "C:\\", "C:/", "/etc", "/Users", "/root", "/home", "/*"
  ]);

  function sanitizeEnvVarName(serverName, keyName) {
    const raw = (serverName + "_" + keyName).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return raw || "MCP_SECRET";
  }

  function isPlaceholder(val) {
    if (typeof val !== "string") return false;
    const trimmed = val.trim();
    if (!trimmed) return false;
    if (PLACEHOLDER_RE.test(trimmed)) return true;
    if (/^Bearer\s+\$\{[A-Za-z0-9_.-]+\}$/i.test(trimmed)) return true;
    return false;
  }

  function detectHardcodedSecret(keyName, value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || isPlaceholder(trimmed)) return null;

    for (let i = 0; i < SECRET_VALUE_PATTERNS.length; i++) {
      if (SECRET_VALUE_PATTERNS[i].re.test(trimmed)) {
        return SECRET_VALUE_PATTERNS[i].name;
      }
    }
    if (keyName && SENSITIVE_KEY_RE.test(keyName) && trimmed.length >= 10) {
      return "Sensitive key with hardcoded literal value";
    }
    return null;
  }

  function redactStringValue(val, envVarName) {
    if (typeof val !== "string") return val;
    if (/^\s*Bearer\s+/i.test(val)) {
      return "Bearer ${" + envVarName + "}";
    }
    const eqIdx = val.indexOf("=");
    if (val.startsWith("-") && eqIdx > 0) {
      return val.slice(0, eqIdx + 1) + "${" + envVarName + "}";
    }
    return "${" + envVarName + "}";
  }

  function isNonLocalHttpUrl(str) {
    if (typeof str !== "string") return false;
    const m = str.match(/http:\/\/([^/\s:]+)/i);
    if (!m) return false;
    const host = m[1].toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
  }

  function isUnpinnedNpxPackage(arg) {
    if (typeof arg !== "string") return false;
    const s = arg.trim();
    if (!s || s.startsWith("-") || s.startsWith(".") || s.startsWith("/")) return false;
    // Scoped package: @scope/name or @scope/name@1.2.3
    if (s.startsWith("@")) {
      const slashIdx = s.indexOf("/");
      if (slashIdx === -1) return false;
      const afterSlash = s.slice(slashIdx + 1);
      if (!afterSlash) return false;
      const atIdx = afterSlash.indexOf("@");
      if (atIdx === -1) return true;
      const ver = afterSlash.slice(atIdx + 1).toLowerCase();
      return ver === "latest" || ver === "next" || ver === "";
    }
    // Unscoped package: pkg or pkg@1.2.3
    const atIdx = s.indexOf("@");
    if (atIdx === -1) return true;
    const ver = s.slice(atIdx + 1).toLowerCase();
    return ver === "latest" || ver === "next" || ver === "";
  }

  function auditMcpConfig(rawText) {
    const findings = [];
    const text = typeof rawText === "string" ? rawText.trim() : "";

    if (!text) {
      return {
        valid: false,
        score: 100,
        grade: "A",
        serverCount: 0,
        counts: { critical: 0, high: 0, medium: 0, low: 0, error: 0 },
        findings: [],
        redactedJson: "{}"
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      findings.push({
        severity: "error",
        server: "(root)",
        path: "JSON",
        message: "Invalid JSON syntax: " + err.message,
        fix: "Fix trailing commas, missing quotes, or mismatched braces so the MCP client can parse this file."
      });
      return {
        valid: false,
        score: 0,
        grade: "F",
        serverCount: 0,
        counts: { critical: 0, high: 0, medium: 0, low: 0, error: 1 },
        findings,
        redactedJson: "// Fix JSON syntax errors to generate a redacted copy."
      };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      findings.push({
        severity: "error",
        server: "(root)",
        path: "$",
        message: "Top-level config must be a JSON object.",
        fix: 'Wrap server definitions inside {"mcpServers": { ... }} or {"servers": { ... }}.'
      });
      return {
        valid: false,
        score: 0,
        grade: "F",
        serverCount: 0,
        counts: { critical: 0, high: 0, medium: 0, low: 0, error: 1 },
        findings,
        redactedJson: "// Invalid top-level JSON structure."
      };
    }

    const rootKey = parsed.mcpServers && typeof parsed.mcpServers === "object"
      ? "mcpServers"
      : (parsed.servers && typeof parsed.servers === "object" ? "servers" : null);

    if (!rootKey) {
      findings.push({
        severity: "error",
        server: "(root)",
        path: "$",
        message: 'Missing top-level "mcpServers" (Claude/Cursor) or "servers" (VS Code) object.',
        fix: 'Add an "mcpServers" or "servers" key mapping server names to their command/url configs.'
      });
      return {
        valid: false,
        score: 0,
        grade: "F",
        serverCount: 0,
        counts: { critical: 0, high: 0, medium: 0, low: 0, error: 1 },
        findings,
        redactedJson: JSON.stringify(parsed, null, 2)
      };
    }

    const redacted = JSON.parse(JSON.stringify(parsed));
    const serversObj = parsed[rootKey];
    const redactedServers = redacted[rootKey];
    const serverNames = Object.keys(serversObj);

    if (serverNames.length === 0) {
      findings.push({
        severity: "low",
        server: "(root)",
        path: rootKey,
        message: "Server list is empty.",
        fix: "Add at least one MCP server definition to audit."
      });
    }

    serverNames.forEach(function (srvName) {
      const srv = serversObj[srvName];
      const redSrv = redactedServers[srvName];
      if (!srv || typeof srv !== "object" || Array.isArray(srv)) {
        findings.push({
          severity: "error",
          server: srvName,
          path: rootKey + "." + srvName,
          message: "Server entry must be an object.",
          fix: 'Provide an object with either "command" (stdio) or "url" (HTTP/SSE).'
        });
        return;
      }

      const hasCommand = typeof srv.command === "string" && srv.command.trim().length > 0;
      const hasUrl = typeof srv.url === "string" && srv.url.trim().length > 0;
      if (!hasCommand && !hasUrl) {
        findings.push({
          severity: "error",
          server: srvName,
          path: rootKey + "." + srvName,
          message: 'Server defines neither "command" nor "url".',
          fix: 'Specify a stdio "command" or a remote HTTPS "url".'
        });
      }

      // Check command
      const cmdBase = hasCommand
        ? srv.command.trim().split(/[\\/]/).pop().toLowerCase()
        : "";

      if (hasCommand && DANGEROUS_COMMANDS.has(cmdBase)) {
        findings.push({
          severity: "high",
          server: srvName,
          path: rootKey + "." + srvName + ".command",
          message: 'Direct shell or privileged command exposed ("' + srv.command + '").',
          fix: "Wrap allowed operations in a narrowly scoped MCP tool with argument validation and human approvals instead of exposing a raw shell."
        });
      }

      // Check URL
      if (hasUrl && isNonLocalHttpUrl(srv.url)) {
        findings.push({
          severity: "medium",
          server: srvName,
          path: rootKey + "." + srvName + ".url",
          message: "Unencrypted plaintext http:// remote endpoint (" + srv.url + ").",
          fix: "Switch remote MCP endpoints to https:// so credentials and tool payloads are encrypted in transit."
        });
      }

      // Check headers
      if (srv.headers && typeof srv.headers === "object") {
        Object.keys(srv.headers).forEach(function (hKey) {
          const hVal = srv.headers[hKey];
          const reason = detectHardcodedSecret(hKey, hVal);
          if (reason) {
            const envName = sanitizeEnvVarName(srvName, hKey);
            redSrv.headers[hKey] = redactStringValue(hVal, envName);
            findings.push({
              severity: "critical",
              server: srvName,
              path: rootKey + "." + srvName + ".headers." + hKey,
              message: "Hardcoded secret in HTTP header (" + reason + ").",
              fix: 'Inject via environment variable placeholder (e.g., "${' + envName + '}") instead of storing raw tokens in mcp.json.'
            });
          }
        });
      }

      // Check env
      if (srv.env && typeof srv.env === "object") {
        Object.keys(srv.env).forEach(function (eKey) {
          const eVal = srv.env[eKey];
          if (typeof eVal === "string" && eVal.trim() === "") {
            findings.push({
              severity: "low",
              server: srvName,
              path: rootKey + "." + srvName + ".env." + eKey,
              message: 'Empty environment variable value for "' + eKey + '".',
              fix: "Remove unused empty env vars or bind them to an explicit secret placeholder."
            });
            return;
          }
          if (eKey === "NODE_TLS_REJECT_UNAUTHORIZED" && String(eVal).trim() === "0") {
            findings.push({
              severity: "medium",
              server: srvName,
              path: rootKey + "." + srvName + ".env." + eKey,
              message: "TLS certificate verification is disabled (NODE_TLS_REJECT_UNAUTHORIZED=0).",
              fix: "Remove this override and trust a proper CA certificate instead."
            });
          }
          if (typeof eVal === "string" && isNonLocalHttpUrl(eVal)) {
            findings.push({
              severity: "medium",
              server: srvName,
              path: rootKey + "." + srvName + ".env." + eKey,
              message: 'Plaintext remote http:// URL configured in env "' + eKey + '".',
              fix: "Use https:// for non-localhost endpoints."
            });
          }
          const reason = detectHardcodedSecret(eKey, eVal);
          if (reason) {
            const envName = sanitizeEnvVarName(srvName, eKey);
            redSrv.env[eKey] = redactStringValue(eVal, envName);
            findings.push({
              severity: "critical",
              server: srvName,
              path: rootKey + "." + srvName + ".env." + eKey,
              message: 'Hardcoded secret in env "' + eKey + '" (' + reason + ").",
              fix: 'Replace the literal value with "${' + envName + '}" and load the secret from your OS keychain or secret manager.'
            });
          }
        });
      }

      // Check args
      if (Array.isArray(srv.args)) {
        let checkedNpxPkg = false;
        srv.args.forEach(function (arg, idx) {
          if (typeof arg !== "string") return;
          const trimmed = arg.trim();
          const lower = trimmed.toLowerCase();

          // Secret in args (either --flag=secret or standalone secret token)
          const eqIdx = trimmed.indexOf("=");
          const argKeyHint = eqIdx > 0 ? trimmed.slice(0, eqIdx) : (idx > 0 ? String(srv.args[idx - 1]) : "");
          const argValPart = eqIdx > 0 ? trimmed.slice(eqIdx + 1) : trimmed;
          const secretReason = detectHardcodedSecret(argKeyHint, argValPart);
          if (secretReason) {
            const envName = sanitizeEnvVarName(srvName, "ARG_" + idx + "_SECRET");
            redSrv.args[idx] = redactStringValue(trimmed, envName);
            findings.push({
              severity: "critical",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: "Hardcoded secret passed via CLI argument (" + secretReason + ").",
              fix: "Pass secrets via secure environment variables rather than command-line args (args are visible in OS process listings)."
            });
          }

          // Dangerous shell or flags inside args
          if (DANGEROUS_FLAGS.indexOf(lower) !== -1) {
            findings.push({
              severity: "high",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: 'High-risk permissive flag "' + trimmed + '" bypasses safety guardrails.',
              fix: "Remove permissive bypass flags and enforce per-tool allowlists."
            });
          } else if (DANGEROUS_COMMANDS.has(lower) && idx <= 1) {
            findings.push({
              severity: "high",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: 'Shell/privileged binary "' + trimmed + '" invoked in arguments.',
              fix: "Avoid delegating execution to a general shell."
            });
          }

          // Over-broad filesystem root path
          if (BROAD_ROOT_PATHS.has(trimmed)) {
            findings.push({
              severity: "high",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: 'Over-broad filesystem root "' + trimmed + '" granted to MCP server.',
              fix: "Scope filesystem access strictly to a dedicated project directory (e.g., /workspace/project) rather than root or home."
            });
          }

          // Plaintext remote HTTP or --insecure
          if (isNonLocalHttpUrl(trimmed)) {
            findings.push({
              severity: "medium",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: "Plaintext remote http:// URL in argument (" + trimmed + ").",
              fix: "Upgrade the remote endpoint to https://."
            });
          }
          if (lower === "--insecure" || lower === "-k") {
            findings.push({
              severity: "medium",
              server: srvName,
              path: rootKey + "." + srvName + ".args[" + idx + "]",
              message: 'TLS verification disabled via "' + trimmed + '".',
              fix: "Remove insecure TLS bypass flags."
            });
          }

          // Unpinned npx package
          if (cmdBase === "npx" && !checkedNpxPkg && !trimmed.startsWith("-")) {
            checkedNpxPkg = true;
            if (isUnpinnedNpxPackage(trimmed)) {
              findings.push({
                severity: "low",
                server: srvName,
                path: rootKey + "." + srvName + ".args[" + idx + "]",
                message: 'Unpinned npx package "' + trimmed + '" pulls floating latest versions on launch.',
                fix: 'Pin an exact version (e.g., "' + trimmed + '@1.0.0") to reduce supply-chain risk.'
              });
            }
          }
        });
      }
    });

    const counts = { critical: 0, high: 0, medium: 0, low: 0, error: 0 };
    findings.forEach(function (f) {
      if (counts[f.severity] !== undefined) counts[f.severity]++;
    });

    let score = 100;
    if (counts.error > 0) {
      score = 0;
    } else {
      score -= counts.critical * 30;
      score -= counts.high * 20;
      score -= counts.medium * 10;
      score -= counts.low * 5;
      if (score < 0) score = 0;
    }

    let grade = "A";
    if (counts.error > 0 || score < 50) grade = "F";
    else if (score < 65) grade = "D";
    else if (score < 80) grade = "C";
    else if (score < 90) grade = "B";

    return {
      valid: counts.error === 0,
      score,
      grade,
      serverCount: serverNames.length,
      counts,
      findings,
      redactedJson: JSON.stringify(redacted, null, 2)
    };
  }

  return {
    MODEL_PRESETS,
    calculateAgentBurn,
    auditMcpConfig
  };
});
