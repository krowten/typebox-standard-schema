# Contributing

Issues and pull requests are both welcome. Taking part means following the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Getting set up

```sh
bun install
bun run test       # unit tests, the built package as a consumer sees it, the fuzzer
bun run docs:dev   # the documentation site
```

The library lives in `src/`, one concern per file; `src/index.ts` is the only public entry
point. `docs/` holds the documentation site's pages (Markdown, built by svelte-edda), and
`test/dist-consumer/` compiles a consumer against the built package.

## Before you open a pull request

```sh
CI=true bun run lint
bun run check
bun run test
bun run docs:check   # when you changed docs/
```

`CI=true` makes the lint run every rule, as CI does; some are off in an editor session.
`bun run test` runs three stages: `test:unit` (fast and deterministic), `test:dist`
(rebuilds `dist/` and type-checks a consumer against it) and `test:fuzz` (random schemas
from a fresh seed; replay a failure with `--seed`). CI runs lint, the type check,
`test:unit`, the build, `publint` and the consumer check, but not the fuzzer.

## House rules

- Tests first: add a failing test that captures the behaviour, then make it pass.
- The export surface of `src/index.ts` is curated on purpose. Consumers must never need to
  import `typebox` directly.
- No classes; `type` over `interface` unless TypeScript forces one; module privacy is not
  exporting.
- Comments explain constraints the code can't show.
