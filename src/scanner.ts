import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import type { DiscoveredPromptAsset, PromptWorkspace, SdkCallSite, SdkKind } from './types.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  '.astro',
  '.wrangler',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'coverage',
  'docs-backup',
  'evals',
]);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py']);
const PROMPT_EXTENSIONS = new Set(['.md', '.txt', '.yaml', '.yml', '.json']);
const MAX_FILE_BYTES = 256 * 1024;
const MAX_SCANNED_FILES = 250;

interface SdkPattern {
  sdk: SdkKind;
  method: string;
  regex: RegExp;
}

const SDK_PATTERNS: ReadonlyArray<SdkPattern> = [
  { sdk: 'anthropic', method: 'messages.stream', regex: /\bmessages\.stream\s*\(/g },
  { sdk: 'anthropic', method: 'messages.create', regex: /\bmessages\.create\s*\(/g },
  { sdk: 'openai', method: 'responses.create', regex: /\bresponses\.create\s*\(/g },
  { sdk: 'openai', method: 'chat.completions.create', regex: /\bchat\.completions\.create\s*\(/g },
  { sdk: 'gemini', method: 'generateContentStream', regex: /\bgenerateContentStream\s*\(/g },
  { sdk: 'gemini', method: 'generateContent', regex: /\bgenerateContent\s*\(/g },
  { sdk: 'gemini-decision', method: 'decisions.create', regex: /\bdecisions\.create\s*\(/g },
  { sdk: 'vercel-ai', method: 'streamText', regex: /\bstreamText\s*\(/g },
  { sdk: 'vercel-ai', method: 'streamObject', regex: /\bstreamObject\s*\(/g },
  { sdk: 'vercel-ai', method: 'generateObject', regex: /\bgenerateObject\s*\(/g },
  { sdk: 'vercel-ai', method: 'generateText', regex: /\bgenerateText\s*\(/g },
  { sdk: 'openrouter', method: 'openrouter.api', regex: /openrouter\.ai\/api\/v1/g },
  { sdk: 'jev', method: 'jev.route', regex: /\b(?:jev\.(?:classify|route|extract)|@wondelai\/jev)\b/g },
];

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function detectLanguage(filePath: string): DiscoveredPromptAsset['language'] {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.ts' || ext === '.tsx') {
    return 'typescript';
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return 'javascript';
  }
  if (ext === '.py') {
    return 'python';
  }
  if (ext === '.json') {
    return 'json';
  }
  if (ext === '.yaml' || ext === '.yml') {
    return 'yaml';
  }
  if (ext === '.txt') {
    return 'text';
  }
  return 'markdown';
}

function isDedicatedPromptPath(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/');
  const lower = normalized.toLowerCase();
  if (lower.endsWith('/skill.md') || lower === 'skill.md') {
    return true;
  }
  if (/\.prompt\.(?:md|txt|ts|js|json|ya?ml)$/i.test(lower)) {
    return true;
  }
  if (/(?:^|\/)prompts?\/.+\.(?:md|txt|json|ya?ml)$/i.test(lower)) {
    return true;
  }
  return false;
}

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

function extractInlinePrompts(content: string): string {
  const chunks: Array<string> = [];
  const patterns = [
    /(?:system|systemInstruction|developer|instructions?|prompt)\s*[:=]\s*`([\s\S]{24,8000}?)`/g,
    /(?:system|systemInstruction|developer|instructions?|prompt)\s*[:=]\s*(?:f?"""|f?''')([\s\S]{24,8000}?)(?:"""|''')/g,
    /(?:system|systemInstruction|developer|instructions?|prompt)\s*[:=]\s*(['"])([^\n'"\\]{24,1200})\1/g,
  ];
  for (const re of patterns) {
    for (const match of content.matchAll(re)) {
      const captured = match[2] ?? match[1] ?? '';
      if (captured.trim().length >= 20) {
        chunks.push(captured.trim());
      }
    }
  }
  return chunks.join('\n\n');
}

function extractModelFromWindow(windowText: string): string | null {
  const match = /\bmodel\s*[:=]\s*['"`]([^'"`\n]{3,80})['"`]/.exec(windowText);
  return match?.[1] ?? null;
}

function isInsideSequentialLoop(beforeText: string): boolean {
  const tail = beforeText.slice(-500);
  const hasLoop = /\b(?:for\s*\(|for\s+[a-zA-Z0-9_,\s]+\s+in\s+|while\s*\()/.test(tail);
  const hasParallel = /\b(?:Promise\.all|Promise\.allSettled|asyncio\.gather|pLimit|p-limit)\b/.test(tail);
  return hasLoop && !hasParallel;
}

function extractSdkCalls(filePath: string, content: string): Array<SdkCallSite> {
  const calls: Array<SdkCallSite> = [];
  const lowerPath = filePath.toLowerCase();
  const isOfflineOrBatchContext =
    /(?:cron|batch|worker|queue|job|backfill|ingest|nightly|script|pipeline|sync)/.test(lowerPath)
    || /\b(?:cron|scheduled|backfill|batchJob)\b/i.test(content);
  const isUserFacingRoute =
    /(?:route|api\/|chat|assistant|handler|controller|endpoint|server\/|pages\/api)/.test(lowerPath)
    || /\b(?:Response|NextResponse|res\.json|c\.json|APIRoute|FastAPI|@app\.post)\b/.test(content);

  for (const pattern of SDK_PATTERNS) {
    const regex = new RegExp(pattern.regex.source, 'g');
    for (const match of content.matchAll(regex)) {
      const idx = match.index ?? 0;
      const line = lineNumberAt(content, idx);
      const before = content.slice(Math.max(0, idx - 600), idx);
      const windowText = content.slice(idx, Math.min(content.length, idx + 1800));
      const streaming =
        pattern.method.toLowerCase().includes('stream')
        || /\bstream\s*:\s*true\b/i.test(windowText);
      const hasCaching =
        /\b(?:cache_control|prompt_cache_key|cachedContents|cacheControl|ephemeral)\b/.test(windowText)
        || /\b(?:cache_control|prompt_cache_key|cachedContents)\b/.test(before);
      const hasStructuredOutput =
        pattern.sdk === 'gemini-decision'
        || pattern.method === 'generateObject'
        || pattern.method === 'streamObject'
        || /\b(?:json_schema|response_format|responseSchema|responseMimeType|Output\.object|structured_outputs|zodResponseFormat)\b/.test(
          windowText,
        );
      const hasReasoningConfig =
        /\b(?:thinking|reasoning_effort|reasoning|thinkingConfig|thinkingLevel)\b/.test(windowText);
      const hasMaxTokens =
        /\b(?:max_tokens|max_completion_tokens|maxOutputTokens|maxTokens)\b/.test(windowText);
      const hasMultiToolLoop =
        /\btools\s*[:=]/.test(windowText)
        && /\b(?:while|for)\s*\(/.test(before.slice(-300));
      const inlinePrompt = extractInlinePrompts(windowText) || extractInlinePrompts(before);
      const promptSnippet = inlinePrompt || windowText.slice(0, 400);

      calls.push({
        filePath,
        line,
        sdk: pattern.sdk,
        method: pattern.method,
        model: extractModelFromWindow(windowText),
        streaming,
        hasCaching,
        hasStructuredOutput,
        hasReasoningConfig,
        hasMaxTokens,
        inSequentialLoop: isInsideSequentialLoop(before),
        isOfflineOrBatchContext,
        isUserFacingRoute,
        hasMultiToolLoop,
        promptSnippet,
        estimatedPromptTokens: estimateTokens(promptSnippet),
      });
    }
  }

  return calls;
}

function collectFiles(rootDir: string, currentDir: string, out: Array<string>): void {
  if (out.length >= MAX_SCANNED_FILES) {
    return;
  }
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= MAX_SCANNED_FILES) {
      break;
    }
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.git')) {
        continue;
      }
      collectFiles(rootDir, join(currentDir, entry.name), out);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    const abs = join(currentDir, entry.name);
    const rel = relative(rootDir, abs).replaceAll('\\', '/');
    const ext = extname(entry.name).toLowerCase();
    if (CODE_EXTENSIONS.has(ext) || (PROMPT_EXTENSIONS.has(ext) && isDedicatedPromptPath(rel))) {
      out.push(abs);
    }
  }
}

export function scanPromptWorkspace(rootDir: string, targetPaths?: Array<string>): PromptWorkspace {
  const absRoot = resolve(rootDir);
  const candidateFiles: Array<string> = [];

  if (targetPaths && targetPaths.length > 0) {
    for (const rawTarget of targetPaths) {
      const absTarget = resolve(absRoot, rawTarget);
      if (!existsSync(absTarget)) {
        continue;
      }
      const stats = statSync(absTarget);
      if (stats.isDirectory()) {
        collectFiles(absRoot, absTarget, candidateFiles);
      } else if (stats.isFile()) {
        candidateFiles.push(absTarget);
      }
    }
  } else {
    collectFiles(absRoot, absRoot, candidateFiles);
  }

  const seen = new Set<string>();
  const assets: Array<DiscoveredPromptAsset> = [];
  const allSdkCalls: Array<SdkCallSite> = [];
  let totalEstimatedTokens = 0;

  for (const absPath of candidateFiles) {
    if (seen.has(absPath)) {
      continue;
    }
    seen.add(absPath);

    let stats;
    try {
      stats = statSync(absPath);
    } catch {
      continue;
    }
    if (stats.size > MAX_FILE_BYTES || stats.size === 0) {
      continue;
    }

    let content: string;
    try {
      content = readFileSync(absPath, 'utf8');
    } catch {
      continue;
    }
    if (content.includes('\u0000')) {
      continue;
    }

    const relPath = relative(absRoot, absPath).replaceAll('\\', '/') || absPath;
    const ext = extname(absPath).toLowerCase();
    const isExplicit = Boolean(targetPaths && targetPaths.length > 0);
    const isPromptFile = isDedicatedPromptPath(relPath) || (isExplicit && PROMPT_EXTENSIONS.has(ext));

    if (isPromptFile) {
      const tokens = estimateTokens(content);
      totalEstimatedTokens += tokens;
      assets.push({
        filePath: relPath,
        kind: 'prompt-file',
        language: detectLanguage(relPath),
        content,
        extractedPrompt: content,
        estimatedTokens: tokens,
        lineCount: content.split('\n').length,
        sdkCalls: [],
      });
      continue;
    }

    if (CODE_EXTENSIONS.has(ext)) {
      const sdkCalls = extractSdkCalls(relPath, content);
      const inlinePrompt = extractInlinePrompts(content);
      if (sdkCalls.length === 0 && !isExplicit && !inlinePrompt) {
        continue;
      }
      if (sdkCalls.length === 0 && !isExplicit) {
        continue;
      }
      const promptText = inlinePrompt || sdkCalls.map((c) => c.promptSnippet).join('\n\n') || content;
      const tokens = estimateTokens(promptText);
      totalEstimatedTokens += tokens;
      allSdkCalls.push(...sdkCalls);
      assets.push({
        filePath: relPath,
        kind: 'sdk-file',
        language: detectLanguage(relPath),
        content,
        extractedPrompt: promptText,
        estimatedTokens: tokens,
        lineCount: content.split('\n').length,
        sdkCalls,
      });
    }
  }

  return {
    rootDir: absRoot,
    assets,
    sdkCalls: allSdkCalls,
    totalEstimatedTokens,
  };
}

export function createSyntheticWorkspace(
  content: string,
  filePath = 'prompts/system.md',
): PromptWorkspace {
  const ext = extname(filePath).toLowerCase();
  const isCode = CODE_EXTENSIONS.has(ext);
  const sdkCalls = isCode ? extractSdkCalls(filePath, content) : [];
  const extracted = isCode ? extractInlinePrompts(content) || content : content;
  const tokens = estimateTokens(extracted);
  return {
    rootDir: '.',
    assets: [
      {
        filePath,
        kind: isCode ? 'sdk-file' : 'prompt-file',
        language: detectLanguage(filePath),
        content,
        extractedPrompt: extracted,
        estimatedTokens: tokens,
        lineCount: content.split('\n').length,
        sdkCalls,
      },
    ],
    sdkCalls,
    totalEstimatedTokens: tokens,
  };
}
