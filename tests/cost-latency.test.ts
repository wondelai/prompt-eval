import { describe, expect, it } from 'bun:test';
import { analyzeCost } from '../src/cost.js';
import { analyzeLatency } from '../src/latency.js';
import { createSyntheticWorkspace } from '../src/scanner.js';

describe('analyzeCost and analyzeLatency', () => {
  it('flags missing caching, batch opportunity, frontier routing waste, sequential loop waterfall, and non-streaming route', () => {
    const longPrefix = 'Static domain rule and schema specification. '.repeat(130);
    const code = `
      export async function POST(req: Request, client: any, rows: string[]) {
        for (const row of rows) {
          await client.messages.create({
            model: 'claude-5-5-opus',
            thinking: { type: 'enabled', budget_tokens: 4000 },
            system: \`${longPrefix} Classify customer ticket intent into billing or bug.\`,
            messages: [{ role: 'user', content: row }],
          });
        }
        return Response.json({ ok: true });
      }
    `;

    const ws = createSyntheticWorkspace(code, 'src/api/cron-triage.ts');
    const costReport = analyzeCost(ws, { callsPerDay: 2000, lang: 'en' });
    const costIds = new Set(costReport.findings.map((f) => f.id));

    expect(costIds.has('PE-COST-CACHE')).toBe(true);
    expect(costIds.has('PE-COST-BATCH')).toBe(true);
    expect(costIds.has('PE-COST-ROUTING')).toBe(true);
    expect(costIds.has('PE-COST-MAXTOK')).toBe(true);
    expect(costReport.estimatedSavingsPct).toBeGreaterThanOrEqual(70);
    expect(costReport.projections.some((p) => p.model === 'Gemini Decision 2' && p.outputPerMtok === 0)).toBe(true);
    expect(costReport.projections.some((p) => p.model.includes('Jev'))).toBe(true);
    expect(costReport.projections.some((p) => p.model.includes('Gemini 4 Neon'))).toBe(true);

    const routingFinding = costReport.findings.find((f) => f.id === 'PE-COST-ROUTING');
    expect(routingFinding?.fix).toContain('Gemini Decision 2');
    expect(routingFinding?.fix).toContain('Jev');

    const latencyReport = analyzeLatency(ws, { lang: 'en' });
    const latIds = new Set(latencyReport.findings.map((f) => f.id));
    expect(latIds.has('PE-LAT-WATERFALL')).toBe(true);
    expect(latIds.has('PE-LAT-STREAM')).toBe(true);
    expect(latIds.has('PE-LAT-TTFT')).toBe(true);
    expect(latencyReport.estimatedOptimizedP95Ms).toBeLessThan(latencyReport.estimatedBaselineP95Ms);
  });

  it('recognizes Gemini Decisions API calls without false-positive streaming or max_tokens warnings', () => {
    const code = `
      export async function POST(req: Request, client: any, ticket: string) {
        const decision = await client.decisions.create({
          model: 'gemini-decision-2',
          input: ticket,
          questions: {
            queue: { type: 'choice', instructions: 'Select queue' },
          },
        });
        return Response.json(decision);
      }
    `;

    const ws = createSyntheticWorkspace(code, 'src/api/triage-route.ts');
    expect(ws.sdkCalls).toHaveLength(1);
    expect(ws.sdkCalls[0]?.sdk).toBe('gemini-decision');
    expect(ws.sdkCalls[0]?.hasStructuredOutput).toBe(true);

    const costReport = analyzeCost(ws, { callsPerDay: 2000, lang: 'en' });
    const costIds = new Set(costReport.findings.map((f) => f.id));
    expect(costIds.has('PE-COST-MAXTOK')).toBe(false);

    const latencyReport = analyzeLatency(ws, { lang: 'en' });
    const latIds = new Set(latencyReport.findings.map((f) => f.id));
    expect(latIds.has('PE-LAT-STREAM')).toBe(false);
  });
});
