const formattable = /\.(?:[cm]?[jt]sx?)$/;
/** @param {string} file */
const quote = (file) => `"${file}"`;
// Rewritten wholesale by branded-extension/scripts/rebrand.mjs.
const generated = /\.generated\.ts$/;

// Formats the staged lines; lint-staged restages the result. It runs with its
// default backup stash and hides unstaged hunks of partially staged files.
// Lint and typecheck run afterwards in scripts/check-staged.mjs, once per
// touched project, against a snapshot of the Git index rather than the
// worktree (which lint-staged has restored by then).
export default {
  '*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}': (/** @type {string[]} */ files) => {
    const sources = files.filter((file) => formattable.test(file) && !generated.test(file));
    return sources.length > 0 ? [`node scripts/format-staged.mjs ${sources.map(quote).join(' ')}`] : [];
  },
};
