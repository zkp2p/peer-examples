# Agent guide

Each example is self-contained in its own folder with its own npm lockfile.
The root `package.json` only holds contributor tooling (Husky + lint-staged).

## Gates

- The `Required` check in `.github/workflows/ci.yml` must be green before a
  merge. It covers install, lint, typecheck and tests for every example. A
  failed or cancelled CI job blocks the merge.
- Trust CI for repo state. Don't treat a local run as a substitute for it.
- Run `npm ci` at the root to install the pre-commit hook, and run `npm ci`
  inside each example you change. On staged files, the hook formats the staged
  TS/JS lines with the example's TypeScript formatter and restages them. It
  then runs `npm run lint` (TypeScript lint diagnostics plus a full typecheck,
  zero errors) once for each example you touched.
- Don't use `git commit --no-verify` or otherwise skip the hook. Fix what it
  reports.
- Prefer lint and types for catching mistakes. Write unit tests for real logic
  (parsing, error mapping, amounts, state), not assertions that a mock was
  called.
