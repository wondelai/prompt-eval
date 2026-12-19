import type { Lang, LatencyFinding, LatencyReport, PromptWorkspace } from './types.js';
import { TOOL_VERSION } from './version.js';

export interface LatencyOptions {
  lang?: Lang;
}

export function analyzeLatency(
  workspace: PromptWorkspace,
  options: LatencyOptions = {},
): LatencyReport {
  const lang: Lang = options.lang ?? 'en';
  const isPl = lang === 'pl';
  const findings: Array<LatencyFinding> = [];

  let waterfallPenaltyMs = 0;
  let streamPenaltyMs = 0;
  let ttftPenaltyMs = 0;
  let toolRoundtripPenaltyMs = 0;

  for (const call of workspace.sdkCalls) {
    const asset = workspace.assets.find((a) => a.filePath === call.filePath);
    const effectivePromptTokens = Math.max(call.estimatedPromptTokens, asset?.estimatedTokens ?? 0);

    if (call.inSequentialLoop) {
      waterfallPenaltyMs = Math.max(waterfallPenaltyMs, 2400);
      findings.push({
        id: 'PE-LAT-WATERFALL',
        severity: 'critical',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Sekwencyjny wodospad LLM wewnątrz pętli (${call.method})`
          : `Sequential LLM waterfall inside loop (${call.method})`,
        detail: isPl
          ? 'Wywołanie modelu z `await` w pętli `for`/`while` mnoży p95 latency razy liczbę elementów zamiast wykonać je równolegle.'
          : 'Awaiting an LLM request inside a `for`/`while` loop multiplies p95 latency linearly by item count instead of fanning out concurrently.',
        fix: isPl
          ? 'Użyj równoległego fan-out z limitem współbieżności (`Promise.all` + `p-limit(5)` w TS lub `asyncio.gather` + `Semaphore` w Pythonie).'
          : 'Fan out independent calls concurrently with bounded concurrency (`Promise.all` + `p-limit(5)` in TS or `asyncio.gather` + `Semaphore` in Python).',
        estimatedMsSaved: 2400,
      });
    }

    if (call.isUserFacingRoute && !call.streaming && call.sdk !== 'jev' && call.sdk !== 'gemini-decision') {
      streamPenaltyMs = Math.max(streamPenaltyMs, 1450);
      findings.push({
        id: 'PE-LAT-STREAM',
        severity: 'warning',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Endpoint użytkownika blokuje odpowiedź zamiast streamować (${call.method})`
          : `User-facing route blocks on full completion instead of streaming (${call.method})`,
        detail: isPl
          ? 'Użytkownik czeka na ostatni token (TTLT) zamiast zobaczyć pierwszy token po ~300–500 ms (TTFT).'
          : 'Users wait for Time-To-Last-Token instead of seeing first tokens in ~300-500 ms.',
        fix: isPl
          ? 'Przełącz na `messages.stream` / `streamText` / `generateContentStream` i wysyłaj SSE/chunki od razu do klienta.'
          : 'Switch to `messages.stream` / `streamText` / `generateContentStream` and stream chunks directly over SSE.',
        estimatedMsSaved: 1450,
      });
    }

    if (!call.hasCaching && effectivePromptTokens >= 1024) {
      const saved = Math.min(1200, Math.round(effectivePromptTokens * 0.22));
      ttftPenaltyMs = Math.max(ttftPenaltyMs, saved);
      findings.push({
        id: 'PE-LAT-TTFT',
        severity: 'warning',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Duży, niecachowany prefiks (~${effectivePromptTokens} tok.) wydłuża TTFT`
          : `Oversized uncached prefix (~${effectivePromptTokens} tokens) inflates TTFT`,
        detail: isPl
          ? 'Każde żądanie przelicza od zera prefill całego prefiksu systemowego.'
          : 'Every request pays full prefill compute across the entire static prompt prefix.',
        fix: isPl
          ? 'Włącz Prompt Caching (prefill spada o 50–80%) i przytnij zbędne opisy narzędzi / wypełniacze.'
          : 'Enable prefix caching (cuts prefill time 50-80%) and prune unused tool schemas and prose filler.',
        estimatedMsSaved: saved,
      });
    }

    if (call.hasMultiToolLoop) {
      toolRoundtripPenaltyMs = Math.max(toolRoundtripPenaltyMs, 1100);
      findings.push({
        id: 'PE-LAT-TOOLS',
        severity: 'info',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Wieloturowa pętla narzędzi bez równoległego wywołania (${call.method})`
          : `Multi-turn sequential tool loop detected (${call.method})`,
        detail: isPl
          ? 'Każdy krok pętli dokłada pełny round-trip sieci + prefill modelu.'
          : 'Each sequential tool turn pays an extra full network + model prefill round-trip.',
        fix: isPl
          ? 'Włącz równoległe tool calls (`parallel_tool_calls: true`) lub scal powiązane odczyty w jedno narzędzie kompozytowe.'
          : 'Enable parallel tool calls and execute independent tool invocations with `Promise.all` before the next turn.',
        estimatedMsSaved: 1100,
      });
    }
  }

  const avgPromptTokens =
    workspace.assets.length > 0
      ? Math.round(workspace.totalEstimatedTokens / workspace.assets.length)
      : 1200;

  const baseTtft = Math.max(280, Math.round(240 + avgPromptTokens * 0.18));
  const optimizedTtft = Math.max(210, baseTtft - Math.round(ttftPenaltyMs * 0.7));
  const baselineP95 = baseTtft + 1150 + waterfallPenaltyMs + streamPenaltyMs + toolRoundtripPenaltyMs;
  const optimizedP95 = Math.max(
    450,
    optimizedTtft
      + 850
      + Math.round(waterfallPenaltyMs * 0.25)
      + Math.round(streamPenaltyMs * 0.2)
      + Math.round(toolRoundtripPenaltyMs * 0.4),
  );

  return {
    command: 'latency',
    version: TOOL_VERSION,
    lang,
    rootDir: workspace.rootDir,
    scannedFiles: workspace.assets.length,
    sdkCallCount: workspace.sdkCalls.length,
    estimatedBaselineTtftMs: baselineP95 > 0 ? baseTtft : 320,
    estimatedOptimizedTtftMs: optimizedTtft,
    estimatedBaselineP95Ms: baselineP95,
    estimatedOptimizedP95Ms: optimizedP95,
    findings,
  };
}
