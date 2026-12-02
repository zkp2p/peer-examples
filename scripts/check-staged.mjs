#!/usr/bin/env node
// Pre-commit step after lint-staged has formatted and restaged. lint-staged
// skips deletions and restores unstaged work when it finishes, so tsc on the
// worktree would test the wrong tree. For each project (example, or root
// tooling) with a staged TS/JS/JSON change, including deletions and renames,
// run its `npm run lint` on a private snapshot of the Git index whose
// node_modules link to the installed ones.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const examples = ['branded-extension', 'mpp-merchant-cashout'];
const typeInputs = /\.(?:[cm]?[jt]sx?|json)$/;

/** @param {string[]} args */
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
// --no-renames lists both sides of a rename.
const staged = git(['diff', '--cached', '--name-only', '--no-renames', '-z'])
  .split('\0')
  .filter((file) => typeInputs.test(file));
const projects = new Set(
  staged.map((file) => examples.find((example) => file.startsWith(`${example}/`)) ?? ''),
);
if (projects.size === 0) process.exit(0);
for (const example of examples) {
  if (projects.has(example) && !existsSync(path.join(root, example, 'node_modules'))) {
    console.error(`Run \`npm ci --prefix ${example}\` before committing ${example} changes.`);
    process.exit(1);
  }
}

const temp = mkdtempSync(path.join(tmpdir(), 'peer-examples-index-'));
const cleanup = () => rmSync(temp, { recursive: true, force: true });
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
  process.on(signal, () => {
    cleanup();
    process.exit(1);
  });
}
let failed = false;
try {
  const tree = path.join(temp, 'tree');
  git(['checkout-index', '--all', `--prefix=${tree}${path.sep}`]);
  for (const dir of ['', ...examples]) {
    const modules = path.join(root, dir, 'node_modules');
    if (existsSync(modules) && existsSync(path.join(tree, dir))) {
      symlinkSync(modules, path.join(tree, dir, 'node_modules'), 'dir');
    }
  }
  for (const project of projects) {
    // A project deleted as a whole has nothing left to check.
    if (!existsSync(path.join(tree, project, 'package.json'))) continue;
    const name = project || 'root tooling';
    // Private build info: the worktree lint cache records other paths.
    const buildInfo = path.join(temp, `${project || 'root'}.tsbuildinfo`);
    try {
      execFileSync(
        'npm',
        ['--prefix', path.join(tree, project), 'run', '--silent', 'lint', '--', '--tsBuildInfoFile', buildInfo],
        { stdio: 'inherit' },
      );
    } catch {
      console.error(`${name}: staged changes do not pass \`npm run lint\` (checked against the Git index).`);
      failed = true;
    }
  }
} finally {
  cleanup();
}
process.exit(failed ? 1 : 0);
