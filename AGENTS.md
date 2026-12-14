# next-datadog

Datadog logging and RUM for Next.js

## Stack and commands

TypeScript ESM library published to npm as `@gregrickaby/next-datadog`. Vitest, oxlint, oxfmt, lefthook. Node is the latest LTS, set in `.nvmrc`. Dependencies use caret ranges, never pinned. Before any `npm i`, run `ncu -u` so every dependency is the latest. `next`, `dd-trace`, `server-only`, `@datadog/browser-logs`, `@datadog/browser-rum-slim`, and `@datadog/browser-rum-nextjs` are peer dependencies, also installed as devDependencies for tests.

- `npm run check`: typecheck, `oxlint`, `vitest run --coverage` (95% minimum for statements, branches, functions, and lines; raise it, never lower it), `oxfmt --check`. The fast checks. lefthook runs it before each push.
- `npm run format`: `oxfmt`. lefthook also fixes lint and format on staged files before each commit.
- `npm run build`: `tsc -p tsconfig.build.json`, ESM and `.d.ts` into `dist/`. CI and `prepublishOnly` run it; never run it locally except to check the package.
- No dev server and no Pages site.
- Release: bump `version` in `package.json`, commit, tag `vX.Y.Z`, push the tag. `.github/workflows/release.yml` runs `npm publish` through npm trusted publishing (OIDC, no token). The trusted publisher can only be added on npmjs.com after the package exists, and the repo must be public for provenance.

## Layout

- `src/`: library code and its `*.test.ts` files. Each public entry point is a file in `src/` and an `exports` entry in `package.json` (`./server`, `./config`, `./client`). Relative imports use `.js` specifiers (NodeNext). No DOM types: `src/client.ts` reads `location` and `navigator` from `globalThis` through local interfaces. Node globals typecheck through `next`'s typings, which pull in `@types/node`.
- `tools/`: Node scripts, if any. Typechecked with `tsconfig.tools.json`, which also covers tests.

## ADRs

Architecture decision records live in `docs/adr/`, from `docs/adr/template.md`, named `NNNN-short-slug.md`. Link each one here next to the rule it backs. Update a record in place when its decision changes.

## Review

`code-review` reads this section. GitHub runs the same review on Opus when a PR opens, reopens, or leaves draft (`.github/workflows/claude-code-review.yml`, skipped when CI would skip), and `.github/workflows/claude.yml` answers `@claude` in issues and PR comments; comment `@claude review` for another pass. Both sign in with the `CLAUDE_CODE_OAUTH_TOKEN` secret. Answer the review's comments like any other.

- Review `.ts`, `.json`, `.yml`, and Markdown. Skip `package-lock.json`.
- Blockers: breaking or removing an export, coverage below 95%, a runtime `dependencies` entry where a peer dependency belongs.
- Checks: `~/.claude/scripts/verify.sh` (runs lint fixes if present, format, then check).
- QA: no browser QA. The package check is `npm pack --dry-run` (only `dist/`, `README.md`, `LICENSE`, `package.json`) plus the tests.

## Commits

- Ships by PR: work on a branch (`issue-<n>`), open a PR with `gh pr create`, and never commit or push to `main`. Greg reviews and merges.
- CI runs checks, the build, and `npm pack --dry-run` on each PR. A pushed `v*` tag publishes to npm.
- Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`.
