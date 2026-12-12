# next-datadog

Datadog logging and RUM for Next.js

## Stack and commands

TypeScript, Vite, Vitest, CSS modules, oxlint, oxfmt, lefthook. Node is the latest LTS, set in `.nvmrc`. Dependencies use caret ranges, never pinned. Before any `npm i`, run `ncu -u` so every dependency is the latest.

- `npm run dev`: dev server.
- `npm run check`: typecheck, `oxlint`, `vitest run --coverage` (95% minimum for statements, branches, functions, and lines; raise it, never lower it), `oxfmt --check`. The fast checks. lefthook runs it before each push.
- `npm run format`: `oxfmt`. lefthook also fixes lint and format on staged files before each commit.
- `npm run build`: CI only. Never run it locally.
- Deploy: `.github/workflows/pages.yml` publishes `dist` to GitHub Pages on each push to `main`. The repo stays private until launch; the Pages site is public.

## Layout

- `src/`: app code and its `*.test.ts` files. Styles in `*.module.css`. No Node types (`tsconfig.json`).
- `tools/`: Node scripts. Typechecked with `tsconfig.tools.json`, which also covers tests and `vite.config.ts`.

## ADRs

Architecture decision records live in `docs/adr/`, from `docs/adr/template.md`, named `NNNN-short-slug.md`. Link each one here next to the rule it backs. Update a record in place when its decision changes.

## Review

`code-review` reads this section.

- Review `.ts`, `.json`, `.yml`, `.css`, `.html`, and Markdown. Skip `package-lock.json`.
- Blockers: the page throws, a runtime dependency ships without a reason, coverage drops below 95%.
- Checks: `~/.claude/scripts/verify.sh` (runs lint fixes if present, format, then check).
- QA: `qa` in Claude in Chrome, desktop and phone emulation.

## Commits

`commit` reads this section.

- Push to `main`. CI runs checks and the build; Pages deploys.
- Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`.
