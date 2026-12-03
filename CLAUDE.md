# typebox-standard-schema

Standard Schema v1 wrapper over typebox 1.x with readOnly/writeOnly schema
projections. Schemas compose by value (self-contained trees, no registry);
recursive types use `Type.Cyclic`. Source lives in `src/`, one concern per
file; `src/index.ts` is the only public entry point and its export surface is
curated on purpose — consumers must never import `typebox` directly.

## Tooling

Use Bun, not Node.js/npm:

- `bun install` — dependencies
- `bun run test` — everything below in order, stopping at the first failure:
  - `bun run test:unit` (= `bun test`) — unit, type-level and seeded property
    tests (bun:test, colocated as `src/*.test.ts`); fast and deterministic, the
    one CI and `prepublishOnly` run
  - `bun run test:dist` (= `check:dist`) — the built package seen by a consumer
  - `bun run test:fuzz` — the random-seed fuzzer (see below)
- `bun run check` — typecheck (`tsc --noEmit`)
- `bun run check:dist` — rebuild, then typecheck `test/dist-consumer/` — a
  consumer stand that imports the package by name (through `exports`, no
  `paths`) and asserts `StandardSchemaV1.InferInput/InferOutput` still resolve
  against the *built* `dist/`. It is excluded from the root tsconfig on
  purpose: importing the built package pulls `dist/index.d.mts` into the
  program alongside `src/augment.ts`.
- `bun run test:fuzz` — property-based fuzzer (`test/fuzz/`): random schemas and
  data from a fresh seed each run, checked against every projection;
  `--count N`, `--seed S` (replay), `--mode strict|broad`. Exit code 1 on any
  failure, each printed shrunk with a runnable repro. `src/property.test.ts`
  runs the same generator on fixed seeds as part of `test:unit`.
- `bun run lint` / `bun run lint:fix` — ESLint (@antfu config)
- `bun run build` — bundle `dist/` via tsdown (single ESM file + rolled-up
  declarations)
- `bun run docs:dev` / `bun run docs:build` / `bun run docs:preview` /
  `bun run docs:check` — the documentation site, built by svelte-edda from
  plain Markdown in `docs/` (one `<slug>.md` per page; `index.md` is the
  landing page). Sidebar order and groups, header links and site metadata are
  in `svelte-edda.config.ts`; each page's `<title>` (`title`), sidebar name
  (`sidebar`) and meta description (`description`) are in its frontmatter.
  Link between pages by file (`./validation.md#pipeline`); `docs:check`
  fails on a broken link or anchor. `docs/_public/` is copied to the site
  root (favicon, social card), `docs/_theme/theme.css` sets the accent color.
  The build goes to `dist-docs/` and includes search, `sitemap.xml`,
  `llms.txt`, `llms-full.txt` and a `.md` copy of every page. Search only
  works on a built site (`docs:build` then `docs:preview`), not in `docs:dev`.
  `.github/workflows/pages.yml` checks and builds it on every push and
  deploys only while the repository is public.

## Code style

- No classes.
- `type` over `interface` — interfaces only where TypeScript forces them
  (declaration merging in `src/augment.ts`; lazy member evaluation for the
  self-referential `StandardProps` in `src/standard.ts`); enforced by
  `ts/consistent-type-definitions`.
- No `_`-prefix pseudo-privacy: module privacy = not exporting.
- Relative imports are extension-less (tsdown bundles; tsc only typechecks).

## Docs

The site built from `docs/` is the documentation: every export, option, behaviour
and error is described there, with a page per framework integration. The
README is what npm and GitHub show: a short landing page (what the package
does, install, a runnable quick start, the feature list, links into the
site). When behaviour changes, update the site; update the README too when the
change touches its quick start, feature list or links.

## Project conventions

- `prepublishOnly` runs the full gate: lint + typecheck + tests + build +
  publint + a check that `declare module 'typebox'` survived the declaration
  rollup + the `test/dist-consumer` compile against that build. Never publish
  around it: the src-level tests stay green against a stale or broken `dist/`,
  and a consumer only sees the built types.
- Releases go out from CI only: pushing a `v*` tag that matches `version` in
  `package.json` runs `.github/workflows/release.yml`, which stages the
  release on npm with provenance (`npm stage publish`, `prepublishOnly`
  included) for the maintainer to approve. Never `npm publish` locally.
- `bun.lock` must reference the public npm registry only — regenerate against
  it if an install rewrites tarball URLs to a private mirror.
