---
title: "TypeBox Validation and Coercion"
sidebar: "Validation"
description: "Validate with TypeBox and get coerced values, applied defaults and projection-stripped data back, with flat form-ready issues and a Standard Schema API."
---

# Validation

`validate(schema, data)` and `schema['~standard'].validate(data)` share one pipeline.

## Pipeline

1. **Clone** — the input is copied first; your original value is never mutated, and the result is always a new object, never the one you passed in. The copy is what `structuredClone` would make: plain objects and arrays come back as plain objects and arrays with the same keys in the same order, a getter is read while copying and never again (a payload with something `structuredClone` has to handle, such as a `Date`, may have it read more than once during the copy), and shared references and cycles stay shared. `Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer` and typed arrays are copied as what they are. A class instance comes back as a plain object of its own enumerable properties, so its methods and prototype are gone. Data `structuredClone` refuses, such as a function or a symbol somewhere inside, falls back to a structural copy that passes those values through as they are: validation never throws on weird input, it reports it.
2. **Default** — missing values — absent keys and `undefined` — with a `default` annotation are filled in before anything is converted (except through `Type.Partial` — see [Projections](./projections.md#partial-updates)). A `default` that is a function is called on every validation and its result is used, so `Type.String({ default: () => crypto.randomUUID() })` gives each record its own id. A default goes through Convert and Check like any other value, so a wrong default is reported, not trusted.
3. **Convert** — form-friendly coercion, so values read from `FormData`, a query string or `process.env` validate without manual parsing. Pass a plain object, not the `FormData` instance itself — e.g. `Object.fromEntries(formData)`, collecting repeated keys and files yourself where your form has them. Only strings are converted, by [Ajv's `coerceTypes`](https://ajv.js.org/coercion.html) rules, and only when the result means the same thing:

   | To | From |
   | --- | --- |
   | number, integer | a numeric string: `'42'`, `' 4.5 '`, `'1e3'` (as in Ajv, anything JavaScript's `Number()` reads as a finite number, so `'0x10'` is 16 too) |
   | a `Type.Enum` or `Type.BigInt` member | a string TypeBox converts to it: `'1'` for `Type.Enum([0, 1])` |
   | boolean | `'true'`, `'false'` |
   | null | `''` |
   | array | a lone string, as a one-item array (a form field sent once) |

   Any other string fails validation: `''` and `'abc'` are not numbers (for an enum or a bigint either), `'1.5'` is not an integer, `'Infinity'` is not a JSON number, `'1'` and `'yes'` are not booleans. Values that aren't strings are never converted, so in a JSON body `null`, `true` or `123` where the schema wants something else is reported, not turned into `0`, `1` or `'123'`. A value that already passes is left alone: `'5'` stays a string in `Type.Union([Type.Number(), Type.String()])`. `undefined` means "no value": it has already received its default in the previous step or is reported as missing.
4. **Check** — the JIT-compiled validator judges the data *as it arrived*: every constraint, `if`/`not`/`oneOf` included, sees what the full schema would see. The one allowance: a field the projection cut may be missing — it is still checked against its own schema when present, and a `Type.Read` of an `additionalProperties: false` schema still accepts a full database row. A client-supplied `readOnly` field of the wrong type is therefore an error rather than something quietly dropped (unless Convert can turn it into the right type: `id: '7'` for an integer id is converted, then stripped). Compilation happens once per schema (cached by identity), on first use — so treat a schema as immutable once it has validated anything: editing it in place afterwards (`schema.minimum = 10`) is not picked up. Build a new schema instead.
5. **Strip** — the fields a projection cut are deleted from the result: a `Type.Read` result can't carry a `writeOnly` secret, a `Type.Write` result can't carry a client-supplied `readOnly` id. This is what makes a projection an actual boundary rather than a description. It follows the data through nested objects, arrays, tuples, records, unions, intersections, `Type.Dependent` branches (a field marked in `if` included), `Type.Cyclic` definitions and `$ref`s (JSON pointers, `$id`, `$anchor`). A field cut by anything that applies to the value — an intersection member, the `Type.Dependent` branch taken, a union variant the value matches — is removed, whatever else applies alongside it: a record beside it, or nested in the same variant, keeps nothing. Only another variant of the same union, one the value matches as well, may keep it by declaring the field. A field cut by a variant the value does not match is removed too, unless something that applies declares it: a variant that merely tolerates extra keys never echoes back another variant's secret. Nothing else is touched: an undeclared key the schema allows stays.

   Marks count where they describe a field: on a property schema, in an object, intersection member, union variant or `Type.Dependent` branch (a field marked in `if` included). A mark on a `Type.Cyclic` definition, an array item or a record value describes the value there, not a field, and cuts nothing. When a `Type.Dependent`'s `if` reads a field the projection cuts, the result is the validated data minus that field; checked against the projection's own `if` again, it may fall into the other branch. A `$ref` that can't be resolved while there are fields to cut fails the validation (`$ref` issue) rather than guessing.

## Errors

Error reporting follows TypeBox's, issue for issue — except in schemas that recurse (`Type.Cyclic`) and branch (unions), where collecting every error of every branch would take exponential time: there a failed union reports the issues of the branch the value meant (a tagged union, told apart by a literal discriminator) or a single `anyOf` issue.

Two `Type.Cyclic` with the same definition name in one schema collide in TypeBox's own reference resolution — name definitions uniquely.

Data that can't be validated at all — cyclic data where a union or recursive schema would follow it, nesting deeper than the stack allows, a getter that throws — comes back as an issue (`circular`, `depth`, `unreadable`), never as an exception.

## Targets and parse

A full schema validates against its **write projection** — inputs are the common case. A projection obtained from `Type.Read`/`Type.Write` validates as itself. `Type.Partial`, `Type.Required`, `Type.Pick` and `Type.Omit` of a projection are still that projection, and so are `Type.Evaluate` and `Type.Index` of one and `Type.Interface([projection], {})` with no properties of its own. A schema built around one — `Type.Array(Type.Read(User))`, `Type.Object({ user: Type.Read(User) })`, `Type.Intersect([Type.Read(A), Type.Read(B)])` — is a new full schema and validates as its write projection, except that the nested projection keeps its own shape: the users in `Type.Array(Type.Read(User))` keep `id`. `Type.Composite` and `Type.Evaluate` merge a projection into a new object, which is projected as a whole. An explicit `Type.Read` or `Type.Write` around the whole tree projects every node, nested projections included. Details and examples are under [Nesting projections](./projections.md#nesting-projections). The static type follows: `validate(User, ...)` returns the write shape (the `readOnly` fields it strips are gone from the type too), `validate(Type.Read(User), ...)` returns the read shape.

When you want the data or an exception rather than a result object, use `parse` — same pipeline, same target rules:

```ts
import { isValidationError, parse } from 'typebox-standard-schema'

try {
  const user = parse(User, await request.json()) // typed as the write shape
}
catch (error) {
  if (isValidationError(error))
    console.log(error.issues) // same ValidationIssue[] as validate()
}
```

### The error `parse` throws

`ValidationError` is a plain `Error` (`instanceof Error` holds) with:

- `name`: `'ValidationError'`;
- `issues`: the same `ValidationIssue[]` `validate` returns;
- `message`: the first three issues as `path: message`, joined by `; `, then `; +N more` when there are more, for logs. A root-level issue shows `(root)` as its path:

  ```text
  email: must match format "email"; password: must not have fewer than 8 characters
  ```

There is no class to `instanceof` against. Use `isValidationError(error)`: it checks the name and the `issues` array, so it also recognizes an error thrown in another realm (a worker, a `vm` context, an iframe). Read `issues`, not `message`, to show errors to users.

### Issue shape

Errors come back as flat, form-ready issues:

```ts
type ValidationIssue = {
  message: string // English text from typebox
  keyword: string // ajv-style: 'required', 'format', 'minLength', ...
  params: Record<string, unknown> // e.g. { format: 'email' } — enough for i18n mapping
  path: (string | number)[] // ['info', 'height'] — field path segments
}
```

A missing-properties error is fanned out into one issue per field (with `path` pointing at each), so form libraries can attach every message to its input: `{ keyword: 'required', params: { missingProperty: 'email' }, path: ['email'] }`.

`path` holds a number where the data had an array index and a string for every object key, even one that looks like a number (`{ '42': ... }` gives `'42'`). An empty `path` means the value as a whole.

`keyword` is TypeBox's keyword for the rule that failed (`type`, `required`, `minLength`, `format`, `enum`, `anyOf`, ...), with `params` as TypeBox reports them, so it is the key to map to translated messages. A few come from this package or from TypeBox extensions rather than JSON Schema:

| `keyword` | When | `params` |
| --- | --- | --- |
| `~refine` | a [`Type.Refine`](./custom-formats.md#refinements) check returned `false` | `{ index, message }` |
| `circular` | the data refers to itself where a union or recursive schema would follow it | `{}` |
| `depth` | the data is nested deeper than the stack allows | `{}` |
| `unreadable` | reading the data threw, e.g. a getter; `message` is the thrown error's | `{}` |
| `$ref` | a `$ref` could not be resolved while removing the fields a projection cut | `{ $ref }` |

`schema['~standard'].validate` returns the same issues, as `{ issues }` instead of `{ success: false, errors }`, and `{ value }` on success. It is synchronous: it never returns a Promise.

## Codecs

`Type.Codec` describes a value that is stored one way and used another, for example an ISO string that the application wants as a `Date`. Validation checks the stored form and returns it unchanged, and the static type says so. Decode afterwards with `Value.Decode`:

```ts
import { Type, validate, Value } from 'typebox-standard-schema'

const Timestamp = Type.Codec(Type.String({ format: 'date-time' }))
  .Decode(value => new Date(value))
  .Encode(date => date.toISOString())

const Event = Type.Object({ at: Timestamp })

const result = validate(Event, { at: '2026-01-01T00:00:00Z' })
if (result.success) {
  result.data.at // '2026-01-01T00:00:00Z', typed as string
  const event = Value.Decode(Event, result.data)
  event.at // a Date
}
```

`Value.Encode` goes the other way before you send the data out. Neither runs inside `validate`, `parse` or `~standard.validate`, so a framework that validates through Standard Schema hands you the stored form.

## `Value`

`Value` is TypeBox's own `typebox/value` module, re-exported so you never import `typebox` directly: `Value.Check`, `Value.Errors`, `Value.Clone`, `Value.Equal`, `Value.Diff`, `Value.Patch`, `Value.Create`, `Value.Decode`, `Value.Encode` and the rest, as documented in [TypeBox's own docs](https://github.com/sinclairzx81/typebox). It works on the schema exactly as written and knows nothing about this package's pipeline: no write projection for a full schema, no coercion, no stripping. `Value.Check(User, body)` therefore requires `User`'s `readOnly` `id`, where `validate(User, body)` would not. Use `validate` or `parse` for input, and `Value` for everything else.

## Testing code that uses it

Schemas are plain objects and validation is synchronous, so tests need no setup. Assert on the result object, matching issues by `path` and `keyword` rather than by `message`:

```ts
import { expect, test } from 'bun:test'
import { Type, validate } from 'typebox-standard-schema'

const User = Type.Object({
  email: Type.String({ format: 'email' }),
  password: Type.Writeonly(Type.String({ minLength: 8 })),
})

test('rejects a short password', () => {
  const result = validate(User, { email: 'ann@example.com', password: '123' })
  expect(result.success).toBe(false)
  if (!result.success)
    expect(result.errors).toEqual([expect.objectContaining({ path: ['password'], keyword: 'minLength' })])
})

test('a public user never carries the password', () => {
  const result = validate(Type.Read(User), { email: 'ann@example.com', password: 'secret123' })
  expect(result).toEqual({ success: true, data: { email: 'ann@example.com' } })
})
```

The same code runs under Vitest or Jest with their own `expect`. Two things to keep in mind:

- The first validation of a schema compiles it, so the first test that touches a schema is slower than the rest.
- The [format registry](./custom-formats.md#the-registry) is global. A test that registers a format should call `Format.Reset()` afterwards.

### Formats

Formats (`email`, `uuid`, `date-time`, ...) are built into typebox 1.x and enforced by default — no registration needed.

