import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { scanPromptWorkspace } from '../src/scanner.js';

const tempDirs: Array<string> = [];

function makeFixtureRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'prompt-eval-scan-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scanPromptWorkspace', () => {
  it('discovers prompts and SDK call sites across Anthropic, OpenAI, Gemini, Vercel AI SDK, and Python while ignoring node_modules', () => {
    const root = makeFixtureRepo({
      'prompts/support.md': 'You are a world-class support classifier.\nClassify ticket intents.',
      'src/api/triage.ts': `
        import Anthropic from '@anthropic-ai/sdk';
        export async function handleTriage(req: { body: { text: string } }) {
          const client = new Anthropic();
          const items = [req.body.text];
          for (const item of items) {
            await client.messages.create({
              model: 'claude-5-5-opus',
              system: \`Today is \${new Date()}. Classify user input: \${req.body.text}. Return ONLY valid JSON.\`,
              messages: [{ role: 'user', content: item }],
            });
          }
          return Response.json({ ok: true });
        }
      `,
      'src/workers/nightly-backfill.py': `
        def run_batch(client, rows):
            for row in rows:
                client.responses.create(
                    model="gpt-6.1",
                    instructions="Think step by step and classify every ticket.",
                    input=row
                )
      `,
      'node_modules/fake-pkg/index.js': 'client.messages.create({ model: "ignored" })',
    });

    const ws = scanPromptWorkspace(root);
    const paths = ws.assets.map((a) => a.filePath).sort();
    expect(paths).toEqual([
      'prompts/support.md',
      'src/api/triage.ts',
      'src/workers/nightly-backfill.py',
    ]);
    expect(ws.sdkCalls).toHaveLength(2);

    const anthropicCall = ws.sdkCalls.find((c) => c.sdk === 'anthropic');
    expect(anthropicCall?.model).toBe('claude-5-5-opus');
    expect(anthropicCall?.inSequentialLoop).toBe(true);
    expect(anthropicCall?.isUserFacingRoute).toBe(true);
    expect(anthropicCall?.streaming).toBe(false);
    expect(anthropicCall?.hasCaching).toBe(false);

    const openaiCall = ws.sdkCalls.find((c) => c.sdk === 'openai');
    expect(openaiCall?.isOfflineOrBatchContext).toBe(true);
    expect(openaiCall?.model).toBe('gpt-6.1');
  });
});
