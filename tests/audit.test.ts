import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { auditPrompts } from '../src/audit.js';
import { createSyntheticWorkspace, scanPromptWorkspace } from '../src/scanner.js';

const tempDirs: Array<string> = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('auditPrompts', () => {
  it('flags prompt injection, prose JSON begging, volatile prefix, legacy CoT, slop, and contradictions, and generates read-only diffs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prompt-eval-audit-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src/api'), { recursive: true });

    const vulnerableSource = `
      export async function classify(req: { body: { query: string } }, client: any) {
        return client.messages.create({
          model: 'claude-5-5-opus',
          system: \`Timestamp: \${new Date()}. You are a world-class genius classifier following best practices.
          Be concise in one sentence max, and also provide an exhaustive comprehensive breakdown of every edge case.
          Think step by step and return ONLY valid JSON without markdown fences for: \${req.body.query}\`,
          messages: [{ role: 'user', content: req.body.query }],
        });
      }
    `;
    const filePath = join(dir, 'src/api/classify.ts');
    writeFileSync(filePath, vulnerableSource, 'utf8');

    const ws = scanPromptWorkspace(dir);
    const report = auditPrompts(ws, { diff: true, lang: 'en' });

    const ids = new Set(report.findings.map((f) => f.id));
    expect(ids.has('PE-SEC-01')).toBe(true);
    expect(ids.has('PE-STRUCT-01')).toBe(true);
    expect(ids.has('PE-CACHE-01')).toBe(true);
    expect(ids.has('PE-COT-01')).toBe(true);
    expect(ids.has('PE-SLOP-01')).toBe(true);
    expect(ids.has('PE-CONTRA-01')).toBe(true);
    expect(report.score).toBeLessThan(40);

    expect(report.diffs).toHaveLength(1);
    expect(report.diffs[0]?.unifiedDiff).toContain('--- a/src/api/classify.ts');
    expect(report.diffs[0]?.unifiedDiff).toContain('+<output_contract>');
    expect(report.diffs[0]?.unifiedDiff).toContain('+<user_input>');

    // Verify strictly read-only on disk
    expect(readFileSync(filePath, 'utf8')).toBe(vulnerableSource);
  });

  it('scores a clean structured XML-isolated prompt at 100 with zero findings', () => {
    const cleanPrompt = `<instructions>
Classify customer ticket intent into billing, bug, security, or abstain.
</instructions>

<output_contract>
Enforced via API responseSchema. If empty or ambiguous, return {"intent":"abstain"}.
</output_contract>

<user_input>
{{input}}
</user_input>
`;
    const ws = createSyntheticWorkspace(cleanPrompt, 'prompts/clean.md');
    const report = auditPrompts(ws, { diff: true, lang: 'pl' });

    expect(report.score).toBe(100);
    expect(report.findings).toHaveLength(0);
    expect(report.diffs).toHaveLength(0);
  });
});
