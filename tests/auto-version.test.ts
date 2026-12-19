import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'bun:test';

const scriptPath = resolve(import.meta.dirname, '../scripts/auto-version.mjs');

function compute(current: string, messages: Array<string>): string {
  return execFileSync(
    // Node, not process.execPath (Bun under `bun test`): these scripts ship and run on Node.
    'node',
    [scriptPath, '--compute', current, '--messages', JSON.stringify(messages)],
    { encoding: 'utf8' },
  ).trim();
}

describe('auto-version.mjs', () => {
  it('bumps patch, minor, and breaking semver versions correctly', () => {
    expect(compute('0.1.0', ['fix: handle empty prompt'])).toBe('0.1.1');
    expect(compute('0.1.0', ['feat: add openrouter pricing'])).toBe('0.2.0');
    expect(compute('1.2.3', ['feat!: remove legacy flag'])).toBe('2.0.0');
  });
});
