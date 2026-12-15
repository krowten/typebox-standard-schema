# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org) (0.x — minor may break).

## [0.6.0] — 2026-12-15

### Changed

- **A field a projection cuts is dropped whatever its value.** It used to be
  checked against its own schema before being removed, so
  `Type.Write(Type.Object({ id: Type.Readonly(Type.String({ format: 'uuid' })), name: Type.String() }))`
  rejected `{ id: '', name: 'n' }` — the empty hidden field a form sends for a
  new record — although a valid `id` was dropped without a word. Now both are
  dropped. The data is still checked as the full schema sees it first, so a
  cut field matches union branches as before; only when that check fails is
  it run again with every cut field accepting any value, and the result must
  pass the first check. Data that fails for another reason no longer reports
  the cut field among its issues. A cut field under a `oneOf` is still
  checked, since it decides how many branches match.

## [0.5.1] — 2026-12-15

### Fixed

- **A default on a composite schema makes its field optional in the input
  type.** `Type.Union`, `Type.Array`, `Type.Object` and `Type.Tuple` recorded
  their `default`, but the input and output types lost it, so a field typed
  `Type.Union([Type.Literal('a'), Type.Literal('b')], { default: 'a' })` was
  required on input even though validation fills it in. `Type.Intersect` and
  `Type.Record` now record their `default` too.

## [0.5.0] — 2026-12-08

### Changed

- **Undeclared keys are dropped from the validated value.** An object schema
  that lists its keys and says nothing about the rest (no
  `additionalProperties`, no `unevaluatedProperties`) now returns only the
  keys it declares, at any depth, as Zod's and Valibot's objects and TypeBox's
  own `Value.Parse` do. `validate(Type.Object({ name: Type.String() }),
  { name: 'x', role: 'admin' })` used to return `role` too, which a handler
  spreading the result into a database call would pass on. Declarations add
  up across intersection members, the union variants the value matches and
  the `Type.Dependent` branch taken; a `contains` only tests the items and
  drops nothing. A `Type.Record` with a key pattern (`Type.Number()` keys)
  drops the keys its pattern doesn't match. **Upgrading:** where undeclared
  keys are wanted, say so with `additionalProperties: true`.
- **`Type.Codec` values are decoded by validation.** `validate`, `parse` and
  `~standard.validate` return what the decode callbacks make of the checked
  value, and the output type says so; they used to return the encoded value,
  to be decoded with `Value.Decode`. A decode callback that throws throws out
  of `validate`. **Upgrading:** drop the `Value.Decode` call after
  validation.
- **A failed union reports one issue** — the issues of the one branch the
  value can only have meant, or a single `anyOf` issue — in every schema, not
  only recursive ones. A branch is also ruled out by a literal of the value's
  own type that differs, so `'nope'` against `Type.Union([Type.String({
  format: 'url' }), Type.Literal('')])` gets the `format` issue alone.
- **The input and output types of validation differ** where it fills a
  default or decodes a codec: a property with a `default` is optional in
  `StandardSchemaV1.InferInput` and always present in `InferOutput`,
  `Type.Optional` or not. `validate` and `parse` return the output type. A
  SvelteKit form with a `Type.Boolean({ default: false })` checkbox now
  compiles.
- **Named schemas are emitted as definitions.** A schema with an `$id` below
  the root now goes to `$defs` (`definitions` in draft-07,
  `components.schemas` in OpenAPI 3.0 with `components`) under that name, and
  every place it occurs becomes a `$ref` to it, as Zod, Valibot and ArkType
  emit named types. It used to stay inline, named at its first occurrence
  only. Two different shapes under one name are numbered (`User`, `User_2`);
  `keepIds: false` still inlines everything unnamed. A definition name a URI
  fragment cannot hold (`#`, `%`, a space, non-ASCII) is percent-encoded in
  its `$ref`; it used to be written raw.
- **`Type.BigInt` has a JSON Schema** instead of an error: a decimal string,
  `{ type: 'string', pattern: '^-?[0-9]+$', 'x-native-type': 'bigint' }`.
  Validation converts a decimal string or an exact integer number to a
  `bigint`.

- **The input is no longer copied up front.** Every stage copies only what
  it changes, so the result shares what needed no change with the input, and
  valid data that needs no change comes back as the very object passed in, as
  TypeBox's compiled `Parse` does. A second compiled check tells whether any
  undeclared key is there to drop. Valid data validates several times faster.
  The input is still never written to. **Upgrading:** code that changes the
  result in place and expects the input to stay as it was should copy the
  result first. Class instances and `Date`s under `Type.Any`/`Type.Unknown`
  come back as they are, not as plain-object copies.

### Added

