import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { EvalCaseOutcome, EvalProvider, EvalRunSummary, HillclimbReport, Lang } from './types.js';
import { TOOL_VERSION } from './version.js';

export interface HillclimbOptions {
  lang?: Lang;
  evalDir?: string;
  provider?: EvalProvider;
  model?: string;
  candidatePath?: string;
  resetBaseline?: boolean;
}

interface RawEvalCaseOutcome {
  id?: unknown;
  split?: unknown;
  passed?: unknown;
  latencyMs?: unknown;
  failures?: unknown;
  outputPreview?: unknown;
}

interface RawEvalSummary {
  timestamp?: unknown;
  provider?: unknown;
  model?: unknown;
  promptPath?: unknown;
  totalCases?: unknown;
  trainPassed?: unknown;
  trainTotal?: unknown;
  testPassed?: unknown;
  testTotal?: unknown;
  trainScore?: unknown;
  testScore?: unknown;
  overallScore?: unknown;
  headroomPct?: unknown;
  avgLatencyMs?: unknown;
  p95LatencyMs?: unknown;
  estimatedCostUsd?: unknown;
  estimatedPer1kUsd?: unknown;
  caseResults?: unknown;
}

function isObject(value: unknown): value is RawEvalSummary {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRawCaseOutcome(value: unknown): value is RawEvalCaseOutcome {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCaseOutcomes(raw: unknown): Array<EvalCaseOutcome> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const outcomes: Array<EvalCaseOutcome> = [];
  const items: ReadonlyArray<unknown> = raw;
  for (const item of items) {
    if (!isRawCaseOutcome(item)) {
      continue;
    }
    if (typeof item.id !== 'string' || typeof item.passed !== 'boolean') {
      continue;
    }
    const failures = Array.isArray(item.failures)
      ? item.failures.filter((entry): entry is string => typeof entry === 'string')
      : [];
    outcomes.push({
      id: item.id,
      split: item.split === 'test' ? 'test' : 'train',
      passed: item.passed,
      latencyMs: typeof item.latencyMs === 'number' ? item.latencyMs : 0,
      failures,
      outputPreview: typeof item.outputPreview === 'string' ? item.outputPreview : '',
    });
  }
  return outcomes;
}

function parseEvalSummary(raw: string): EvalRunSummary {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isObject(parsed)
    || typeof parsed.trainScore !== 'number'
    || typeof parsed.testScore !== 'number'
    || typeof parsed.p95LatencyMs !== 'number'
    || typeof parsed.estimatedPer1kUsd !== 'number'
  ) {
    throw new Error('Eval runner returned an invalid JSON summary');
  }
  return {
    timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : new Date().toISOString(),
    provider: typeof parsed.provider === 'string' ? parsed.provider : 'unknown',
    model: typeof parsed.model === 'string' ? parsed.model : 'unknown',
    promptPath: typeof parsed.promptPath === 'string' ? parsed.promptPath : '',
    totalCases: typeof parsed.totalCases === 'number' ? parsed.totalCases : 0,
    trainPassed: typeof parsed.trainPassed === 'number' ? parsed.trainPassed : 0,
    trainTotal: typeof parsed.trainTotal === 'number' ? parsed.trainTotal : 0,
    testPassed: typeof parsed.testPassed === 'number' ? parsed.testPassed : 0,
    testTotal: typeof parsed.testTotal === 'number' ? parsed.testTotal : 0,
    trainScore: parsed.trainScore,
    testScore: parsed.testScore,
    overallScore: typeof parsed.overallScore === 'number' ? parsed.overallScore : parsed.trainScore,
    headroomPct:
      typeof parsed.headroomPct === 'number'
        ? parsed.headroomPct
        : Math.round((100 - parsed.trainScore) * 10) / 10,
    avgLatencyMs: typeof parsed.avgLatencyMs === 'number' ? parsed.avgLatencyMs : parsed.p95LatencyMs,
    p95LatencyMs: parsed.p95LatencyMs,
    estimatedCostUsd: typeof parsed.estimatedCostUsd === 'number' ? parsed.estimatedCostUsd : 0,
    estimatedPer1kUsd: parsed.estimatedPer1kUsd,
    caseResults: parseCaseOutcomes(parsed.caseResults),
  };
}

