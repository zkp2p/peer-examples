// Formats the staged lines; lint-staged restages the result. It runs with its
// default backup stash and hides unstaged hunks of partially staged files.
// A static command makes lint-staged append each staged path as its own argv
// entry, so names with quotes or spaces reach the script intact. The script
// skips generated files itself.
// Lint and typecheck run afterwards in scripts/check-staged.mjs, once per
// touched project, against a snapshot of the Git index rather than the
// worktree (which lint-staged has restored by then).
export default {
  '*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}': 'node scripts/format-staged.mjs',
};