- `Type.Date()`: an RFC 3339 date-time string or a `Date` in, a `Date` out;
  JSON Schema `{ type: 'string', format: 'date-time', 'x-native-type': 'date' }`.
- `errorMessage` on any schema (a string, or a function of the issue run on
  every validation) and `setErrorMessage()` for every issue. A missing field
  takes the field's own message.
- `trim: true` on `Type.String`: the string is trimmed before it is checked.
- `InferInput<T>`, `InferOutput<T>`, `TDate` and `ErrorMessage` types.

## [0.4.1] — 2026-12-05

### Fixed

- **`Type.Evaluate`, `Type.Index` and `Type.Interface` of one projection are
  typed as that projection.** At runtime `Type.Evaluate(Type.Read(User))`,
  `Type.Index(Type.Read(User), ['profile'])` and
  `Type.Interface([Type.Read(User)], {})` stay read projections, but their
  static type was the full schema's, so `validate`, `parse` and
  `StandardSchemaV1.InferOutput` left out the `readOnly` fields the data
  still had. `Type.Interface` with properties of its own is a full schema in
  both, as before.

## [0.4.0] — 2026-12-05

### Changed

- **A projection nested in a full schema keeps its own shape.** A full schema
  validates as its write projection, and that projection used to reach into a
  nested `Type.Read` as well: `Type.Array(Type.Read(User))`,
  `Type.Object({ user: Type.Read(User) })` or
  `Type.Union([Type.Read(User), Type.Null()])` lost `id` and every other
  `readOnly` field, and `~standard.jsonSchema.output()` forbade them. Now the
  write projection of a full schema stops at a nested `Type.Read`/`Type.Write`
  (or a `Partial`/`Required`/`Pick`/`Omit` of one): its users keep `id` and
  still lose `password`. Validation, `~standard.jsonSchema` and the static
  types (`validate`, `parse`, `StandardSchemaV1.InferInput`/`InferOutput`)
  all follow. `readOnly` fields of the outer schema are still cut.
  - An explicit `Type.Read`/`Type.Write` around the whole tree projects every
    node as before, so a `writeOnly` field never reaches a read result.
  - `Type.Composite` and `Type.Evaluate` merge a projection into a new object,
    which is projected as a whole, as before. Project the merge instead:
    `Type.Read(Type.Composite([User, Extra]))`.
  - **Upgrading:** a request body that nests `Type.Read(X)` now accepts and
    keeps a client-supplied `readOnly` field inside it. Nest `X` or
    `Type.Write(X)` in input schemas.

## [0.3.0] — 2026-12-03

### Security

- **A cut field no longer survives nested choices.** A declaration nested
  inside the cutting field's own union branch (a `Type.Record` in a union
  inside an intersection inside a union), a `Type.Dependent` inside a union,
  or a record beside a union branch the value surely matches could keep a
  `writeOnly` field in a `Type.Read` result, or a client-supplied `readOnly`
  one in a `Type.Write` result. Every node now carries the full path of
  choices it was reached through, and only a declaration on an alternative
  path, one that really applies, keeps a key another node cut.
- **A property and a pattern covering the same key both apply.** With
  `properties` and a matching `patternProperties` (or two matching patterns)
  on one object, only the first schema was walked, so marks in the other
  were never cut.
- **Nested cuts survive `Type.Composite` and `Type.Evaluate`.** A property
  merged from a projection and another member (`Composite([Type.Read(User),
  Type.Object({ profile: ... })])`) lost the keys the projection had cut
  below it, and an intersection TypeBox distributes over a union lost the
  `readOnly`/`writeOnly` marks of the merged properties.
- **A projection rejects what the full schema rejects, under `oneOf`.** A
  definition reached both outside and inside a `oneOf`, or through another
  definition, let the projection accept a value with no matching branch.
- **`~standard.jsonSchema.output()` forbids what validation removes.** A key
  another union branch cuts, or a key a `Type.Dependent`'s `if` marks, is now
  refused on the branches that do not declare it.
- **A cut field's default is not applied.** It could make the value match a
  sibling union branch where the field is ordinary, and come back in the
  result; a default function ran on every validation for nothing.
- **Shared subschemas are walked once.** Building on a schema that reuses a
  subschema at every level (`{ a: X, b: X }`, twenty levels deep) took time
  exponential in the depth in `Type.Read` with a `suffix`, `Type.Partial`
  and every factory call.

### Changed

- **`Type.Override` of a projection stays that projection**, like
  `Type.Pick` and `Type.Partial`: `Type.Override(Type.Read(User), { ... })`
  validates as a read projection instead of a new full schema (which
  validated as its write shape and cut `readOnly` fields).
