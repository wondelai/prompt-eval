import type {
  BuildEvalReport,
  CostReport,
  HillclimbReport,
  LatencyReport,
  OutputFormat,
  PromptAuditReport,
  Severity,
} from './types.js';

export type AnyPromptEvalReport =
  | PromptAuditReport
  | CostReport
  | LatencyReport
  | BuildEvalReport
  | HillclimbReport;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sevBadge(sev: Severity): string {
  if (sev === 'critical') {
    return '[CRIT]';
  }
  if (sev === 'warning') {
    return '[WARN]';
  }
  return '[INFO]';
}

function renderAuditTerminal(r: PromptAuditReport): string {
  const isPl = r.lang === 'pl';
  const lines: Array<string> = [
    `prompt-eval v${r.version} — ${isPl ? 'Audyt promptów aplikacji' : 'Application Prompt Audit'}`,
    `${isPl ? 'Wynik' : 'Score'}: ${r.score}/100  |  ${isPl ? 'Pliki' : 'Files'}: ${r.scannedFiles}  |  SDK: ${r.sdkCallCount}  |  ~${r.totalEstimatedTokens} tok (${isPl ? 'marnowane' : 'waste'}: ~${r.estimatedWastedTokens} tok)`,
    '',
  ];

  if (r.findings.length === 0) {
    lines.push(
      isPl
        ? '✓ Brak wykrytych problemów w przeskanowanych promptach i wywołaniach SDK.'
        : '✓ No prompt hygiene issues detected across scanned prompts and SDK calls.',
    );
  } else {
    for (const f of r.findings) {
      lines.push(
        `${sevBadge(f.severity)} ${f.id}  ${f.filePath}:${f.line} — ${f.title}`,
        `       ${f.detail}`,
        `       ${isPl ? 'Naprawa' : 'Fix'}: ${f.fix}`,
      );
    }
  }

  if (r.diffs.length > 0) {
    lines.push('', isPl ? '--- Proponowany unified diff (tylko odczyt) ---' : '--- Proposed unified diff (read-only) ---');
    for (const d of r.diffs) {
      lines.push(`# ${d.filePath} (${d.tokensBefore} -> ${d.tokensAfter} tok)`, d.unifiedDiff, '');
    }
  }

  if (r.deepCritique) {
    lines.push(
      '',
      `--- Deep critique (${r.deepCritique.provider}) ---`,
      r.deepCritique.summary,
    );
  }

  lines.push(
    '',
    isPl
      ? 'Repo harness (AGENTS.md, hooks, MCP, 6 stacji)? Użyj: npx harness-audit'
      : 'Coding-agent repo harness (AGENTS.md, hooks, MCP, 6 stations)? Run: npx harness-audit',
  );
  return `${lines.join('\n')}\n`;
}

