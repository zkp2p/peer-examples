#!/usr/bin/env node
// Pre-commit hook regression, run in a throwaway clone of HEAD so the caller's
// index and worktree are never touched (safe from a dirty checkout). Installs
// with `npm ci` like a fresh contributor, then commits through the real hook.
// Usage: npm run test:hook [-- <repo>]   (default: this repository)
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const source = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '..'));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'HUSKY'),
);
const example = 'mpp-merchant-cashout';
const deletedFile = `${example}/src/app.ts`;
const unimported = `${example}/src/revenue.test.ts`;
// The module moves to an untracked file whose name needs quoting.
const moved = `${example}/src/app moved.ts`;
const importers = [`${example}/src/server.ts`, `${example}/src/app.test.ts`];

const temp = mkdtempSync(path.join(tmpdir(), 'peer-examples-hook-test-'));
const repo = path.join(temp, 'repo');
/** @param {string} cmd @param {string[]} args */
const run = (cmd, args) => execFileSync(cmd, args, { cwd: repo, env, encoding: 'utf8' });
/** @param {string} cmd @param {string[]} args */
const attempt = (cmd, args) => {
  const started = performance.now();
  const result = spawnSync(cmd, args, { cwd: repo, env, encoding: 'utf8' });
  const ms = Math.round(performance.now() - started);
  return { status: result.status, output: `${result.stdout}${result.stderr}`, ms };
};
const state = () =>
  [['write-tree'], ['diff', '--binary'], ['status', '--porcelain', '-z'], ['rev-parse', 'HEAD']]
    .map((args) => run('git', args))
    .join('\0\0');
/** @param {boolean} ok @param {string} message @param {string} [output] */
const check = (ok, message, output = '') => {
  if (!ok) throw new Error(`${message}\n${output}`);
  console.log(`ok - ${message}`);
};
/** @param {string} message */
const commit = (message) => attempt('git', ['commit', '--quiet', '-m', message]);

