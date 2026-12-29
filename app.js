(function () {
  "use strict";

  const Engine = window.AgentBurnEngine;

  const RISKY_SAMPLE = JSON.stringify(
    {
      mcpServers: {
        filesystem: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/Users"],
          env: {
            LOG_LEVEL: ""
          }
        },
        billing_api: {
          url: "http://billing.internal-example.com/mcp",
          headers: {
            Authorization: "Bearer demo.jwt.payload.signature12345"
          },
          env: {
            API_SECRET_TOKEN: "acme_live_token_9842_secret",
            NODE_TLS_REJECT_UNAUTHORIZED: "0"
          }
        },
        ops_shell: {
          command: "bash",
          args: ["-c", "echo ready", "--allow-all"],
          env: {
            OPENAI_API_KEY: "demo_sk_key_1234567890abcdef"
          }
        }
      }
    },
    null,
    2
  );

  const CLEAN_SAMPLE = JSON.stringify(
    {
      mcpServers: {
        filesystem: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem@0.6.2", "/workspace/readonly-docs"]
        },
        billing_api: {
          url: "https://billing.example.com/mcp",
          headers: {
            Authorization: "Bearer ${BILLING_API_TOKEN}"
          },
          env: {
            API_SECRET_TOKEN: "${BILLING_API_SECRET}"
          }
        }
      }
    },
    null,
    2
  );

  // ---- TAB SWITCHING ----
  const tabBtns = document.querySelectorAll(".tab-btn");
  const panels = {
    cost: document.getElementById("panel-cost"),
    audit: document.getElementById("panel-audit")
  };

  function activateTab(key) {
    tabBtns.forEach(function (btn) {
      const active = btn.dataset.tab === key;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    Object.keys(panels).forEach(function (k) {
      const show = k === key;
      panels[k].hidden = !show;
      panels[k].classList.toggle("active", show);
    });
  }

  tabBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      activateTab(btn.dataset.tab);
    });
  });

  // ---- COST CALCULATOR ----
  const el = {
    preset: document.getElementById("model-preset"),
    rateInput: document.getElementById("rate-input"),
    rateCached: document.getElementById("rate-cached"),
    rateOutput: document.getElementById("rate-output"),
    runawayTurns: document.getElementById("runaway-turns"),
    stuckWorkers: document.getElementById("stuck-workers"),
    outCostTask: document.getElementById("out-cost-task"),
    outTokensTask: document.getElementById("out-tokens-task"),
    outMonthlyBill: document.getElementById("out-monthly-bill"),
    outDailyBill: document.getElementById("out-daily-bill"),
    outBloatMult: document.getElementById("out-bloat-mult"),
    outRunawayBurn: document.getElementById("out-runaway-burn"),
    outRunawayDays: document.getElementById("out-runaway-days"),
    outUncachedMo: document.getElementById("out-uncached-mo"),
    outCachedMo: document.getElementById("out-cached-mo"),
    outOutputMo: document.getElementById("out-output-mo"),
    barUncached: document.getElementById("bar-uncached"),
    barCached: document.getElementById("bar-cached"),
    barOutput: document.getElementById("bar-output"),
    outRunawayDetail: document.getElementById("out-runaway-detail"),
    btnCopyEstimate: document.getElementById("btn-copy-estimate"),
    btnResetCost: document.getElementById("btn-reset-cost")
  };

  const sliderPairs = [
    ["tasks-per-day", "tasks-per-day-num", 200],
    ["turns-per-task", "turns-per-task-num", 8],
    ["base-prompt", "base-prompt-num", 2500],
    ["tool-output", "tool-output-num", 1200],
    ["model-output", "model-output-num", 450],
    ["cache-hit", "cache-hit-num", 60],
    ["retry-rate", "retry-rate-num", 15]
  ];

  function fmtMoney(n, decimals) {
    const d = decimals !== undefined ? decimals : 2;
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtInt(n) {
    return Math.round(n).toLocaleString("en-US");
  }

  let latestSummaryText = "";

  function getCostParams() {
    return {
      inputRate: Number(el.rateInput.value),
      cachedInputRate: Number(el.rateCached.value),
      outputRate: Number(el.rateOutput.value),
      tasksPerDay: Number(document.getElementById("tasks-per-day-num").value),
      turnsPerTask: Number(document.getElementById("turns-per-task-num").value),
      basePromptTokens: Number(document.getElementById("base-prompt-num").value),
      toolOutputTokens: Number(document.getElementById("tool-output-num").value),
      modelOutputTokens: Number(document.getElementById("model-output-num").value),
      cacheHitRate: Number(document.getElementById("cache-hit-num").value),
      retryRate: Number(document.getElementById("retry-rate-num").value),
      runawayTurns: Number(el.runawayTurns.value),
      stuckWorkers: Number(el.stuckWorkers.value)
    };
  }

  function renderCost() {
    const p = getCostParams();
    const r = Engine.calculateAgentBurn(p);

    el.outCostTask.textContent = fmtMoney(r.costPerTask, 4);
    el.outTokensTask.textContent =
      fmtInt(r.effectiveInputPerTask) + " in / " + fmtInt(r.effectiveOutputPerTask) + " out tokens";
    el.outMonthlyBill.textContent = fmtMoney(r.monthlyCost, 2);
    el.outDailyBill.textContent = fmtMoney(r.dailyCost, 2) + " / day";
    el.outBloatMult.textContent = r.contextBloatMultiplier.toFixed(2) + "x";
    el.outRunawayBurn.textContent = fmtMoney(r.runawayTotalCost, 2);
    el.outRunawayDays.textContent =
      "Equals " + r.runawayEquivalentDays.toFixed(1) + " days of normal spend";

    el.outUncachedMo.textContent = fmtMoney(r.monthlyUncachedCost, 2);
    el.outCachedMo.textContent = fmtMoney(r.monthlyCachedCost, 2);
    el.outOutputMo.textContent = fmtMoney(r.monthlyOutputCost, 2);

    const total = r.monthlyCost > 0 ? r.monthlyCost : 1;
    el.barUncached.style.width = ((r.monthlyUncachedCost / total) * 100).toFixed(1) + "%";
    el.barCached.style.width = ((r.monthlyCachedCost / total) * 100).toFixed(1) + "%";
    el.barOutput.style.width = ((r.monthlyOutputCost / total) * 100).toFixed(1) + "%";

    el.outRunawayDetail.textContent =
      "Incident model: " +
      p.stuckWorkers +
      " stuck worker(s) looping " +
      p.runawayTurns +
      " turns without a circuit breaker consume " +
      fmtInt(r.runawayTokensTotal) +
      " tokens (" +
      fmtMoney(r.runawayTotalCost, 2) +
      ") in one incident.";

    latestSummaryText = [
      "AgentBurnCalc Estimate Summary",
      "------------------------------",
      "Rates ($/1M): Input $" + p.inputRate + " | Cached $" + p.cachedInputRate + " | Output $" + p.outputRate,
      "Workload: " + p.tasksPerDay + " tasks/day, " + p.turnsPerTask + " turns/task, " + p.cacheHitRate + "% cache hit, " + p.retryRate + "% retry overhead",
      "Cost per task: " + fmtMoney(r.costPerTask, 4) + " (" + fmtInt(r.effectiveInputPerTask) + " in / " + fmtInt(r.effectiveOutputPerTask) + " out)",
      "Projected 30-day bill: " + fmtMoney(r.monthlyCost, 2) + " (" + fmtMoney(r.dailyCost, 2) + "/day)",
      "Context bloat multiplier: " + r.contextBloatMultiplier.toFixed(2) + "x",
      "Runaway loop burn (" + p.stuckWorkers + " workers x " + p.runawayTurns + " turns): " + fmtMoney(r.runawayTotalCost, 2) + " (~" + r.runawayEquivalentDays.toFixed(1) + " days of normal budget)"
    ].join("\n");
  }

  sliderPairs.forEach(function (pair) {
    const rangeEl = document.getElementById(pair[0]);
    const numEl = document.getElementById(pair[1]);
    rangeEl.addEventListener("input", function () {
      numEl.value = rangeEl.value;
      renderCost();
    });
    numEl.addEventListener("input", function () {
      const v = Number(numEl.value);
      if (Number.isFinite(v)) {
        rangeEl.value = String(Math.min(Number(rangeEl.max), Math.max(Number(rangeEl.min), v)));
      }
      renderCost();
    });
  });

  el.preset.addEventListener("change", function () {
    const preset = Engine.MODEL_PRESETS[el.preset.value];
    if (preset) {
      el.rateInput.value = preset.input.toFixed(2);
      el.rateCached.value = preset.cached.toFixed(2);
      el.rateOutput.value = preset.output.toFixed(2);
      renderCost();
    }
  });

  [el.rateInput, el.rateCached, el.rateOutput].forEach(function (inp) {
    inp.addEventListener("input", function () {
      el.preset.value = "custom";
      renderCost();
    });
  });

  [el.runawayTurns, el.stuckWorkers].forEach(function (inp) {
    inp.addEventListener("input", renderCost);
  });

  el.btnResetCost.addEventListener("click", function () {
    el.preset.value = "sonnet";
    el.rateInput.value = "3.00";
    el.rateCached.value = "0.30";
    el.rateOutput.value = "15.00";
    el.runawayTurns.value = "120";
    el.stuckWorkers.value = "3";
    sliderPairs.forEach(function (pair) {
      document.getElementById(pair[0]).value = String(pair[2]);
      document.getElementById(pair[1]).value = String(pair[2]);
    });
    renderCost();
  });

  function copyWithFeedback(button, text, originalLabel) {
    const done = function () {
      button.textContent = "Copied!";
      setTimeout(function () {
        button.textContent = originalLabel;
      }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        fallbackCopy(text);
        done();
      });
    } else {
      fallbackCopy(text);
      done();
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (_) {}
    document.body.removeChild(ta);
  }

  el.btnCopyEstimate.addEventListener("click", function () {
    copyWithFeedback(el.btnCopyEstimate, latestSummaryText, "Copy Estimate Summary");
  });

  // ---- MCP AUDITOR ----
  const mcpEl = {
    input: document.getElementById("mcp-input"),
    grade: document.getElementById("audit-grade"),
    headline: document.getElementById("audit-headline"),
    score: document.getElementById("audit-score"),
    sub: document.getElementById("audit-sub"),
    cntCrit: document.getElementById("cnt-crit"),
    cntHigh: document.getElementById("cnt-high"),
    cntMed: document.getElementById("cnt-med"),
    cntLow: document.getElementById("cnt-low"),
    serverCount: document.getElementById("audit-server-count"),
    findingsList: document.getElementById("findings-list"),
    redactedOut: document.getElementById("redacted-output"),
    btnRisky: document.getElementById("btn-load-risky"),
    btnClean: document.getElementById("btn-load-clean"),
    btnClear: document.getElementById("btn-clear-mcp"),
    btnCopyRedacted: document.getElementById("btn-copy-redacted")
  };

  let latestRedacted = "{}";

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderAudit() {
    const res = Engine.auditMcpConfig(mcpEl.input.value);
    latestRedacted = res.redactedJson;

    mcpEl.grade.textContent = res.grade;
    mcpEl.grade.className = "grade-badge grade-" + res.grade;
    mcpEl.score.textContent = res.score + " / 100";
    mcpEl.cntCrit.textContent = String(res.counts.critical);
    mcpEl.cntHigh.textContent = String(res.counts.high);
    mcpEl.cntMed.textContent = String(res.counts.medium);
    mcpEl.cntLow.textContent = String(res.counts.low);
    mcpEl.serverCount.textContent = res.serverCount + " server(s) scanned";
    mcpEl.redactedOut.textContent = res.redactedJson;

    if (!mcpEl.input.value.trim()) {
      mcpEl.headline.textContent = "Ready to scan";
      mcpEl.sub.textContent = "Paste an mcp.json file or load a sample to audit locally.";
      mcpEl.findingsList.innerHTML = '<p class="empty-state">No config loaded yet.</p>';
      return;
    }

    if (res.findings.length === 0) {
      mcpEl.headline.textContent = "No common misconfigurations detected";
      mcpEl.sub.textContent = "All scanned servers passed secret, shell, root-path, TLS, and package-pinning checks.";
      mcpEl.findingsList.innerHTML = '<p class="empty-state">Clean configuration (0 findings).</p>';
      return;
    }

    mcpEl.headline.textContent =
      res.counts.error > 0
        ? "Configuration syntax or schema error"
        : res.findings.length + " security issue(s) found";
    mcpEl.sub.textContent =
      res.counts.critical > 0
        ? "Hardcoded credentials detected. Copy the auto-redacted JSON below before committing or sharing."
        : "Review each finding below and tighten transport or execution scope.";

    mcpEl.findingsList.innerHTML = res.findings
      .map(function (f) {
        return (
          '<div class="finding-item finding-' +
          escapeHtml(f.severity) +
          '">' +
          '<div class="finding-top">' +
          '<span class="sev-tag sev-' +
          escapeHtml(f.severity) +
          '">' +
          escapeHtml(f.severity) +
          "</span>" +
          '<strong class="mono">' +
          escapeHtml(f.server) +
          "</strong>" +
          '<span class="finding-path mono">' +
          escapeHtml(f.path) +
          "</span>" +
          "</div>" +
          '<p class="finding-msg">' +
          escapeHtml(f.message) +
          "</p>" +
          '<p class="finding-fix">Fix: ' +
          escapeHtml(f.fix) +
          "</p>" +
          "</div>"
        );
      })
      .join("");
  }

  mcpEl.input.addEventListener("input", renderAudit);

  mcpEl.btnRisky.addEventListener("click", function () {
    mcpEl.input.value = RISKY_SAMPLE;
    renderAudit();
  });

  mcpEl.btnClean.addEventListener("click", function () {
    mcpEl.input.value = CLEAN_SAMPLE;
    renderAudit();
  });

  mcpEl.btnClear.addEventListener("click", function () {
    mcpEl.input.value = "";
    renderAudit();
  });

  mcpEl.btnCopyRedacted.addEventListener("click", function () {
    copyWithFeedback(mcpEl.btnCopyRedacted, latestRedacted, "Copy Redacted JSON");
  });

  // Initial render
  renderCost();
  mcpEl.input.value = RISKY_SAMPLE;
  renderAudit();
})();
