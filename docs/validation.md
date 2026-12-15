---
title: "TypeBox Validation and Coercion"
sidebar: "Validation"
description: "Validate with TypeBox and get coerced values, applied defaults and projection-stripped data back, with flat form-ready issues and a Standard Schema API."
---

# Validation

`validate(schema, data)` and `schema['~standard'].validate(data)` share one pipeline.

## Pipeline

1. **No copy up front.** Your data is never written to: every stage below copies what it changes and nothing else. The result shares whatever needed no change with your data, and when nothing changes at all (valid data with no defaults to fill, no strings to convert and no keys to drop) the result *is* your data, as with TypeBox's own compiled `Parse`. Treat the result as read-only where it may share objects with the input, or copy it yourself before changing it in place. Values the schema doesn't describe (under `Type.Any` or `Type.Unknown`) pass through as they are, class instances and `Date`s included. A getter may be read more than once; if reading the data throws (a getter, a `Proxy`), it is copied the way `structuredClone` would copy it, each value read once, and validated again, and a read that fails there becomes an `unreadable` issue: validation never throws on weird input, it reports it. The same retry means that a [`Type.Refine`](./custom-formats.md#refinements) check, a codec or an `errorMessage` callback that throws has been called twice by the time its error leaves `validate`.
2. **Default** — missing values — absent keys and `undefined` — with a `default` annotation are filled in before anything is converted (except through `Type.Partial` — see [Projections](./projections.md#partial-updates)). A `default` that is a function is called on every validation and its result is used, so `Type.String({ default: () => crypto.randomUUID() })` gives each record its own id. A default goes through Convert and Check like any other value, so a wrong default is reported, not trusted.
3. **Convert** — form-friendly coercion, so values read from `FormData`, a query string or `process.env` validate without manual parsing. Pass a plain object, not the `FormData` instance itself — e.g. `Object.fromEntries(formData)`, collecting repeated keys and files yourself where your form has them. Only strings are converted (the bigint and `Type.Date` rows below are the exceptions), by [Ajv's `coerceTypes`](https://ajv.js.org/coercion.html) rules, and only when the result means the same thing:

   | To | From |
   | --- | --- |
   | number, integer | a numeric string: `'42'`, `' 4.5 '`, `'1e3'` (as in Ajv, anything JavaScript's `Number()` reads as a finite number, so `'0x10'` is 16 too) |
   | a `Type.Enum` member | a string TypeBox converts to it: `'1'` for `Type.Enum([0, 1])` |
   | bigint | a decimal integer string: `'-12345678901234567890'`; also a JSON number that is an exact integer (`42`, not `1.5` or `2 ** 60`) |
   | a `Type.Date` | a `Date` instance, checked as the date-time string it stands for (an invalid `Date` fails as a `date-time` format) |
   | boolean | `'true'`, `'false'` |
   | null | `''` |
   | array | a lone string, as a one-item array (a form field sent once) |

   Any other string fails validation: `''` and `'abc'` are not numbers (for an enum or a bigint either), `'1.5'` is not an integer, `'Infinity'` is not a JSON number, `'1'` and `'yes'` are not booleans. Apart from the bigint and `Date` rows, values that aren't strings are never converted, so in a JSON body `null`, `true` or `123` where the schema wants something else is reported, not turned into `0`, `1` or `'123'`. A value that already passes is left alone: `'5'` stays a string in `Type.Union([Type.Number(), Type.String()])`. `undefined` means "no value": it has already received its default in the previous step or is reported as missing.

   A string schema with `trim: true` (`Type.String({ trim: true, minLength: 1 })`) has its value trimmed here, before the Check, so `'   '` fails `minLength: 1` and `' ann@example.com '` passes `format: 'email'` and comes back trimmed. This happens even when the untrimmed string would pass, unlike the conversions above.
4. **Check** — the JIT-compiled validator judges the data *as it arrived*: every constraint, `if`/`not`/`oneOf` included, sees what the full schema would see. The one allowance: a field the projection cut may be missing, and a `Type.Read` of an `additionalProperties: false` schema still accepts a full database row. A cut field that is present is checked against its own schema first, so it can match a union branch exactly as on the full schema; if that check fails, the data is checked once more with every cut field accepting any value, since the field is removed anyway. A client-supplied `readOnly` `id` of the wrong type (`""` from an empty hidden form field) is therefore dropped, not an error, and the issues of data that fails for other reasons never mention it. Under a `oneOf` a cut field stays checked, since it decides how many branches match. And the result of the second check must pass the first one, so nothing that stays in the result (a key another matching branch declares as an ordinary field) escapes its schema. Compilation happens once per schema (cached by identity), on first use — so treat a schema as immutable once it has validated anything: editing it in place afterwards (`schema.minimum = 10`) is not picked up. Build a new schema instead.
5. **Strip** — the fields a projection cut are deleted from the result: a `Type.Read` result can't carry a `writeOnly` secret, a `Type.Write` result can't carry a client-supplied `readOnly` id. This is what makes a projection an actual boundary rather than a description. It follows the data through nested objects, arrays, tuples, records, unions, intersections, `Type.Dependent` branches (a field marked in `if` included), `Type.Cyclic` definitions and `$ref`s (JSON pointers, `$id`, `$anchor`). A field cut by anything that applies to the value — an intersection member, the `Type.Dependent` branch taken, a union variant the value matches — is removed, whatever else applies alongside it: a record beside it, or nested in the same variant, keeps nothing. Only another variant of the same union, one the value matches as well, may keep it by declaring the field. A field cut by a variant the value does not match is removed too, unless something that applies declares it: a variant that merely tolerates extra keys never echoes back another variant's secret.

   **Undeclared keys** are removed too, as Zod's and Valibot's objects remove them: an object that lists its keys (`properties`, `patternProperties`) and says nothing about others (no `additionalProperties`, no `unevaluatedProperties`) hands back only the keys it declares, at any depth. `validate(Type.Object({ name: Type.String() }), { name: 'x', role: 'admin' })` returns `{ name: 'x' }`, so a handler that spreads the result into a database call never receives a key the schema doesn't mention. The declarations of everything that applies at a position add up: intersection members, the union variants the value matches, the `Type.Dependent` branch taken and the keys its `if` names. `additionalProperties: true` keeps undeclared keys (`Type.Object({ ... }, { additionalProperties: true })`); an `additionalProperties` schema, `Type.Record` and `Type.Unknown` keep what they describe; `additionalProperties: false` still rejects them in the Check.

   Marks count where they describe a field: on a property schema, in an object, intersection member, union variant or `Type.Dependent` branch (a field marked in `if` included). A mark on a `Type.Cyclic` definition, an array item or a record value describes the value there, not a field, and cuts nothing. When a `Type.Dependent`'s `if` reads a field the projection cuts, the result is the validated data minus that field; checked against the projection's own `if` again, it may fall into the other branch. A `$ref` that can't be resolved while there are fields to cut fails the validation (`$ref` issue) rather than guessing.
6. **Decode** — every [`Type.Codec`](#codecs) value, `Type.Date` included, is replaced by what its decode callback returns. Decoding comes last and, like every stage, copies only the objects and arrays on the way to a decoded value: the rest is shared with your data as it is. A class instance in an object position that holds a codec comes back as a copy with the same prototype and own enumerable properties.

## Errors

Each failed rule gives one issue, as in TypeBox, with one exception: a failed union reports either the issues of the one branch the value can only have meant or a single `anyOf` issue, never the issues of every branch. A branch is ruled out when its type, or a literal (its own or a discriminator property's), can't match the value. So `5` against `Type.Union([Type.String({ format: 'url' }), Type.Literal('')])` gives one `anyOf` issue, `'nope'` gives the `format` issue of the URL branch, and a tagged union reports the variant its tag names. Collecting every branch's errors would also take exponential time on recursive unions.

Two `Type.Cyclic` with the same definition name in one schema collide in TypeBox's own reference resolution — name definitions uniquely.

Data that can't be validated at all — cyclic data where a union or recursive schema would follow it, nesting deeper than the stack allows, a getter that throws — comes back as an issue (`circular`, `depth`, `unreadable`), never as an exception.

## Targets and parse

A full schema validates against its **write projection** — inputs are the common case. A projection obtained from `Type.Read`/`Type.Write` validates as itself. `Type.Partial`, `Type.Required`, `Type.Pick` and `Type.Omit` of a projection are still that projection, and so are `Type.Evaluate` and `Type.Index` of one and `Type.Interface([projection], {})` with no properties of its own. A schema built around one — `Type.Array(Type.Read(User))`, `Type.Object({ user: Type.Read(User) })`, `Type.Intersect([Type.Read(A), Type.Read(B)])` — is a new full schema and validates as its write projection, except that the nested projection keeps its own shape: the users in `Type.Array(Type.Read(User))` keep `id`. `Type.Composite` and `Type.Evaluate` merge a projection into a new object, which is projected as a whole. An explicit `Type.Read` or `Type.Write` around the whole tree projects every node, nested projections included. Details and examples are under [Nesting projections](./projections.md#nesting-projections). The static type follows: `validate(User, ...)` returns the write shape (the `readOnly` fields it strips are gone from the type too), `validate(Type.Read(User), ...)` returns the read shape.

### Input and output types

What validation accepts and what it returns differ where it fills a default or decodes a codec, and the types say so, like Zod's `z.input` / `z.output`:

| | input (`StandardSchemaV1.InferInput`, `InferInput<T>`) | output (`StandardSchemaV1.InferOutput`, `InferOutput<T>`, what `validate` and `parse` return) |
| --- | --- | --- |
| a property with a `default` | optional | always present, `Type.Optional` or not |
| `Type.Date()` | `string \| Date` | `Date` |
| a `Type.Codec` | the encoded type | the decoded type |

```ts
import type { InferInput, InferOutput } from 'typebox-standard-schema'

const Settings = Type.Object({ newsletter: Type.Boolean({ default: false }), name: Type.String() })
type In = InferInput<typeof Settings> // { newsletter?: boolean, name: string }
type Out = InferOutput<typeof Settings> // { newsletter: boolean, name: string }
```

TypeBox drops options from types, so the default is recorded by the factories of this package's `Type`: `String`, `Number`, `Integer`, `Boolean`, `BigInt`, `Null`, `Unknown`, `Any`, `Literal`, `Enum`, `Union`, `Intersect`, `Array`, `Object`, `Record`, `Tuple` and `Date`, at any depth and inside `Type.Optional`. A `default` passed to another factory (`Type.Unsafe`, for example) still works at runtime, but the types treat the property as required on both sides. `Type.Partial` drops defaults (see [Projections](./projections.md#partial-updates)) and its type does too. `Static<typeof T>` is TypeBox's own type of the schema as written: neither projected nor defaulted, with codecs on their encoded side.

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
  message: string // English text from TypeBox, unless you set your own (see below)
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

### Custom messages

An `errorMessage` option on a schema replaces the message of every issue that schema raises. It is a string, or a function of the issue that is called on every validation, so it can answer in the language of the request at hand; a function that returns `undefined` keeps the default. A missing field takes the field's own message, as in Zod and Valibot:

```ts
const Signup = Type.Object({
  name: Type.String({ minLength: 1, trim: true, errorMessage: 'Enter your name' }),
  age: Type.Integer({ minimum: 18, errorMessage: issue => issue.keyword === 'minimum' ? 'You must be 18 or older' : undefined }),
})

validate(Signup, {}) // issues: [{ path: ['name'], keyword: 'required', message: 'Enter your name', ... }, ...]
```

`setErrorMessage(callback)` sets a message for every issue whose schema has no `errorMessage`, including the ones this package raises itself (`circular`, `depth`, ...); `setErrorMessage(undefined)` removes it. The callback runs during validation, which is synchronous, so it can read per-request state, such as SvelteKit's `getRequestEvent()` or an `AsyncLocalStorage`:

```ts
import { setErrorMessage } from 'typebox-standard-schema'

// locale() stands for wherever your app keeps the language of the request
setErrorMessage((issue) => {
  if (locale() !== 'de')
    return undefined
  if (issue.keyword === 'required')
    return 'Pflichtfeld'
  if (issue.keyword === 'minLength')
    return `Mindestens ${issue.params.limit} Zeichen`
  return undefined
})
```

Neither `errorMessage` nor `trim` appears in the JSON Schema output.

`schema['~standard'].validate` returns the same issues, as `{ issues }` instead of `{ success: false, errors }`, and `{ value }` on success. It is synchronous: it never returns a Promise.

## Codecs

`Type.Codec` describes a value that travels one way and is used another, for example a comma-separated string the application wants as an array. Validation checks the encoded form and then decodes it, so `validate`, `parse` and `~standard.validate` hand back the decoded value, and the output type says so:

```ts
import { Type, validate } from 'typebox-standard-schema'

const Tags = Type.Codec(Type.String())
  .Decode(value => value.split(','))
  .Encode((tags: string[]) => tags.join(','))

const Post = Type.Object({ tags: Tags })

const result = validate(Post, { tags: 'news,tech' })
if (result.success)
  result.data.tags // ['news', 'tech'], typed as string[]
```

A decode callback that throws throws out of `validate` and `parse`: decode only what the Check has already made safe to decode. Encoding is not part of validation; call `Value.Encode(Post, data)` before you send data out. The JSON Schema of a codec describes its encoded side.

## Dates and bigints

`Type.Date()` is a `Date` in your code and an RFC 3339 date-time string on the wire. Validation accepts the string (`'2026-12-08T10:00:00Z'`, `'2026-12-08T13:00:00+03:00'`) or a `Date` instance and returns a `Date`; a date without a time, or an invalid `Date`, fails with `keyword: 'format'` and `params: { format: 'date-time' }`. It takes the usual options (`description`, `default`, ...). Its JSON Schema on both sides is

```json
{ "type": "string", "format": "date-time", "x-native-type": "date" }
```

`x-native-type` is the key oRPC uses to tell a tool which native type a string stands for. A calendar date without a time is better left a string: `Type.String({ format: 'date' })`, since a `Date` at midnight shifts a day across time zones.

`Type.BigInt()` accepts a `bigint`, a decimal integer string or an exactly representable integer number, and returns a `bigint`. Its JSON Schema is `{ type: 'string', pattern: '^-?[0-9]+$', 'x-native-type': 'bigint' }`. To send either back out as JSON, encode it yourself: `JSON.stringify` writes a `Date` as its ISO string but throws on a `bigint`.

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