- **`Type.Partial`, `Type.Required`, `Type.Pick`, `Type.Omit` and
  `Type.Evaluate` refuse a schema not built by `Type` and not adopted**, with
  the `TypeError` `Type.Composite` already threw. TypeBox dropped such a
  schema silently (a `Pick` of it came back empty).
- **`Type.Read` and `Type.Write` project `Type.Cyclic` definitions in the
  static types too.**

### Fixed

- A failed validation always reports at least one issue: a `Type.Refine`
  over a union or intersection beside a recursive schema, and a pattern
  property beside a declared one, came back with `errors: []`.
- Error reporting on a deep invalid value for a recursive adopted `oneOf`,
  or an intersection with `unevaluatedProperties`, no longer walks every
  combination of branches.
- A tagged union branch gets its defaults when its strings still need
  converting (`{ kind: 'a', count: '42' }` with a default `role`).
- `Type.Dependent` branches, adopted `oneOf`, `patternProperties` beside
  `properties`, several patterns and a draft-07 tuple's `additionalItems`
  are converted and defaulted.
- An object schema without `type` adds no default fields to an array, and a
  `Date` or other host object under an object schema stays intact.
- `Type.Enum([0, 1])` no longer reads `''` or a blank string as `0`.
- Options passed to a reshape of a named projection
  (`Type.Partial(Type.Read(User, { $id: 'UserOut' }), { $id: 'UserPatch' })`)
  are kept.
- `Type.Partial` strips a default inside a `oneOf` branch too.
- `Type.Index` of a projection with a literal-schema indexer naming a cut key
  no longer returns the cut field's schema.
- A `$ref` pointer to a local definition inside an `$id` resource is no longer
  taken for an ambiguous one (a legitimate field was removed).
- A sparse array with a named property is copied like `structuredClone`
  copies it.
- A stack overflow in Firefox (`InternalError`) is reported as a `depth`
  issue.
- `~standard.jsonSchema`: a `Type.Cyclic` projected with a `suffix`
  containing `/` resolves its refs; an inlined Cyclic root no longer repeats a
  nested `$id`; same-named definitions of different Cyclics stay apart;
  definitions named `toString` or `__proto__` work; OpenAPI 3.0 keeps a type
  list beside an `anyOf` as two constraints, lists `null` in a nullable
  `enum`, no longer overwrites a node's keywords when folding a nullable
  `anyOf`, no longer caps or raises the length of an open tuple, and drops
  an empty `patternProperties`.

## [0.2.1] — 2026-12-03

### Changed

- **Faster validation, same results.** Timings below are for one
  `~standard.validate` call on an array of 1,000 small objects (Bun 1.4).
  - JSON-shaped input (plain objects, dense arrays, primitives) is copied
    by hand instead of with `structuredClone`, into the same copy; anything
    else still goes through `structuredClone` and its fallback. Data that
    passes is checked once, not twice. 1.3 ms → 0.4 ms.
  - Fields a projection cuts are removed in one direct walk when no `$ref`,
    union, `allOf`, `if`, `dependentSchemas` or `contains` in the schema can
    make a second subschema apply at the same place, and parts of the data
    whose schema cuts nothing are not walked at all. `Type.Read` over the
    same array: 5.9 ms → 0.8 ms.
  - Defaults and coercion copy the objects they change faster: 2.2 ms →
    0.7 ms with a `default` in the schema (parts of the data with no
    `default` below them are not walked), 2.6 ms → 1.3 ms when every object
    needs a string coerced.

### Fixed

- **An absent field named like an `Object.prototype` member stays absent.**
  In a schema with a `default` anywhere, an optional `toString`,
  `constructor` or `__proto__` field missing from the data came back holding
  the function (or object) the prototype has under that name.

## [0.2.0] — 2026-12-03

### Added

- **`Type.Composite` and `Type.Override`.** `Type.Composite([A, B])` flattens
  an intersection into one object (typebox 1.x dropped its own Composite;
  `Evaluate(Intersect(...))` is the idiom it hides), keeping `$id`, `title`
  and `description` from its options. `Type.Override(Base, { status })`
  replaces fields instead of intersecting them, so an incompatible
  replacement is not silently `never`. Both take projections and adopted
  schemas, and refuse a schema built elsewhere that was not adopted, which
  typebox would otherwise drop from the result without a word. Typed as
  `TComposite` / `TOverride`.

### Changed

