# @wondelai/prompt-eval

Zero-dependency TypeScript CLI for application LLM prompt engineering:
- `audit [--diff]` — security, structured output, prefix-cache, CoT, slop, and contradiction checks with read-only unified diffs
- `cost` — prefix caching, Batch API (-50%), reasoning effort, and frontier→executor/Gemini Decision 2/Jev routing projections
- `latency` — sequential `for..await` waterfall, streaming TTFT, and oversized prefix diagnostics
- `build-eval [--write]` — scaffolds executable 70/30 `train`/`test` `cases.jsonl` + multi-provider `run-eval.mjs` (Anthropic, OpenAI, Gemini, OpenRouter, or keyless `agy`/`claude`/`codex`)
- `hillclimb` — single-variable keep/revert loop with held-out `test` anti-overfitting gate & accuracy/cost/p95-latency ledger

For repository coding-agent harness audits (6 Factory Stations, `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, hooks, sandboxes, MCP), use sibling package `npx harness-audit`.

## Verification Commands

```bash
bun lint           # Bun's linter + @cloudflare/oxlint-config, type-aware (oxlint.config.ts); `bun run lint:fix` applies safe fixes
bun run typecheck
bun run build
bun run test       # bun test --parallel --timeout=20000 over tests/*.test.ts (Vitest-style files on Bun's runner)
bun run verify
```

## Boundaries

- Zero runtime dependencies in `package.json`: keep `dist/cli.js` fast and self-contained for Node >= 20.
- `audit --diff` is strictly read-only on user source files.
- `hillclimb` must never accept a candidate whose held-out `testScore` regresses below baseline.
- Tests that run the shipped scripts spawn `node`, not `process.execPath` (Bun under `bun test`): the package runs on Node >= 20.
- Lint extends `@cloudflare/oxlint-config` with zero suppressed files.
