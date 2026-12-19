import type {
  CostFinding,
  CostReport,
  Lang,
  ModelCostProjection,
  PromptWorkspace,
} from './types.js';
import { TOOL_VERSION } from './version.js';

export interface CostOptions {
  lang?: Lang;
  callsPerDay?: number;
  avgOutputTokens?: number;
}

interface ModelRate {
  model: string;
  provider: string;
  tier: 'frontier' | 'executor' | 'router';
  inputPerMtok: number;
  cachedInputPerMtok: number;
  outputPerMtok: number;
}

export const MODEL_RATES: ReadonlyArray<ModelRate> = [
  {
    model: 'Claude 5.5 Opus',
    provider: 'Anthropic',
    tier: 'frontier',
    inputPerMtok: 15,
    cachedInputPerMtok: 1.5,
    outputPerMtok: 75,
  },
  {
    model: 'Claude 5.5 Sonnet',
    provider: 'Anthropic',
    tier: 'executor',
    inputPerMtok: 3,
    cachedInputPerMtok: 0.3,
    outputPerMtok: 15,
  },
  {
    model: 'GPT-6.1',
    provider: 'OpenAI',
    tier: 'frontier',
    inputPerMtok: 5,
    cachedInputPerMtok: 0.5,
    outputPerMtok: 20,
  },
  {
    model: 'GPT-6.1-mini',
    provider: 'OpenAI',
    tier: 'executor',
    inputPerMtok: 0.4,
    cachedInputPerMtok: 0.04,
    outputPerMtok: 1.6,
  },
  {
    model: 'Gemini 4 Carbon',
    provider: 'Google',
    tier: 'frontier',
    inputPerMtok: 3.5,
    cachedInputPerMtok: 0.35,
    outputPerMtok: 14,
  },
  {
    model: 'Gemini 4 Neon',
    provider: 'Google',
    tier: 'executor',
    inputPerMtok: 0.45,
    cachedInputPerMtok: 0.045,
    outputPerMtok: 1.8,
  },
  {
    model: 'Gemini 4 Hydrogen',
    provider: 'Google',
    tier: 'executor',
    inputPerMtok: 0.15,
    cachedInputPerMtok: 0.015,
    outputPerMtok: 0.6,
  },
  {
    model: 'Grok 4.7',
    provider: 'xAI',
    tier: 'frontier',
    inputPerMtok: 3,
    cachedInputPerMtok: 0.3,
    outputPerMtok: 15,
  },
  {
    model: 'Gemini Decision 2',
    provider: 'Google',
    tier: 'router',
    inputPerMtok: 0.1,
    cachedInputPerMtok: 0.1,
    outputPerMtok: 0,
  },
  {
    model: 'Jev Router (TypeSafe)',
    provider: 'Wondel / Local',
    tier: 'router',
    inputPerMtok: 0.042,
    cachedInputPerMtok: 0.042,
    outputPerMtok: 0.042,
  },
];

const FRONTIER_MODEL_RE =
  /\b(?:opus|gpt-5|gpt-6(?!.*mini)|o1|o3|carbon|grok-4(?:\.7)?|claude-4-5-opus|claude-5-5-opus)\b/i;

const CLASSIFICATION_OR_ROUTING_RE =
  /\b(?:classif|route|router|triage|tag|label|extract|intent|sentiment|moderate|category|spam)\b/i;

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeProjections(
  avgPromptTokens: number,
  avgOutputTokens: number,
  callsPerDay: number,
  batchDiscountFactor: number,
): Array<ModelCostProjection> {
  const staticRatio = 0.75;
  const dynamicRatio = 0.25;
  const callsPerMonth = callsPerDay * 30;
  const projections: Array<ModelCostProjection> = [];

  for (const rate of MODEL_RATES) {
    const baselinePerCall =
      (avgPromptTokens / 1_000_000) * rate.inputPerMtok
      + (avgOutputTokens / 1_000_000) * rate.outputPerMtok;

    const cachedPromptCost =
      ((avgPromptTokens * staticRatio) / 1_000_000) * rate.cachedInputPerMtok
      + ((avgPromptTokens * dynamicRatio) / 1_000_000) * rate.inputPerMtok;
    const optimizedOutputCost = ((avgOutputTokens * 0.85) / 1_000_000) * rate.outputPerMtok;
    const optimizedPerCall = (cachedPromptCost + optimizedOutputCost) * batchDiscountFactor;

    projections.push({
      model: rate.model,
      provider: rate.provider,
      tier: rate.tier,
      inputPerMtok: rate.inputPerMtok,
      cachedInputPerMtok: rate.cachedInputPerMtok,
      outputPerMtok: rate.outputPerMtok,
      baselinePer1kUsd: round4(baselinePerCall * 1000),
      optimizedPer1kUsd: round4(optimizedPerCall * 1000),
      monthlyBaselineUsd: round2(baselinePerCall * callsPerMonth),
      monthlyOptimizedUsd: round2(optimizedPerCall * callsPerMonth),
    });
  }

  return projections;
}

