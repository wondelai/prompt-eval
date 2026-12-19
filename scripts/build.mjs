import { chmodSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

rmSync('dist', { recursive: true, force: true });

const define = {
  'process.env.PROMPT_EVAL_VERSION': JSON.stringify(pkg.version),
};

await build({
  entryPoints: ['src/cli.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'dist/cli.js',
  sourcemap: false,
  define,
  banner: {
    js: '#!/usr/bin/env node',
  },
});

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'dist/index.js',
  sourcemap: false,
  define,
});

chmodSync('dist/cli.js', 0o755);

execFileSync('npx', ['tsc', '--emitDeclarationOnly', '--declarationMap', 'false', '--outDir', 'dist'], {
  stdio: 'inherit',
});
