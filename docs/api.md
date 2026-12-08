---
title: "typebox-standard-schema API reference"
sidebar: "API reference"
description: "Every export of typebox-standard-schema: Type, validate, parse, adopt, Format, Value and the projection and result types."
---

# API reference

Everything ships from the single entry point, `typebox-standard-schema`.

| Export | Description |
| --- | --- |
| `Type` | The schema builder: every TypeBox 1.x factory (`Object`, `String`, `Union`, `Cyclic`, `Refine`, `Codec`, `Unsafe`, ...; see [TypeBox's docs](https://github.com/sinclairzx81/typebox) for each one's arguments), every result carrying `~standard`, plus the methods below. `Readonly`, `Partial`, `Required`, `Pick`, `Omit` and `Cyclic` are this package's versions of TypeBox's, described below; `Read`, `Write`, `Writeonly`, `Composite`, `Override` and `Date` are new. Every factory takes two options this package reads during validation: `errorMessage` (any schema) and `trim` (`Type.String`); see below. |
| `Type.Readonly(schema)` | Marks a field as output-only (`readOnly: true`) — kept by `Type.Read`, cut by `Type.Write`. Replaces TypeBox's own type-level-only `Readonly`. |
| `Type.Writeonly(schema)` | Marks a field as input-only (`writeOnly: true`) — kept by `Type.Write`, cut by `Type.Read`. |
| `Type.Read(schema, options?)` | Output projection: drops `writeOnly` fields (runtime + static). Memoized per schema; with `options` returns a standalone named clone. |
| `Type.Write(schema, options?)` | Input projection: drops `readOnly` fields. Same memoization and options. |
| `Type.Composite(schemas, options?)` | Flattens the intersection of object schemas into one object. Options (`$id`, `title`, `description`, ...) go on the result. Refuses a foreign schema that was not passed through `adopt`. |
| `Type.Override(schema, fields, options?)` | `schema` with `fields` replacing (or adding) properties: an omit, then a composite, so a replaced field is never intersected with its old schema. |
| `Type.Partial(schema, options?)` | TypeBox's `Partial` + strips property defaults for PATCH-safe partial updates. |
| `Type.Required`, `Type.Pick`, `Type.Omit` | TypeBox's, except that reshaping a projection keeps it a projection (`Type.Pick(Type.Read(User), ['id'])` is still a read shape). |
| `Type.Date(options?)` | A date: an RFC 3339 date-time string or a `Date` in, a `Date` out; JSON Schema `{ type: 'string', format: 'date-time', 'x-native-type': 'date' }`. See [Dates and bigints](./validation.md#dates-and-bigints). Its type is `TDate`. |
| option `errorMessage` | `string \| ((issue: ValidationIssue) => string \| undefined)`: the message of every issue the schema raises, a missing field's included. A function runs on every validation. See [Custom messages](./validation.md#custom-messages). |
| option `trim` | `Type.String({ trim: true })`: the string is trimmed before it is checked, and the result holds the trimmed string. |
| `Type.Cyclic(defs, root)` | TypeBox's, except that `root` (the name of the root definition) is required; see [Recursive schemas](./recursive.md). |
| `validate(schema, data)` | Runs the [pipeline](./validation.md#pipeline); returns `{ success: true, data }` or `{ success: false, errors }`. `data` is typed as `InferOutput<typeof schema>`. |
| `parse(schema, data)` | Assert-style: returns the validated data or throws a `ValidationError`. |
| `setErrorMessage(callback)` | Sets the message of every issue whose schema has no `errorMessage`: `(issue: ValidationIssue) => string \| undefined`, called during validation; `undefined` removes it. See [Custom messages](./validation.md#custom-messages). |
| `isValidationError(e)` | Type guard for the error `parse` throws (`e.issues` carries the details). |
| `adopt(schema)` | Attaches `~standard` to a schema built outside this package, in place, and enables coercion and defaults on it; see [Adopting external schemas](./adopting.md#what-adopt-does). |
| `Format` | The format registry: `Set`, `Get`, `Has`, `Entries`, `Test`, `Clear`, `Reset`; a change recompiles schemas on their next validation. See [the registry](./custom-formats.md#the-registry). |
| `Value` | Re-export of `typebox/value` (`Value.Check`, `Value.Decode`, `Value.Clone`, ...). It ignores projections and coercion; see [`Value`](./validation.md#value). |
| `InferInput<T>`, `InferOutput<T>` | What validation of `T` accepts and returns: the same types as `StandardSchemaV1.InferInput` / `InferOutput`. They differ where a `default` is filled or a codec decoded; see [Input and output types](./validation.md#input-and-output-types). |
| `Static<T>` | TypeBox's static type of a schema as written (re-exported from typebox): no projection, no defaults, codecs on their encoded side. Prefer `InferOutput<T>` for validated data. |
| `ValidationResult<T>`, `ValidationIssue`, `ValidationError`, `ErrorMessage` | The result union, the issue shape, the error `parse` throws, and the type of the `errorMessage` option. |
| `TDate` | The type `Type.Date` returns. |
| `TRead<T>`, `TWrite<T>`, `TReadonly<T>`, `TWriteonly<T>` | Type-level companions of the projections and field marks. |
| `TComposite<Schemas>`, `TOverride<T, P>` | The types `Type.Composite` and `Type.Override` return. |
| `TValidated<T>` | The shape `validate` checks: `TWrite<T>` for a full schema, `T` itself when it already is a projection. |
| `ProjectionOptions` | Options accepted by `Type.Read`/`Type.Write` (`suffix` + any schema options). |
| `schema['~standard'].jsonSchema` | `input(options)` / `output(options)` — [Standard JSON Schema](./json-schema.md): a fresh JSON Schema of what the schema validates. |
| `JsonSchemaTarget`, `JsonSchemaOptions` | `'draft-2020-12' \| 'draft-07' \| 'openapi-3.0'`, and `{ target, libraryOptions? }` (`keepIds`, default `true`; `inlineRoot`, default `true`; `components`, OpenAPI 3.0 only — see [options](./json-schema.md#options)). |
| `StandardProps`, `WithStandard<T>` | The `~standard` interface shape and the type `adopt` returns. |
| `TSchema`, `TObject`, `TArray`, `TOptional`, `TProperties`, `TSchemaOptions` | Common TypeBox types, re-exported for convenience. |

## `~standard`

Every schema built with `Type` (and every adopted one) has a `~standard` property:

| Member | Value |
| --- | --- |
| `version` | `1` |
| `vendor` | `'typebox'` |
| `validate(value)` | Synchronous. `{ value }` with the validated value (it shares unchanged parts with the input, see [Pipeline](./validation.md#pipeline)), or `{ issues }` with [`ValidationIssue`](./validation.md#issue-shape)s. Same pipeline and target as `validate(schema, value)`. |
| `types` | Type-only, never set at runtime: what `StandardSchemaV1.InferInput` / `InferOutput` read: `InferInput<T>` and `InferOutput<T>`. Both describe the validated shape; they differ where a `default` is filled or a codec decoded. |
| `jsonSchema.input(options)`, `jsonSchema.output(options)` | See [JSON Schema & OpenAPI](./json-schema.md). |

The property is inherited, not an own property: it does not show up in `Object.keys`, `JSON.stringify` or the emitted JSON Schema. A spread copy (`{ ...User }`) or a JSON round trip loses it, along with TypeBox's own internal marks, so derive new schemas with `Type` instead of copying objects.

## Errors thrown

Validation never throws: bad data comes back as issues. What does throw is building a schema wrong, `parse`, and converting to JSON Schema:

| Thrown by | Error | When |
| --- | --- | --- |
| `parse` | `ValidationError` | the data is invalid; see [the error `parse` throws](./validation.md#the-error-parse-throws) |
| `Type.Composite`, `Type.Override` | `TypeError` | see [Composing schemas](./composing.md#errors) |
| `Type.Cyclic` | `TypeError`: `Type.Cyclic needs the name of its root definition as the second argument (got …)` | the second argument is missing or names no definition |
| `~standard.jsonSchema.input` / `.output` | `Error` starting with `typebox-standard-schema:` | see [what can't be converted](./json-schema.md#what-cant-be-converted) |