function executeEvalRunner(
  runnerPath: string,
  provider: EvalProvider,
  model?: string,
  promptOverride?: string,
): EvalRunSummary {
  const args = [runnerPath, '--json', '--provider', provider];
  if (model) {
    args.push('--model', model);
  }
  if (promptOverride) {
    args.push('--prompt', promptOverride);
  }
  const stdout = execFileSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return parseEvalSummary(stdout);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function buildAutonomousCommands(evalDir: string): HillclimbReport['autonomousCommands'] {
  const objective =
    `Run 'node ${evalDir}/run-eval.mjs --json' to read baseline trainScore/testScore. Change ONE variable at a time in '${evalDir}/prompt-under-test.md', re-run 'npx prompt-eval hillclimb --eval-dir ${evalDir}', and keep the commit ONLY if trainScore improves without held-out testScore regressing (or cost/p95 drops >=15% at equal accuracy). Stop when headroom < 2%.`;
  return {
    agy: `agy -p "${objective}"`,
    claude: `claude -p "${objective}"`,
    codex: `codex exec "${objective}"`,
  };
}

export function runHillclimb(
  rootDir: string,
  options: HillclimbOptions = {},
): HillclimbReport {
  const lang: Lang = options.lang ?? 'en';
  const isPl = lang === 'pl';
  const evalDirRel = options.evalDir ?? 'evals';
  const absEvalDir = resolve(rootDir, evalDirRel);
  const runnerPath = join(absEvalDir, 'run-eval.mjs');
  const promptPath = join(absEvalDir, 'prompt-under-test.md');
  const baselinePath = join(absEvalDir, 'baseline-results.json');
  const logPath = join(absEvalDir, 'hillclimb-log.jsonl');
  const provider: EvalProvider = options.provider ?? 'auto';

  if (!existsSync(runnerPath)) {
    throw new Error(
      isPl
        ? `Brak ${evalDirRel}/run-eval.mjs. Najpierw uruchom: npx prompt-eval build-eval --write`
        : `Missing ${evalDirRel}/run-eval.mjs. Run 'npx prompt-eval build-eval --write' first.`,
    );
  }

  const autonomousCommands = buildAutonomousCommands(evalDirRel);
  const hasBaseline = existsSync(baselinePath) && !options.resetBaseline;

  if (!hasBaseline && !options.candidatePath) {
    const baseline = executeEvalRunner(runnerPath, provider, options.model);
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
    appendFileSync(
      logPath,
      `${JSON.stringify({ timestamp: baseline.timestamp, event: 'baseline', trainScore: baseline.trainScore, testScore: baseline.testScore, p95LatencyMs: baseline.p95LatencyMs, estimatedPer1kUsd: baseline.estimatedPer1kUsd })}\n`,
    );

    const saturated = baseline.headroomPct < 2;
    return {
      command: 'hillclimb',
      version: TOOL_VERSION,
      lang,
      rootDir: resolve(rootDir),
      evalDir: evalDirRel,
      status: saturated ? 'saturated' : 'baseline-established',
      reason: saturated
        ? isPl
          ? `Baseline ${baseline.trainScore}% ma headroom < 2% (${baseline.headroomPct}%). Najpierw dodaj trudniejsze przypadki do ${evalDirRel}/cases.jsonl.`
          : `Baseline trainScore (${baseline.trainScore}%) leaves < 2% headroom (${baseline.headroomPct}%). Add harder failure cases to ${evalDirRel}/cases.jsonl before mutating the prompt.`
        : isPl
          ? `Zapisano baseline (${baseline.trainScore}% train / ${baseline.testScore}% held-out test). Wprowadź 1 zmianę w ${evalDirRel}/prompt-under-test.md lub podaj --candidate <plik> i uruchom hillclimb ponownie.`
          : `Saved baseline (${baseline.trainScore}% train / ${baseline.testScore}% held-out test). Edit ONE variable in ${evalDirRel}/prompt-under-test.md or pass --candidate <file> and re-run hillclimb.`,
      candidatePath: null,
      reverted: false,
      baseline,
      candidate: null,
      delta: { trainScorePct: 0, testScorePct: 0, p95LatencyMs: 0, per1kCostUsd: 0 },
      autonomousCommands,
    };
  }

  const baseline = hasBaseline
    ? parseEvalSummary(readFileSync(baselinePath, 'utf8'))
    : executeEvalRunner(runnerPath, provider, options.model);

  if (!hasBaseline) {
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  }

  let backupPrompt: string | null = null;
  const candidateAbs = options.candidatePath ? resolve(rootDir, options.candidatePath) : null;
  if (candidateAbs) {
    if (!existsSync(candidateAbs)) {
      throw new Error(`Candidate prompt file not found: ${candidateAbs}`);
    }
    backupPrompt = existsSync(promptPath) ? readFileSync(promptPath, 'utf8') : null;
    writeFileSync(promptPath, readFileSync(candidateAbs, 'utf8'), 'utf8');
  }

  const candidate = executeEvalRunner(runnerPath, provider, options.model);
  const deltaTrain = round1(candidate.trainScore - baseline.trainScore);
  const deltaTest = round1(candidate.testScore - baseline.testScore);
  const deltaLatency = candidate.p95LatencyMs - baseline.p95LatencyMs;
  const deltaCost = round4(candidate.estimatedPer1kUsd - baseline.estimatedPer1kUsd);

  const accuracyImproved = candidate.trainScore > baseline.trainScore && candidate.testScore >= baseline.testScore;
  const testOnlyImproved = candidate.trainScore >= baseline.trainScore && candidate.testScore > baseline.testScore;
  const costDropRatio =
    baseline.estimatedPer1kUsd > 0
      ? (baseline.estimatedPer1kUsd - candidate.estimatedPer1kUsd) / baseline.estimatedPer1kUsd
      : 0;
  const latencyDropRatio =
    baseline.p95LatencyMs > 0
      ? (baseline.p95LatencyMs - candidate.p95LatencyMs) / baseline.p95LatencyMs
      : 0;
  const efficiencyWin =
    candidate.trainScore >= baseline.trainScore
    && candidate.testScore >= baseline.testScore
    && (costDropRatio >= 0.15 || latencyDropRatio >= 0.15);

  const accepted = accuracyImproved || testOnlyImproved || efficiencyWin;
  let reverted = false;
  let reason: string;

  if (accepted) {
    writeFileSync(baselinePath, `${JSON.stringify(candidate, null, 2)}\n`, 'utf8');
    reason = isPl
      ? `ACCEPT: train ${baseline.trainScore}% -> ${candidate.trainScore}% (${deltaTrain >= 0 ? '+' : ''}${deltaTrain}%), held-out test ${baseline.testScore}% -> ${candidate.testScore}% (${deltaTest >= 0 ? '+' : ''}${deltaTest}%). Zaktualizowano baseline.`
      : `ACCEPT: train ${baseline.trainScore}% -> ${candidate.trainScore}% (${deltaTrain >= 0 ? '+' : ''}${deltaTrain}%), held-out test ${baseline.testScore}% -> ${candidate.testScore}% (${deltaTest >= 0 ? '+' : ''}${deltaTest}%). Baseline updated.`;
  } else {
    if (backupPrompt !== null) {
      writeFileSync(promptPath, backupPrompt, 'utf8');
      reverted = true;
    }
    const overfit = candidate.trainScore > baseline.trainScore && candidate.testScore < baseline.testScore;
    reason = overfit
      ? isPl
        ? `REJECT (overfitting!): train wzrósł (${baseline.trainScore}% -> ${candidate.trainScore}%), ale held-out test spadł (${baseline.testScore}% -> ${candidate.testScore}%).${reverted ? ' Przywrócono poprzedni prompt.' : ''}`
        : `REJECT (overfitting guard!): train rose (${baseline.trainScore}% -> ${candidate.trainScore}%), but held-out test regressed (${baseline.testScore}% -> ${candidate.testScore}%).${reverted ? ' Reverted prompt-under-test.md.' : ''}`
      : isPl
        ? `REJECT: brak zysku na train/test ani >=15% redukcji kosztu/p95.${reverted ? ' Przywrócono poprzedni prompt.' : ''}`
        : `REJECT: no accuracy gain and no >=15% cost/p95 win without regression.${reverted ? ' Reverted prompt-under-test.md.' : ''}`;
  }

  appendFileSync(
    logPath,
    `${JSON.stringify({
      timestamp: candidate.timestamp,
      event: accepted ? 'accepted' : 'rejected',
      candidatePath: options.candidatePath ?? null,
      reverted,
      deltaTrain,
      deltaTest,
      deltaLatency,
      deltaCost,
      trainScore: candidate.trainScore,
      testScore: candidate.testScore,
    })}\n`,
  );

  return {
    command: 'hillclimb',
    version: TOOL_VERSION,
    lang,
    rootDir: resolve(rootDir),
    evalDir: evalDirRel,
    status: accepted ? 'accepted' : 'rejected',
    reason,
    candidatePath: options.candidatePath ?? null,
    reverted,
    baseline,
    candidate,
    delta: {
      trainScorePct: deltaTrain,
      testScorePct: deltaTest,
      p95LatencyMs: deltaLatency,
      per1kCostUsd: deltaCost,
    },
    autonomousCommands,
  };
}
