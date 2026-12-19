import { resolve } from 'node:path';
import { auditPrompts } from './audit.js';
import { buildEvalSuite } from './build-eval.js';
import { analyzeCost } from './cost.js';
import { runHillclimb } from './hillclimb.js';
import { analyzeLatency } from './latency.js';
import { renderReport } from './render.js';
import { scanPromptWorkspace } from './scanner.js';
import type { DeepProvider, EvalProvider, Lang, OutputFormat } from './types.js';
import { TOOL_VERSION } from './version.js';

const COMMANDS = new Set(['audit', 'cost', 'latency', 'build-eval', 'hillclimb']);

function printHelp(): string {
  return `prompt-eval v${TOOL_VERSION} — Cross-model LLM prompt audit, cost/latency optimizer, 70/30 evals & hillclimbing

Usage:
  prompt-eval [audit] [paths...] [--diff] [--deep --provider agy|claude|codex] [--fail-under N]
  prompt-eval cost [paths...] [--calls-per-day N] [--output-tokens N]
  prompt-eval latency [paths...]
  prompt-eval build-eval [paths...] [--write] [--force] [--out evals] [--cases 10]
  prompt-eval hillclimb [--eval-dir evals] [--provider auto|anthropic|openai|gemini|openrouter|agy|claude|codex|mock] [--candidate file.md] [--reset-baseline]

Global flags:
  --format terminal|md|html|json   Output format (default: terminal)
  --lang en|pl                     Output language (default: en)
  --cwd <dir>                      Target repository root (default: process.cwd())
  -v, --version                    Print version
  -h, --help                       Show this help

Related tool:
  npx harness-audit                Audit a repository's AI coding-agent harness (6 Factory Stations, AGENTS.md, hooks, MCP)
`;
}

function parseFormat(raw: string | undefined): OutputFormat {
  if (raw === 'md' || raw === 'html' || raw === 'json' || raw === 'terminal') {
    return raw;
  }
  return 'terminal';
}

function parseLang(raw: string | undefined): Lang {
  return raw === 'pl' ? 'pl' : 'en';
}

function parseDeepProvider(raw: string | undefined): DeepProvider {
  if (raw === 'claude' || raw === 'codex' || raw === 'agy') {
    return raw;
  }
  return 'agy';
}

function parseEvalProvider(raw: string | undefined): EvalProvider {
  if (
    raw === 'auto'
    || raw === 'anthropic'
    || raw === 'openai'
    || raw === 'gemini'
    || raw === 'openrouter'
    || raw === 'agy'
    || raw === 'claude'
    || raw === 'codex'
    || raw === 'mock'
  ) {
    return raw;
  }
  return 'auto';
}

export function runCli(argv: Array<string>): number {
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`${TOOL_VERSION}\n`);
    return 0;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(printHelp());
    return 0;
  }

  let command = 'audit';
  let cursor = 0;
  const first = argv[0];
  if (first && !first.startsWith('-') && COMMANDS.has(first)) {
    command = first;
    cursor = 1;
  }

  const targetPaths: Array<string> = [];
  let format: OutputFormat = 'terminal';
  let lang: Lang = 'en';
  let cwd = process.cwd();
  let diff = false;
  let deep = false;
  let providerRaw: string | undefined;
  let model: string | undefined;
  let callsPerDay: number | undefined;
  let avgOutputTokens: number | undefined;
  let write = false;
  let force = false;
  let outDir = 'evals';
  let cases = 10;
  let evalDir = 'evals';
  let candidatePath: string | undefined;
  let resetBaseline = false;
  let failUnder: number | undefined;

  for (let i = cursor; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) {
      continue;
    }
    const nextArg = argv[i + 1];
    if (arg === '--diff') {
      diff = true;
    } else if (arg === '--deep') {
      deep = true;
    } else if (arg === '--write') {
      write = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--reset-baseline') {
      resetBaseline = true;
    } else if (arg === '--format' && nextArg !== undefined) {
      format = parseFormat(nextArg);
      i++;
    } else if (arg === '--lang' && nextArg !== undefined) {
      lang = parseLang(nextArg);
      i++;
    } else if (arg === '--cwd' && nextArg !== undefined) {
      cwd = resolve(nextArg);
      i++;
    } else if (arg === '--provider' && nextArg !== undefined) {
      providerRaw = nextArg;
      i++;
    } else if (arg === '--model' && nextArg !== undefined) {
      model = nextArg;
      i++;
    } else if (arg === '--calls-per-day' && nextArg !== undefined) {
      callsPerDay = Number(nextArg);
      i++;
    } else if (arg === '--output-tokens' && nextArg !== undefined) {
      avgOutputTokens = Number(nextArg);
      i++;
    } else if (arg === '--out' && nextArg !== undefined) {
      outDir = nextArg;
      i++;
    } else if (arg === '--eval-dir' && nextArg !== undefined) {
      evalDir = nextArg;
      i++;
    } else if (arg === '--cases' && nextArg !== undefined) {
      cases = Number(nextArg);
      i++;
    } else if (arg === '--candidate' && nextArg !== undefined) {
      candidatePath = nextArg;
      i++;
    } else if (arg === '--fail-under' && nextArg !== undefined) {
      failUnder = Number(nextArg);
      i++;
    } else if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\nRun 'prompt-eval --help' for usage.\n`);
      return 2;
    } else {
      targetPaths.push(arg);
    }
  }

  try {
    if (command === 'hillclimb') {
      const report = runHillclimb(cwd, {
        lang,
        evalDir,
        provider: parseEvalProvider(providerRaw),
        model,
        candidatePath,
        resetBaseline,
      });
      process.stdout.write(renderReport(report, format));
      return report.status === 'rejected' ? 1 : 0;
    }

    const workspace = scanPromptWorkspace(cwd, targetPaths.length > 0 ? targetPaths : undefined);

    if (command === 'audit') {
      const report = auditPrompts(workspace, {
        lang,
        diff,
        deep,
        provider: parseDeepProvider(providerRaw),
      });
      process.stdout.write(renderReport(report, format));
      if (typeof failUnder === 'number' && !Number.isNaN(failUnder) && report.score < failUnder) {
        return 1;
      }
      return 0;
    }

    if (command === 'cost') {
      const report = analyzeCost(workspace, { lang, callsPerDay, avgOutputTokens });
      process.stdout.write(renderReport(report, format));
      return 0;
    }

    if (command === 'latency') {
      const report = analyzeLatency(workspace, { lang });
      process.stdout.write(renderReport(report, format));
      return 0;
    }

    const report = buildEvalSuite(workspace, { lang, outDir, write, force, cases });
    process.stdout.write(renderReport(report, format));
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string'
  && (process.argv[1].endsWith('cli.js') || process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('prompt-eval'));

if (isDirectEntry) {
  const code = runCli(process.argv.slice(2));
  if (code !== 0) {
    process.exit(code);
  }
}
