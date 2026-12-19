# `@wondelai/prompt-eval` (`prompt-eval`)

Cross-model, zero-dependency CLI for **application LLM prompt engineering**:

- **`audit [--diff]`** — static & structural prompt scanner (`PE-SEC-01` prompt injection boundaries, `PE-STRUCT-01` native `json_schema`/`responseSchema`, `PE-CACHE-01` volatile prefix cache busting, `PE-COT-01` legacy CoT vs native reasoning, `PE-SLOP-01` filler, `PE-CONTRA-01` contradictions, `PE-CONTRACT-01` abstain contract) with read-only unified diffs and optional `--deep --provider agy|claude|codex`.
- **`cost`** — inspects Anthropic, OpenAI, Google GenAI (`generateContent` & `decisions.create`), Vercel AI SDK, OpenRouter, and TypeSafe Jev call sites for Prompt Caching, Batch API (-50%), reasoning budgets, and frontier→executor/decision-router (**Gemini Decision 2** `$0.10/Mtok` in / `$0` out or **TypeSafe Jev** `$0.042/Mtok`) routing with `$/1k` & monthly projections.
- **`latency`** — detects sequential `for..await` LLM waterfalls, blocking non-streaming HTTP routes, oversized uncached TTFT prefixes, and sequential multi-turn tool loops.
- **`build-eval [--write]`** — scaffolds a real, executable **70% `train` / 30% held-out `test`** evaluation suite (`evals/prompt-under-test.md`, `evals/cases.jsonl`, zero-dep `evals/run-eval.mjs`) supporting API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`), **keyless local CLIs** (`agy -p`, `claude -p`, `codex exec`), and offline `--provider mock`.
- **`hillclimb`** — runs single-variable keep/revert optimization with a hard **held-out `test` anti-overfitting gate**, `< 2%` headroom saturation warning, and accuracy/cost/p95-latency ledger (`evals/hillclimb-log.jsonl`).

## Quickstart

```bash
# Audit application prompts & SDK calls with read-only unified diffs
npx prompt-eval audit --diff

# Estimate API cost & routing savings across Claude 5.5, GPT-6.1, Gemini 4, Grok 4.7, Gemini Decision 2 & Jev
npx prompt-eval cost --calls-per-day 5000

# Detect sequential LLM waterfalls & non-streaming routes
npx prompt-eval latency

# Scaffold an executable 70/30 train/test eval suite
npx prompt-eval build-eval --write
node evals/run-eval.mjs --provider mock

# Establish baseline and gate candidate prompt mutations
npx prompt-eval hillclimb --provider mock
```

## Clean Two-Tool Split

- **`npx prompt-eval`** (`@wondelai/prompt-eval`) — **application LLM prompts, API cost, TTFT/p95 latency, 70/30 evals & hillclimbing**.
- **`npx harness-audit`** (`@wondelai/harness-audit`) — **coding-agent repository harness hygiene** (6 Software Factory Stations, `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, hooks, sandboxes, MCP, CI gates).

Interactive web studio & documentation: [developertoolkit.ai/en/prompt-eval/](https://developertoolkit.ai/en/prompt-eval/)

## License

MIT — [Wondel.ai sp. z o.o.](https://wondel.ai)
