---
title: "Custom TypeBox formats, refinements and Type.Unsafe"
sidebar: "Custom formats and checks"
description: "Register your own string formats with the Format registry, add cross-field checks with Type.Refine, and custom schema nodes with Type.Unsafe while keeping static types and ~standard."
---

# Custom formats and checks

## Built-in formats

These formats are checked out of the box, with no registration:

`date-time`, `date`, `time`, `duration`, `email`, `idn-email`, `hostname`, `idn-hostname`, `ipv4`, `ipv6`, `uri`, `uri-reference`, `uri-template`, `url`, `iri`, `iri-reference`, `json-pointer`, `json-pointer-uri-fragment`, `relative-json-pointer`, `regex`, `uuid`.

A format nobody registered is ignored, per JSON Schema semantics: `Type.String({ format: 'zip-code' })` accepts any string until you register `zip-code`.

## Registering a format

Register your own formats through the exported `Format` registry. Registration order doesn't matter: a change to the registry makes every schema recompile on its next validation, so a format registered (or replaced) after a schema has already validated still applies.

```ts
import { Format, Type, validate } from 'typebox-standard-schema'

Format.Set('hex-color', value => /^#[0-9a-f]{6}$/i.test(value))

const Theme = Type.Object({ accent: Type.String({ format: 'hex-color' }) })
validate(Theme, { accent: 'red' })
// → { success: false, errors: [{ keyword: 'format', params: { format: 'hex-color' }, ... }] }
```

The check function receives the string and returns `true` when it is valid. It only ever sees strings: a non-string value fails the schema's `type` first.

### The registry

| Method | Does |
| --- | --- |
| `Format.Set(name, check)` | Registers `check: (value: string) => boolean` under `name`, replacing a built-in or an earlier one of the same name. |
| `Format.Get(name)` | The check function registered under `name`, or `undefined`. |
| `Format.Has(name)` | Whether `name` is registered. |
| `Format.Entries()` | Every registered `[name, check]` pair, built-ins included. |
| `Format.Test(name, value)` | Runs one check directly; `true` for a format that isn't registered. |
| `Format.Clear()` | Removes every format, built-ins included: from then on no `format` is checked. |
| `Format.Reset()` | Restores the built-in set and drops your own. |

The registry is global to the process, shared by every schema. `Set`, `Clear` and `Reset` make schemas recompile on their next validation; `Get`, `Has`, `Entries` and `Test` only read. In tests that register formats, call `Format.Reset()` afterwards so one test's format doesn't leak into the next.

## Refinements

A rule that JSON Schema can't state, such as one field compared with another, goes into `Type.Refine`. The check receives the value after defaults and coercion, and the optional second callback builds the message:

```ts
import { Type, validate } from 'typebox-standard-schema'

const PriceRange = Type.Refine(
  Type.Object({ min: Type.Number(), max: Type.Number() }),
  range => range.min <= range.max,
  range => `min (${range.min}) must not exceed max (${range.max})`,
)

validate(PriceRange, { min: '50', max: '10' })
// → { success: false, errors: [{
//     keyword: '~refine',
//     message: 'min (50) must not exceed max (10)',
//     params: { index: 0, message: 'min (50) must not exceed max (10)' },
//     path: [],
//   }] }
```

Without the message callback the message is `'Refine Error'`. The check runs only once the value passes the schema it refines, so it can rely on the shape. Several refinements on one schema are numbered by `params.index`.

The issue's `path` points at the refined schema, not at a field: `[]` for the root above, `['price']` when `PriceRange` sits under a `price` key. A form library therefore shows it as a form-level error, or on that nested object. To put it under one field, refine that field's parent and map the issue yourself.

A refinement survives projections (`Type.Read(PriceRange)` still checks it) and nesting. In a projection it still runs on the value as the full schema sees it, before anything is cut, but a field the projection cuts may be absent there: a `Type.Read` result never needs its `writeOnly` fields. A check on the full schema that reads such a field must allow for it being missing (`u => u.password === undefined || u.password.length >= 8`), or it throws, and validation does not catch an exception thrown by your own callback. It does not survive JSON: a function has no JSON Schema form, so `~standard.jsonSchema` leaves it out, and so does `JSON.stringify`. A client that validates against the emitted JSON Schema won't run it.

## Custom schema nodes

For custom schema nodes use `Type.Unsafe`: hand it any JSON Schema the engine understands and pin the static type via the generic. The result carries `~standard` and composes like every other schema:

```ts
import type { Static } from 'typebox-standard-schema'
import { Type } from 'typebox-standard-schema'

const Celsius = Type.Unsafe<number>({ type: 'number', minimum: -273.15 })

const Weather = Type.Object({ temp: Celsius })
type Weather = Static<typeof Weather> // { temp: number }
```

The generic is a promise you make: nothing checks that the JSON Schema and the static type agree.