- **Breaking: `~standard.jsonSchema` keeps `$id` by default.** The `$id`s you
  put on schemas now reach the JSON Schema, so a tool that cannot pass
  `libraryOptions` (any generic Standard Schema consumer) still sees the
  names. `libraryOptions.keepIds` now defaults to `true`; pass `false` for
  the old output. OpenAPI 3.0 output carries no `$id`, as before. An `$id` is
  still dropped in three places, where keeping it would make the document
  unreadable to a validator:
  - **on a repeat.** JSON Schema leaves two schemas under one `$id`
    undefined, and Ajv refuses to compile such a document. A schema nested
    twice keeps its `$id` at the first occurrence only; the second one loses
    its name and is emitted as a plain inline schema.
  - **on a definition lifted into `$defs`**, `Type.Cyclic` ones included:
    the `$defs` key is its name, and Type.Cyclic sets `$id` equal to that key
    anyway.
  - **above a local `$ref` below the root.** An `$id` starts a new base URI,
    so a `$ref` to `#/$defs/Node` inside that node would resolve against the
    node itself, which has no `$defs`, instead of against the document. The
    root keeps its `$id`: it is the document's base.

### Fixed

- **The output JSON Schema of a projection over an open object now forbids
  the cut keys.** An object is open unless it says
  `additionalProperties: false`, TypeBox's default included. For
  `Type.Read(Type.Object({ ..., password: Type.Writeonly(...) }))` the output
  JSON Schema used to accept `password` as an additional property, while
  validation strips it, so a consumer that checks or trims a value by the
  published schema let it through. `jsonSchema.output()` now adds
  `not: { anyOf: [{ required: ['password'] }] }` (into `allOf` when the object
  has its own `not`), which every target can express, OpenAPI 3.0 included.
  The input side is unchanged: a cut key sent in is accepted and dropped, not
  refused. Validation is unchanged.

## [0.1.0] — 2026-10-28

First public release.

### Added

- **Standard Schema v1 out of the box.** Every schema built with `Type`
  carries `~standard`, so it plugs directly into tRPC, Hono, Elysia,
  TanStack Form, React Hook Form, SvelteKit remote functions and anything
  else that accepts a Standard Schema. Validation is lazy: nothing compiles
  until the first use.
- **Standard JSON Schema.** `schema['~standard'].jsonSchema.input({ target })`
  and `.output({ target })` return plain JSON Schema for `draft-2020-12`,
  `draft-07` or `openapi-3.0`, describing what the schema validates. The AI
  SDK, the MCP TypeScript SDK and Elysia's OpenAPI plugin read it without a
  converter. `Type.Cyclic` definitions are hoisted into `$defs` /
  `definitions`.
- **Typed at the integration boundary.** `StandardSchemaV1.InferInput` /
  `InferOutput` resolve to real shapes: a full schema advertises the write
  shape it validates, `Type.Read(User)` its read shape. Conformance is tested
  against the official `@standard-schema/spec` types, both at the source
  level and against the built package.
- **Read/write projections.** Mark fields with `Type.Readonly` /
  `Type.Writeonly`, then derive input and output shapes, runtime and static
  types alike, with `Type.Write` / `Type.Read`. Projections follow the whole
  tree: nested objects, arrays, tuples, records, unions, intersections,
  `Type.Dependent` branches, `Type.Cyclic` definitions and `$ref`s. Fields a
  projection cuts are removed from the validated result, so a read result
  can't carry a `writeOnly` secret and a write result can't carry a
  client-supplied `readOnly` id. Named projections (`{ $id, suffix }`) give
  derived shapes distinct names for doc generators.
- **`validate(schema, data)`**: Clone → Default → Convert → Check → Strip,
  returning `{ success, data }` or `{ success: false, errors }` with flat,
  form-ready issues (`message` / `keyword` / `params` / `path`). It never
  mutates the input and never throws: cyclic, too deep or unreadable data
  comes back as an issue.
- **Form-friendly coercion.** Strings are converted by Ajv's `coerceTypes`
  rules, and only when the result means the same thing: numeric strings to
  numbers, `'true'` / `'false'` to booleans, `''` to `null`, a lone string to
  a one-item array. Values that aren't strings are never converted. Data
  that already passes skips conversion.
- **`parse(schema, data)`**: the assert-style counterpart, returning the
  validated data or throwing a `ValidationError` (`isValidationError()`
  narrows it).
- **PATCH-safe `Type.Partial`**: strips property defaults, so validating a
  partial update never resets an absent field to its default.
- **Self-contained schemas**: compose by value, no registry, no cross-file
  `$ref` bookkeeping; recursive types use `Type.Cyclic`, and validation
  stays fast on recursive unions.
- **`adopt(schema)`** brings a schema built outside this package (for
  example by `drizzle-typebox` on `@sinclair/typebox` 0.34, or a hand-written
  JSON Schema with `$defs` and pointer refs) into `~standard`.
- **`Format`**: custom string formats; registration order doesn't matter,
  a schema that has already validated picks up a format registered later.
  `Value` is re-exported for ad-hoc checks.