export function analyzeCost(
  workspace: PromptWorkspace,
  options: CostOptions = {},
): CostReport {
  const lang: Lang = options.lang ?? 'en';
  const isPl = lang === 'pl';
  const callsPerDay = Math.max(1, options.callsPerDay ?? 1000);
  const avgOutputTokens = Math.max(50, options.avgOutputTokens ?? 450);

  const findings: Array<CostFinding> = [];
  let hasBatchOpportunity = false;

  for (const call of workspace.sdkCalls) {
    const asset = workspace.assets.find((a) => a.filePath === call.filePath);
    const effectivePromptTokens = Math.max(call.estimatedPromptTokens, asset?.estimatedTokens ?? 0);
    const isDecisionRouter = call.sdk === 'jev' || call.sdk === 'gemini-decision';

    if (!call.hasCaching && (effectivePromptTokens >= 512 || !isDecisionRouter)) {
      findings.push({
        id: 'PE-COST-CACHE',
        severity: effectivePromptTokens >= 1024 ? 'critical' : 'warning',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Brak Prompt Caching w wywołaniu ${call.sdk} (${call.method})`
          : `Missing Prompt Caching on ${call.sdk} call (${call.method})`,
        detail: isPl
          ? `Szacowany prefiks ~${effectivePromptTokens} tok. jest wysyłany bez cache_control / prompt_cache_key / cachedContents.`
          : `Estimated ~${effectivePromptTokens} token prefix is billed at full input rates without cache_control / prompt_cache_key / cachedContents.`,
        fix: isPl
          ? 'Dodaj `cache_control: { type: "ephemeral" }` (Anthropic), stabilny `prompt_cache_key` (OpenAI) lub `cachedContents` (Gemini) dla statycznego prefiksu ≥1024 tok.'
          : 'Enable `cache_control: { type: "ephemeral" }` (Anthropic), stable `prompt_cache_key` (OpenAI), or `cachedContents` (Gemini) on static prefixes >= 1,024 tokens.',
        estimatedSavingsPct: effectivePromptTokens >= 1024 ? 72 : 45,
      });
    }

    if (call.isOfflineOrBatchContext) {
      hasBatchOpportunity = true;
      findings.push({
        id: 'PE-COST-BATCH',
        severity: 'warning',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Zadanie w tle (${call.filePath}) używa synchronicznego API zamiast Batch API`
          : `Offline/batch workload (${call.filePath}) calls synchronous endpoint instead of Batch API`,
        detail: isPl
          ? 'Plik ma kontekst cron/worker/queue/backfill, gdzie nie liczy się TTFT, ale płacisz 100% stawki realtime.'
          : 'File runs in a cron/worker/queue/backfill context where real-time TTFT is unnecessary yet full synchronous pricing is paid.',
        fix: isPl
          ? 'Przenieś przetwarzanie wsadowe na Message Batches (Anthropic), Batch API (OpenAI) lub Gemini Batch — natychmiast -50% kosztów.'
          : 'Switch offline runs to Message Batches (Anthropic), OpenAI Batch API, or Gemini Batch for a flat 50% cost reduction.',
        estimatedSavingsPct: 50,
      });
    }

    const usesFrontier = call.model ? FRONTIER_MODEL_RE.test(call.model) : false;
    const isRoutineTask = CLASSIFICATION_OR_ROUTING_RE.test(call.promptSnippet);
    if ((usesFrontier && isRoutineTask) || (usesFrontier && call.hasReasoningConfig)) {
      findings.push({
        id: 'PE-COST-ROUTING',
        severity: 'critical',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Model frontier (${call.model ?? 'frontier'}) użyty do klasyfikacji/routingu lub z pełnym reasoningiem`
          : `Frontier model (${call.model ?? 'frontier'}) used on classification/routing or always-on reasoning`,
        detail: isPl
          ? 'Wywołanie płaci stawkę frontier za rutynową klasyfikację/routing, którą jednoprzebiegowe modele decyzyjne (Gemini Decision 2 lub Jev) albo modele executor wykonają 10–100x taniej.'
          : 'This call pays frontier rates on a routine classification/extraction step that single-pass decision models (Gemini Decision 2 or Jev) or executor tiers handle at 10x-100x lower cost.',
        fix: isPl
          ? 'Wdróż podział Plan→Execute: skieruj klasyfikację/triage/rubryki do Gemini Decision 2 ($0.10/Mtok wejścia, $0 wyjścia) albo TypeSafe Jev ($0.042/Mtok), lub użyj Gemini 4 Hydrogen/Neon / GPT-6.1-mini z eskalacją przy niskiej pewności.'
          : 'Adopt Plan->Execute routing: route classification/triage/rubrics via Gemini Decision 2 ($0.10/Mtok in, $0 out) or TypeSafe Jev ($0.042/Mtok), or default to Gemini 4 Hydrogen/Neon / GPT-6.1-mini, escalating to frontier only on low confidence.',
        estimatedSavingsPct: 82,
      });
    }

    if (!call.hasMaxTokens && !isDecisionRouter) {
      findings.push({
        id: 'PE-COST-MAXTOK',
        severity: 'info',
        filePath: call.filePath,
        line: call.line,
        title: isPl
          ? `Brak limitu max_tokens / maxOutputTokens (${call.method})`
          : `Unbounded output tokens — missing max_tokens / maxOutputTokens (${call.method})`,
        detail: isPl
          ? 'Brak twardego limitu tokenów wyjściowych naraża usługę na drogie, rozwlekłe odpowiedzi i niespodziewane skoki rachunku.'
          : 'Without an explicit output token cap, verbose generations or adversarial prompts inflate expensive output token bills.',
        fix: isPl
          ? 'Ustaw jawny `max_tokens` / `maxOutputTokens` dopasowany do kontraktu wyjściowego (np. 256–1024 dla JSON).'
          : 'Set an explicit `max_tokens` / `maxOutputTokens` bound tightly to your output schema (e.g., 256-1024 for structured JSON).',
        estimatedSavingsPct: 18,
      });
    }
  }

  if (workspace.sdkCalls.length === 0 && workspace.assets.length > 0) {
    const largest = workspace.assets[0];
    if (largest && largest.estimatedTokens >= 1024) {
      findings.push({
        id: 'PE-COST-CACHE',
        severity: 'warning',
        filePath: largest.filePath,
        line: 1,
        title: isPl
          ? `Duży plik promptu (~${largest.estimatedTokens} tok.) — włącz Prompt Caching w wywołaniu SDK`
          : `Large standalone prompt (~${largest.estimatedTokens} tokens) — attach Prompt Caching at SDK call site`,
        detail: isPl
          ? 'Prompt przekracza próg 1024 tokenów dla cache prefiksu u głównych dostawców.'
          : 'This prompt exceeds the 1,024-token prefix caching threshold across Anthropic, OpenAI, and Gemini.',
        fix: isPl
          ? 'Zamroź nagłówek tego pliku i podłącz go z `cache_control: { type: "ephemeral" }` lub `cachedContents`.'
          : 'Freeze the static top of this prompt and bind it with `cache_control: { type: "ephemeral" }` or `cachedContents`.',
        estimatedSavingsPct: 68,
      });
    }
  }

  const avgPromptTokens =
    workspace.assets.length > 0
      ? Math.max(250, Math.round(workspace.totalEstimatedTokens / workspace.assets.length))
      : 1800;

  const batchDiscountFactor = hasBatchOpportunity ? 0.5 : 1;
  const projections = computeProjections(
    avgPromptTokens,
    avgOutputTokens,
    callsPerDay,
    batchDiscountFactor,
  );

  const estimatedSavingsPct =
    findings.length === 0
      ? 0
      : Math.min(90, Math.max(...findings.map((f) => f.estimatedSavingsPct)));

  return {
    command: 'cost',
    version: TOOL_VERSION,
    lang,
    rootDir: workspace.rootDir,
    scannedFiles: workspace.assets.length,
    sdkCallCount: workspace.sdkCalls.length,
    callsPerDay,
    avgPromptTokens,
    avgOutputTokens,
    estimatedSavingsPct,
    findings,
    projections,
  };
}