let failed = false;
try {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, env, encoding: 'utf8' }).trim();
  execFileSync('git', ['clone', '--quiet', '--no-checkout', source, repo], { env });
  run('git', ['checkout', '--quiet', '--detach', head]);
  run('git', ['config', 'user.name', 'hook regression']);
  run('git', ['config', 'user.email', 'hook-regression@example.invalid']);
  run('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline']);
  run('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline', '--prefix', example]);

  // Negative: stage only the deletions. The untracked copy and the unstaged
  // importer edits make the worktree typecheck, so only an index check fails.
  renameSync(path.join(repo, deletedFile), path.join(repo, moved));
  run('git', ['rm', '--quiet', '--cached', deletedFile]);
  run('git', ['rm', '--quiet', unimported]);
  for (const file of importers) {
    const text = readFileSync(path.join(repo, file), 'utf8');
    writeFileSync(path.join(repo, file), text.replace("from './app.js'", "from './app moved.js'"));
  }
  const masked = attempt('npm', ['--prefix', example, 'run', '--silent', 'lint']);
  check(masked.status === 0, 'worktree lint passes (the deletion is masked on disk)', masked.output);
  const before = state();
  const rejected = commit(`delete ${deletedFile}`);
  check(rejected.status !== 0, 'hook rejects the staged deletion', rejected.output);
  check(/TS2307[^\n]*\.\/app\.js/.test(rejected.output), 'rejection is the missing ./app.js import', rejected.output);
  check(!/npm ci|command not found|ENOENT/.test(rejected.output), 'tools were available', rejected.output);
  check(state() === before, 'index, worktree and HEAD are unchanged');

  // Positive: staging the move and importer edits too makes the commit typecheck.
  run('git', ['add', '--', moved, ...importers]);
  const accepted = commit(`delete ${deletedFile} with importers`);
  check(accepted.status === 0, `hook accepts deletion with importers (${accepted.ms} ms)`, accepted.output);

  // Positive: an ordinary source edit while the formatter config is being edited.
  const revenue = `${example}/src/revenue.ts`;
  const config = '.lintstagedrc.mjs';
  const configPath = path.join(repo, config);
  const originalConfig = readFileSync(configPath, 'utf8');
  const incompleteConfig = `${originalConfig}\nexport const draft = {\n`;
  writeFileSync(configPath, incompleteConfig);
  appendFileSync(path.join(repo, revenue), '// hook regression\n');
  run('git', ['add', '--', revenue]);
  const edited = commit('source edit');
  check(edited.status === 0, `hook accepts a source edit with an unfinished unstaged config (${edited.ms} ms)`, edited.output);
  check(run('git', ['show', `HEAD:${config}`]) === originalConfig, 'the committed config is unchanged');
  check(readFileSync(configPath, 'utf8') === incompleteConfig, 'the unstaged config edit is preserved');

  // Negative: a clean worktree config does not mask a broken staged config.
  run('git', ['add', '--', config]);
  writeFileSync(configPath, originalConfig);
  const configBefore = state();
  const invalidConfig = commit('incomplete staged config');
  check(invalidConfig.status !== 0 && /Failed to read config from file/.test(invalidConfig.output), 'hook rejects an unfinished staged config', invalidConfig.output);
  check(state() === configBefore, 'index, worktree and HEAD are unchanged');
  run('git', ['restore', '--staged', '--', config]);

  // Negative: a staged import whose export exists only as an unstaged edit in
  // another file (lint-staged leaves that file's worktree copy in place).
  const server = path.join(repo, importers[0]);
  writeFileSync(server, `import { missingThing } from './revenue.js'\nvoid missingThing\n${readFileSync(server, 'utf8')}`);
  run('git', ['add', '--', importers[0]]);
  appendFileSync(path.join(repo, revenue), 'export const missingThing = 1\n');
  const unstagedFix = attempt('npm', ['--prefix', example, 'run', '--silent', 'lint']);
  check(unstagedFix.status === 0, 'worktree lint passes (an unstaged edit masks the error)', unstagedFix.output);
  const maskedBefore = state();
  const staleImport = commit('import an unstaged export');
  check(staleImport.status !== 0 && /TS2305[^\n]*missingThing/.test(staleImport.output), 'hook rejects the staged import error', staleImport.output);
  check(state() === maskedBefore, 'index, worktree and HEAD are unchanged');
  run('git', ['reset', '--quiet', '--hard']);

  // Positive: untracking a doc that has local-only edits, next to a staged TS
  // change, keeps the file and its edits on disk.
  const doc = `${example}/README.md`;
  run('git', ['rm', '--quiet', '--cached', doc]);
  appendFileSync(path.join(repo, doc), 'local-only line\n');
  const docText = readFileSync(path.join(repo, doc), 'utf8');
  appendFileSync(path.join(repo, revenue), '// beside an untracked doc\n');
  run('git', ['add', '--', revenue]);
  const untracked = commit('untrack a doc beside a source edit');
  check(untracked.status === 0, `hook accepts untracking a doc beside a source edit (${untracked.ms} ms)`, untracked.output);
  check(readFileSync(path.join(repo, doc), 'utf8') === docText, 'untracked doc keeps its local-only edits');

  // Positive: a name with a double quote and a space reaches the formatter
  // intact. Staged lines are formatted in the index; an unstaged hunk stays
  // unstaged and unformatted.
  const quoted = `${example}/src/say "hi" now.ts`;
  const quotedPath = path.join(repo, quoted);
  const padding = '//\n'.repeat(4);
  writeFileSync(quotedPath, `export const quotedA={a:1}\n${padding}`);
  run('git', ['add', '--', quoted]);
  appendFileSync(quotedPath, 'export const quotedB={b:2}\n');
  const quotedCommit = commit('quoted file name');
  check(quotedCommit.status === 0, `hook accepts a quoted file name (${quotedCommit.ms} ms)`, quotedCommit.output);
  const formatted = `export const quotedA = { a: 1 }\n${padding}`;
  check(run('git', ['show', `HEAD:${quoted}`]) === formatted, 'quoted file is formatted in the index');
  check(readFileSync(quotedPath, 'utf8') === `${formatted}export const quotedB={b:2}\n`, 'its unstaged line stays unformatted on disk');
  check(run('git', ['diff', '--name-only', '-z']) === `${quoted}\0`, 'its unstaged line stays unstaged');

  // Negative: a type error in the quoted file is linted and rejected.
  writeFileSync(quotedPath, `${formatted}export const quotedC: number = 'x'\n`);
  run('git', ['add', '--', quoted]);
  const quotedBefore = state();
  const quotedError = commit('quoted file type error');
  check(quotedError.status !== 0 && /say "hi" now\.ts[^\n]*TS2322/.test(quotedError.output), 'hook rejects a type error in a quoted file', quotedError.output);
  check(state() === quotedBefore, 'index, worktree and HEAD are unchanged');
  run('git', ['reset', '--quiet', '--hard']);

  // Negative: root tooling is linted, not just formatted.
  appendFileSync(path.join(repo, 'scripts', 'format-staged.mjs'), 'const unusedRootLocal = 1;\n');
  run('git', ['add', '--', 'scripts/format-staged.mjs']);
  const tooling = commit('root tooling violation');
  check(tooling.status !== 0 && /format-staged\.mjs[^\n]*TS6133/.test(tooling.output), 'hook rejects a root tooling lint error', tooling.output);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  failed = true;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
