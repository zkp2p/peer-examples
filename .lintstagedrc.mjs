import { existsSync } from 'node:fs';
import path from 'node:path';

const root = import.meta.dirname;
const examples = ['branded-extension', 'mpp-merchant-cashout'];
const formattable = /\.(?:[cm]?[jt]s)$/;
const typeInputs = /\.(?:[cm]?[jt]s|json)$/;
const quote = (file) => `"${file}"`;
// Rewritten wholesale by branded-extension/scripts/rebrand.mjs.
const generated = /\.generated\.ts$/;

// One function so steps run in order: format the staged lines (lint-staged
// restages the result), then one whole-project TypeScript lint + typecheck per
// example the staged files belong to. tsc never receives file arguments, so
// tsconfig.json stays in charge. lint-staged hides unstaged hunks meanwhile.
export default {
  '*.{js,mjs,cjs,ts,mts,cts,json}': (files) => {
    const commands = [];
    const sources = files.filter((file) => formattable.test(file) && !generated.test(file));
    if (sources.length > 0) {
      commands.push(`node scripts/format-staged.mjs ${sources.map(quote).join(' ')}`);
    }
    for (const example of examples) {
      const touched = files.some((file) => {
        const relative = path.relative(root, file);
        return relative.startsWith(`${example}${path.sep}`) && typeInputs.test(relative);
      });
      if (!touched) continue;
      if (!existsSync(path.join(root, example, 'node_modules'))) {
        throw new Error(`Run \`npm ci --prefix ${example}\` before committing ${example} changes.`);
      }
      commands.push(`npm --prefix ${example} run --silent lint`);
    }
    return commands;
  },
};
