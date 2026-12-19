export type Lang = 'en' | 'pl';
export type OutputFormat = 'terminal' | 'md' | 'html' | 'json';
export type DeepProvider = 'agy' | 'claude' | 'codex';
export type EvalProvider =
  | 'auto'
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'openrouter'
  | 'agy'
  | 'claude'
  | 'codex'
  | 'mock';
export type Severity = 'critical' | 'warning' | 'info';
export type SdkKind =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'gemini-decision'
  | 'vercel-ai'
  | 'openrouter'
  | 'jev'
  | 'prompt-file';

export interface SdkCallSite {
  filePath: string;
  line: number;
  sdk: SdkKind;
  method: string;
  model: string | null;
  streaming: boolean;
  hasCaching: boolean;
  hasStructuredOutput: boolean;
  hasReasoningConfig: boolean;
  hasMaxTokens: boolean;
  inSequentialLoop: boolean;
  isOfflineOrBatchContext: boolean;
  isUserFacingRoute: boolean;
  hasMultiToolLoop: boolean;
  promptSnippet: string;
  estimatedPromptTokens: number;
}

export interface DiscoveredPromptAsset {
  filePath: string;
  kind: 'prompt-file' | 'sdk-file';
  language: 'markdown' | 'text' | 'typescript' | 'javascript' | 'python' | 'json' | 'yaml';
  content: string;
  extractedPrompt: string;
  estimatedTokens: number;
  lineCount: number;
  sdkCalls: Array<SdkCallSite>;
}

export interface PromptWorkspace {
  rootDir: string;
  assets: Array<DiscoveredPromptAsset>;
  sdkCalls: Array<SdkCallSite>;
  totalEstimatedTokens: number;
}

export interface PromptFinding {
  id:
    | 'PE-SEC-01'
    | 'PE-STRUCT-01'
    | 'PE-CACHE-01'
    | 'PE-COT-01'
    | 'PE-SLOP-01'
    | 'PE-CONTRA-01'
    | 'PE-CONTRACT-01';
  severity: Severity;
  filePath: string;
  line: number;
  title: string;
  detail: string;
  fix: string;
  estimatedWastedTokens: number;
}

export interface PromptDiffPatch {
  filePath: string;
  unifiedDiff: string;
  tokensBefore: number;
  tokensAfter: number;
}

export interface DeepCritiqueResult {
  provider: DeepProvider;
  available: boolean;
  summary: string;
  error?: string;
}

export interface PromptAuditReport {
  command: 'audit';
  version: string;
  lang: Lang;
  rootDir: string;
  scannedFiles: number;
  sdkCallCount: number;
  score: number;
  totalEstimatedTokens: number;
  estimatedWastedTokens: number;
  findings: Array<PromptFinding>;
  diffs: Array<PromptDiffPatch>;
  deepCritique?: DeepCritiqueResult;
}

export interface CostFinding {
  id: 'PE-COST-CACHE' | 'PE-COST-BATCH' | 'PE-COST-ROUTING' | 'PE-COST-MAXTOK';
  severity: Severity;
  filePath: string;
  line: number;
  title: string;
  detail: string;
  fix: string;
  estimatedSavingsPct: number;
}

export interface ModelCostProjection {
  model: string;
  provider: string;
  tier: 'frontier' | 'executor' | 'router';
  inputPerMtok: number;
  cachedInputPerMtok: number;
  outputPerMtok: number;
  baselinePer1kUsd: number;
  optimizedPer1kUsd: number;
  monthlyBaselineUsd: number;
  monthlyOptimizedUsd: number;
}

export interface CostReport {
  command: 'cost';
  version: string;
  lang: Lang;
  rootDir: string;
  scannedFiles: number;
  sdkCallCount: number;
  callsPerDay: number;
  avgPromptTokens: number;
  avgOutputTokens: number;
  estimatedSavingsPct: number;
  findings: Array<CostFinding>;
  projections: Array<ModelCostProjection>;
}

export interface LatencyFinding {
  id: 'PE-LAT-WATERFALL' | 'PE-LAT-STREAM' | 'PE-LAT-TTFT' | 'PE-LAT-TOOLS';
  severity: Severity;
  filePath: string;
  line: number;
  title: string;
  detail: string;
  fix: string;
  estimatedMsSaved: number;
}

export interface LatencyReport {
  command: 'latency';
  version: string;
  lang: Lang;
  rootDir: string;
  scannedFiles: number;
  sdkCallCount: number;
  estimatedBaselineTtftMs: number;
  estimatedOptimizedTtftMs: number;
  estimatedBaselineP95Ms: number;
  estimatedOptimizedP95Ms: number;
  findings: Array<LatencyFinding>;
}

export interface EvalCaseAssertions {
  contains?: Array<string>;
  not_contains?: Array<string>;
  regex?: Array<string>;
  json_keys?: Array<string>;
  max_words?: number;
}

export interface EvalCase {
  id: string;
  split: 'train' | 'test';
  category: 'happy-path' | 'adversarial' | 'edge-case' | 'format-contract';
  input: string;
  assertions: EvalCaseAssertions;
  rubric: string;
}

export interface GeneratedEvalFile {
  relativePath: string;
  content: string;
  written: boolean;
  skippedReason?: string;
}

export interface BuildEvalReport {
  command: 'build-eval';
  version: string;
  lang: Lang;
  rootDir: string;
  outDir: string;
  sourceAssetPath: string | null;
  writeMode: boolean;
  totalCases: number;
  trainCases: number;
  testCases: number;
  files: Array<GeneratedEvalFile>;
  nextCommands: Array<string>;
}

export interface EvalCaseOutcome {
  id: string;
  split: 'train' | 'test';
  passed: boolean;
  latencyMs: number;
  failures: Array<string>;
  outputPreview: string;
}

export interface EvalRunSummary {
  timestamp: string;
  provider: string;
  model: string;
  promptPath: string;
  totalCases: number;
  trainPassed: number;
  trainTotal: number;
  testPassed: number;
  testTotal: number;
  trainScore: number;
  testScore: number;
  overallScore: number;
  headroomPct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  estimatedCostUsd: number;
  estimatedPer1kUsd: number;
  caseResults: Array<EvalCaseOutcome>;
}

export interface HillclimbReport {
  command: 'hillclimb';
  version: string;
  lang: Lang;
  rootDir: string;
  evalDir: string;
  status: 'baseline-established' | 'accepted' | 'rejected' | 'saturated';
  reason: string;
  candidatePath: string | null;
  reverted: boolean;
  baseline: EvalRunSummary;
  candidate: EvalRunSummary | null;
  delta: {
    trainScorePct: number;
    testScorePct: number;
    p95LatencyMs: number;
    per1kCostUsd: number;
  };
  autonomousCommands: {
    agy: string;
    claude: string;
    codex: string;
  };
}