function renderCostTerminal(r: CostReport): string {
  const isPl = r.lang === 'pl';
  const lines: Array<string> = [
    `prompt-eval v${r.version} — ${isPl ? 'Optymalizacja kosztów LLM API' : 'LLM API Cost Optimizer'}`,
    `${isPl ? 'Pliki' : 'Files'}: ${r.scannedFiles}  |  SDK: ${r.sdkCallCount}  |  ${r.callsPerDay}/day  |  ~${r.avgPromptTokens} in / ~${r.avgOutputTokens} out tok  |  ${isPl ? 'Szac. oszczędność' : 'Est. savings'}: -${r.estimatedSavingsPct}%`,
    '',
  ];

  for (const f of r.findings) {
    lines.push(`${sevBadge(f.severity)} ${f.id}  ${f.filePath}:${f.line} (-${f.estimatedSavingsPct}%) — ${f.title}`, `       ${f.fix}`);
  }

  lines.push(
    '',
    isPl
      ? 'Model                      | Tier     | $/1k (przed) | $/1k (po)  | $/mies (przed -> po)'
      : 'Model                      | Tier     | $/1k (base)  | $/1k (opt) | $/mo (base -> opt)',
    '---------------------------+----------+--------------+------------+---------------------',
  );
  for (const p of r.projections) {
    const modelCol = p.model.padEnd(26);
    const tierCol = p.tier.padEnd(8);
    const base1k = `$${p.baselinePer1kUsd.toFixed(4)}`.padEnd(12);
    const opt1k = `$${p.optimizedPer1kUsd.toFixed(4)}`.padEnd(10);
    lines.push(
      `${modelCol} | ${tierCol} | ${base1k} | ${opt1k} | $${p.monthlyBaselineUsd.toFixed(2)} -> $${p.monthlyOptimizedUsd.toFixed(2)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderLatencyTerminal(r: LatencyReport): string {
  const isPl = r.lang === 'pl';
  const lines: Array<string> = [
    `prompt-eval v${r.version} — ${isPl ? 'Analiza opóźnień TTFT & p95' : 'TTFT & p95 Latency Analyzer'}`,
    `TTFT: ${r.estimatedBaselineTtftMs}ms -> ${r.estimatedOptimizedTtftMs}ms  |  p95: ${r.estimatedBaselineP95Ms}ms -> ${r.estimatedOptimizedP95Ms}ms`,
    '',
  ];

  if (r.findings.length === 0) {
    lines.push(
      isPl
        ? '✓ Brak wykrytych wodospadów sekwencyjnych ani blokujących wywołań.'
        : '✓ No sequential waterfalls or blocking user-facing calls detected.',
    );
  } else {
    for (const f of r.findings) {
      lines.push(`${sevBadge(f.severity)} ${f.id}  ${f.filePath}:${f.line} (-${f.estimatedMsSaved}ms) — ${f.title}`, `       ${f.fix}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function renderBuildEvalTerminal(r: BuildEvalReport): string {
  const isPl = r.lang === 'pl';
  const modeLabel = r.writeMode
    ? isPl ? 'ZAPISANO' : 'WRITTEN'
    : isPl ? 'PODGLĄD (dodaj --write aby zapisać)' : 'DRY-RUN (pass --write to scaffold)';
  const lines: Array<string> = [
    `prompt-eval v${r.version} — build-eval [${modeLabel}]`,
    `${isPl ? 'Zestaw' : 'Dataset'}: ${r.totalCases} cases (${r.trainCases} train 70% / ${r.testCases} held-out test 30%)  |  ${isPl ? 'Katalog' : 'Out'}: ${r.outDir}`,
    '',
  ];
  for (const file of r.files) {
    const state = file.written
      ? '[written]'
      : file.skippedReason
        ? `[skipped: ${file.skippedReason}]`
        : '[preview]';
    lines.push(`  ${state.padEnd(14)} ${file.relativePath} (${file.content.length} bytes)`);
  }
  lines.push('', isPl ? 'Następne kroki:' : 'Next commands:');
  for (const cmd of r.nextCommands) {
    lines.push(`  $ ${cmd}`);
  }
  return `${lines.join('\n')}\n`;
}

function renderHillclimbTerminal(r: HillclimbReport): string {
  const isPl = r.lang === 'pl';
  const lines: Array<string> = [
    `prompt-eval v${r.version} — hillclimb [${r.status.toUpperCase()}]`,
    r.reason,
    '',
    `Baseline : train ${r.baseline.trainScore}% | held-out test ${r.baseline.testScore}% | headroom ${r.baseline.headroomPct}% | p95 ${r.baseline.p95LatencyMs}ms | $${r.baseline.estimatedPer1kUsd}/1k`,
  ];
  if (r.candidate) {
    lines.push(
      `Candidate: train ${r.candidate.trainScore}% (${r.delta.trainScorePct >= 0 ? '+' : ''}${r.delta.trainScorePct}%) | held-out test ${r.candidate.testScore}% (${r.delta.testScorePct >= 0 ? '+' : ''}${r.delta.testScorePct}%) | p95 ${r.candidate.p95LatencyMs}ms (${r.delta.p95LatencyMs >= 0 ? '+' : ''}${r.delta.p95LatencyMs}ms) | $${r.candidate.estimatedPer1kUsd}/1k`,
    );
  }
  lines.push(
    '',
    isPl ? 'Autonomiczna pętla jedn zmiennej (agy / claude / codex):' : 'Autonomous single-variable loop (agy / claude / codex):',
    `  [agy]    ${r.autonomousCommands.agy}`,
    `  [claude] ${r.autonomousCommands.claude}`,
    `  [codex]  ${r.autonomousCommands.codex}`,
  );
  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: AnyPromptEvalReport): string {
  if (report.command === 'audit') {
    const rows = report.findings
      .map((f) => `| ${f.severity} | \`${f.id}\` | \`${f.filePath}:${f.line}\` | ${f.title} | ${f.fix} |`)
      .join('\n');
    const diffs = report.diffs
      .map((d) => `### Diff: \`${d.filePath}\` (${d.tokensBefore} -> ${d.tokensAfter} tok)\n\n\`\`\`diff\n${d.unifiedDiff}\n\`\`\``)
      .join('\n\n');
    return [
      `# prompt-eval audit (v${report.version})`,
      '',
      `- **Score:** ${report.score}/100`,
      `- **Scanned files:** ${report.scannedFiles} (SDK call sites: ${report.sdkCallCount})`,
      `- **Estimated prompt tokens:** ${report.totalEstimatedTokens} (waste: ~${report.estimatedWastedTokens})`,
      '',
      report.findings.length > 0
        ? `| Severity | Rule | Location | Finding | Fix |\n| --- | --- | --- | --- | --- |\n${rows}`
        : 'No issues detected.',
      diffs ? `\n${diffs}` : '',
      '',
    ].join('\n');
  }

  if (report.command === 'cost') {
    const rows = report.projections
      .map(
        (p) =>
          `| ${p.model} | ${p.tier} | $${p.baselinePer1kUsd.toFixed(4)} | $${p.optimizedPer1kUsd.toFixed(4)} | $${p.monthlyBaselineUsd.toFixed(2)} -> $${p.monthlyOptimizedUsd.toFixed(2)} |`,
      )
      .join('\n');
    return [
      `# prompt-eval cost (v${report.version})`,
      '',
      `- **Calls/day:** ${report.callsPerDay} | **Avg tokens:** ${report.avgPromptTokens} in / ${report.avgOutputTokens} out | **Est. savings:** -${report.estimatedSavingsPct}%`,
      '',
      '| Model | Tier | Baseline $/1k | Optimized $/1k | Monthly (base -> opt) |',
      '| --- | --- | ---: | ---: | ---: |',
      rows,
      '',
    ].join('\n');
  }

  if (report.command === 'latency') {
    const rows = report.findings
      .map((f) => `| ${f.severity} | \`${f.id}\` | \`${f.filePath}:${f.line}\` | -${f.estimatedMsSaved}ms | ${f.fix} |`)
      .join('\n');
    return [
      `# prompt-eval latency (v${report.version})`,
      '',
      `- **TTFT:** ${report.estimatedBaselineTtftMs}ms -> ${report.estimatedOptimizedTtftMs}ms`,
      `- **p95:** ${report.estimatedBaselineP95Ms}ms -> ${report.estimatedOptimizedP95Ms}ms`,
      '',
      report.findings.length > 0
        ? `| Severity | Rule | Location | Est. Saved | Fix |\n| --- | --- | --- | ---: | --- |\n${rows}`
        : 'No latency regressions detected.',
      '',
    ].join('\n');
  }

  if (report.command === 'build-eval') {
    const files = report.files.map((f) => `- \`${f.relativePath}\` (${f.written ? 'written' : 'preview'})`).join('\n');
    return [
      `# prompt-eval build-eval (v${report.version})`,
      '',
      `- **Split:** ${report.trainCases} train (70%) / ${report.testCases} held-out test (30%)`,
      '',
      files,
      '',
      '```bash',
      ...report.nextCommands,
      '```',
      '',
    ].join('\n');
  }

  return [
    `# prompt-eval hillclimb (v${report.version})`,
    '',
    `- **Status:** \`${report.status}\``,
    `- **Decision:** ${report.reason}`,
    `- **Baseline:** train ${report.baseline.trainScore}% / held-out test ${report.baseline.testScore}% / p95 ${report.baseline.p95LatencyMs}ms`,
    report.candidate
      ? `- **Candidate:** train ${report.candidate.trainScore}% / held-out test ${report.candidate.testScore}% / p95 ${report.candidate.p95LatencyMs}ms`
      : '',
    '',
  ].join('\n');
}

export function renderReport(report: AnyPromptEvalReport, format: OutputFormat): string {
  if (format === 'json') {
    return `${JSON.stringify(report, null, 2)}\n`;
  }
  if (format === 'md') {
    return renderMarkdown(report);
  }
  if (format === 'html') {
    const text = renderTerminal(report);
    return `<!doctype html>
<html lang="${report.lang}">
<head><meta charset="utf-8"><title>prompt-eval ${escapeHtml(report.command)}</title>
<style>body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;max-width:960px;margin:2rem auto;padding:0 1rem;background:#0e0e11;color:#f1f1f4}pre{white-space:pre-wrap;line-height:1.5;background:#17171c;padding:1.25rem;border:1px solid #2d2d35;border-radius:8px}</style>
</head>
<body><h1>prompt-eval ${escapeHtml(report.command)} (v${escapeHtml(report.version)})</h1><pre>${escapeHtml(text)}</pre></body>
</html>\n`;
  }
  return renderTerminal(report);
}

function renderTerminal(report: AnyPromptEvalReport): string {
  switch (report.command) {
    case 'audit':
      return renderAuditTerminal(report);
    case 'cost':
      return renderCostTerminal(report);
    case 'latency':
      return renderLatencyTerminal(report);
    case 'build-eval':
      return renderBuildEvalTerminal(report);
    case 'hillclimb':
      return renderHillclimbTerminal(report);
  }
}
