#!/usr/bin/env node
// Lints the root tooling (tsconfig.json) with an installed example's
// TypeScript and @types/node, so the root adds no compiler dependency.
// Extra arguments go to tsc.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const modules = ['mpp-merchant-cashout', 'branded-extension']
  .map((example) => path.join(root, example, 'node_modules'))
  .find((dir) => existsSync(path.join(dir, 'typescript')) && existsSync(path.join(dir, '@types', 'node')));
if (!modules) {
  console.error('Install an example first: npm ci --prefix mpp-merchant-cashout');
  process.exit(1);
}
const tsc = path.join(modules, 'typescript', 'bin', 'tsc');
const args = [tsc, '-p', root, '--typeRoots', path.join(modules, '@types'), ...process.argv.slice(2)];
const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(status ?? 1);
