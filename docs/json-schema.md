---
title: "TypeBox to OpenAPI and JSON Schema"
sidebar: "JSON Schema & OpenAPI"
description: "Emit draft 2020-12, draft-07 or OpenAPI 3.0 JSON Schema from TypeBox via Standard JSON Schema, for OpenAPI docs, AI SDK tools and MCP servers."
---

# JSON Schema & OpenAPI

A TypeBox schema is already a JSON Schema object. On top of that, every schema here implements [Standard JSON Schema](https://standardschema.dev/json-schema): `schema['~standard'].jsonSchema` hands out a clean copy in the draft a tool asks for. OpenAPI generators, AI SDK tools and MCP servers read it without a converter of their own.

```ts
import { Type } from 'typebox-standard-schema'

const User = Type.Object({
  id: Type.Readonly(Type.String()),
  email: Type.String({ format: 'email' }),
  password: Type.Writeonly(Type.String({ minLength: 8 })),
})

User['~standard'].jsonSchema.input({ target: 'draft-2020-12' })
// {
//   $schema: 'https://json-schema.org/draft/2020-12/schema',
//   type: 'object',
//   required: ['email', 'password'],
//   properties: {
//     email: { type: 'string', format: 'email' },
//     password: { type: 'string', minLength: 8, writeOnly: true },
//   },
// }

Type.Read(User)['~standard'].jsonSchema.output({ target: 'openapi-3.0' })
// {
//   type: 'object',
//   required: ['id', 'email'],
//   properties: {
//     id: { type: 'string', readOnly: true },
//     email: { type: 'string', format: 'email' },
//   },
//   not: { anyOf: [{ required: ['password'] }] },
// }
```

## What you get

Both methods describe the shape the schema validates:

- a full schema such as `User` gives its **write projection** (`readOnly` fields cut), because that's what `validate` checks it against;
- `Type.Read(User)` and `Type.Write(User)` give themselves, and so do `Type.Partial`, `Pick` and `Omit` of a projection.

In an OpenAPI document generated from these, the request body has no `id` and the response has no `password`.

`input` and `output` differ in two ways:

- **Defaults.** Validation fills a missing property from its `default`, so `input` leaves such properties optional and `output` marks them required. A function `default` (computed on each validation) has no JSON form: the property is treated the same way, but the `default` keyword is left out.
- **Cut keys of open objects.** A TypeBox object accepts additional properties unless it says `additionalProperties: false`. When a projection cuts a field from such an object (`Type.Read` cutting `password`), validation strips that key from the result, but by JSON Schema alone extra keys still pass. So `output` forbids the cut keys by name, and a consumer that checks or trims a value by the JSON Schema alone can't let a `password` through:

  ```ts
  Type.Read(User)['~standard'].jsonSchema.output({ target: 'draft-2020-12' })
  // { type: 'object', properties: { ... }, not: { anyOf: [{ required: ['password'] }] } }
  ```

  The rule is written as `not` + `required`, so every target can express it, OpenAPI 3.0 included. If the object already has its own `not`, the rule goes into `allOf` beside it. A closed object (`additionalProperties: false`) needs no rule and gets none. `input` stays silent: a cut key sent in is accepted and dropped, not refused.

  The rule follows what validation removes beyond the object itself. In a union, a key one branch cuts is forbidden on the other branches too, unless a branch declares it (as a property, a pattern or an `additionalProperties` schema): `Type.Read(Type.Union([{ kind: 'a', secret: Writeonly }, { kind: 'b' }]))` refuses `{ kind: 'b', secret }` as well. In a `Type.Dependent`, a key the `if` marks is forbidden on `then`, and on `else` unless it declares the key.

Neither side says that validation drops undeclared keys (see [Strip](./validation.md#pipeline)): the object stays open, as written, so a client that sends an extra key is not refused by a tool checking against `input`.

Dates and bigints travel as strings: `Type.Date()` is `{ type: 'string', format: 'date-time', 'x-native-type': 'date' }` and `Type.BigInt()` is `{ type: 'string', pattern: '^-?[0-9]+$', 'x-native-type': 'bigint' }` on both sides. A bigint `default`, `const` or `enum` value is written as a decimal string; bigint bounds (`minimum`, ...) are left out. `x-native-type` is the key oRPC uses. A `Type.Codec` is described by its encoded side. The validation-only options `trim` and `errorMessage` are left out.

Every call builds a fresh object. Some consumers (the AI SDK is one) modify the schema they receive, and that can't reach your schema or the next caller.

## Targets

| `target` | Output |
| --- | --- |
| `draft-2020-12` | `$schema` header, definitions under `$defs`, tuples as `prefixItems` |
| `draft-07` | `$schema` header, definitions under `definitions`, tuples as `items` arrays, `$ref` siblings wrapped in `allOf` |
| `openapi-3.0` | no header, `const` → `enum`, `nullable: true` instead of a `null` type, boolean exclusive bounds, records as `additionalProperties` |

Any other target throws, as the spec asks.

`Type.Cyclic` definitions are lifted to the root and referenced with real JSON pointers (`#/$defs/Node`). When the root itself is the recursive type, its definition is inlined, so the root states `type: 'object'`, which MCP and most LLM providers require. OpenAPI 3.0 has no local definitions: a recursive schema needs a place to put them.

```ts
const components = { schemas: {} }
const schema = Tree['~standard'].jsonSchema.input({
  target: 'openapi-3.0',
  libraryOptions: { components },
})
// the root is inlined; its recursive refs point to '#/components/schemas/Node',
// which now holds the definition
```

### Options

`libraryOptions` takes:

- `keepIds` (default `true`): keep the `$id`s you put on your schemas, so any tool reading the JSON Schema sees their names. Pass `false` to strip every `$id`. OpenAPI 3.0 has no `$id` and never gets one. Even with the default, an `$id` is dropped in three places, where keeping it would make the document unreadable to a validator:
  - **On a repeat.** JSON Schema leaves two schemas under one `$id` undefined, and Ajv refuses to compile such a document. A schema nested twice keeps its `$id` at the first occurrence only. The second occurrence **loses its name**: it is emitted as a plain inline schema, so a doc generator that names components by `$id` sees it as anonymous. Below, `shipping` has the same shape as `billing` but no `$id`.
  - **On a definition lifted into `$defs`** (`Type.Cyclic` ones included). Its `$defs` key is its name, and `Type.Cyclic` sets `$id` equal to that key anyway.
  - **Above a local `$ref`, below the root.** An `$id` starts a new base URI, so a `$ref` to `#/$defs/Node` inside that node would resolve against the node itself, which has no `$defs`, instead of against the document. A named object holding a recursive field therefore comes out without its `$id`. The root keeps its `$id`, since it is the document's base.

  ```ts
  const Address = Type.Object({ city: Type.String() }, { $id: 'Address' })
  const Order = Type.Object({ billing: Address, shipping: Address }, { $id: 'Order' })

  Order['~standard'].jsonSchema.input({ target: 'draft-2020-12' })
  // { $id: 'Order', properties: { billing: { $id: 'Address', ... }, shipping: { type: 'object', ... } }, ... }
  ```
- `inlineRoot` (default `true`): inline a root that is only a `$ref`.
- `components`: the OpenAPI 3.0 bag described above.

### What can't be converted

Some TypeBox kinds have no JSON Schema form: `Type.Undefined`, `Type.Void`, `Type.Symbol`, `Type.Function`. Converting a schema that contains one throws an error naming the kind. Keywords a target can't express (`if`/`then`/`else` in OpenAPI 3.0, `unevaluatedProperties` in draft-07) throw too, instead of silently changing what the schema means.

Every conversion error is a plain `Error` whose message starts with `typebox-standard-schema:`. It is thrown synchronously by `input()` / `output()`, so a generator that converts schemas at startup fails at startup:

| Message (after the prefix) | Cause |
| --- | --- |
| `unsupported JSON Schema target "…" (supported: draft-2020-12, draft-07, openapi-3.0)` | `target` is none of the three |
| `type "undefined" has no JSON Schema representation` (or `void`, `symbol`, ...) | a kind listed above |
| `"…" cannot be expressed in draft-07` | `unevaluatedProperties`, `unevaluatedItems`, `$dynamicRef`, `$dynamicAnchor`, `$anchor`, `minContains` or `maxContains` |
| `"…" cannot be expressed in OpenAPI 3.0` | `if`, `then`, `else`, `contains`, `minContains`, `maxContains`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `dependencies`, `unevaluatedProperties`, `unevaluatedItems`, `$dynamicRef` or `$dynamicAnchor` |
| `recursive schema "Node" cannot be expressed in OpenAPI 3.0 without components; …` | a `Type.Cyclic` with `target: 'openapi-3.0'` and no `libraryOptions.components` |
| `components.schemas.Node already holds a different schema` | the `components` bag you passed already has another schema under that name |
| `cannot resolve $ref "…"` | a `$ref` that points to nothing in the schema |
| `schema is not JSON-serializable (…)` | the schema object itself holds something `JSON.stringify` refuses, e.g. a cycle |
| `only object schemas can be converted` | the root is not a schema object (a boolean schema, say) |

A [`Type.Refine`](./custom-formats.md#refinements) check is a function and is left out of the output without an error.

The emitted schema describes the data, not the coercion: it says `type: 'number'` even though `validate` also accepts `'42'` from a form, and `type: 'array'` even though a single string is accepted as a one-item array.

## OpenAPI with Elysia

`@elysiajs/openapi` reads `~standard.jsonSchema` on its own. The route below shows up with a request body without `id` and a `200` response without `password`:

```ts
import { openapi } from '@elysiajs/openapi'
import { Elysia } from 'elysia'

new Elysia()
  .use(openapi())
  .post('/users', ({ body }) => createUser(body), {
    body: Type.Write(User),
    response: Type.Read(User),
  })
```

## OpenAPI with oRPC

oRPC's `OpenAPIGenerator` needs a converter per schema library. Point it at `jsonSchema`; oRPC passes `strategy` as `'input'` or `'output'`:

```ts
import type { ConditionalSchemaConverter } from '@orpc/openapi'
import { OpenAPIGenerator } from '@orpc/openapi'

const typebox: ConditionalSchemaConverter = {
  condition: schema => schema?.['~standard'].vendor === 'typebox',
  convert: (schema, { strategy }) => [
    true,
    (schema as typeof User)['~standard'].jsonSchema[strategy]({ target: 'draft-2020-12' }),
  ],
}

const spec = await new OpenAPIGenerator({ schemaConverters: [typebox] })
  .generate(router, { info: { title: 'API', version: '1.0.0' } })
```

## OpenAPI with Hono

`hono-openapi` converts schemas with `@standard-community/standard-json`, which picks a converter by vendor name and doesn't read `~standard.jsonSchema` yet. Register one for `typebox` once, at startup:

```ts
import { loadVendor } from '@standard-community/standard-json'

loadVendor('typebox', schema =>
  schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }))
```

## Fastify

Fastify takes the schemas as plain JSON Schema (see [Framework integrations](./integrations.md#fastify)), and `@fastify/swagger` documents them as they are: `Type.Write(User)` as the body, `Type.Read(User)` as the response.

## AI SDK tools

The AI SDK accepts the schemas as tool input. It sends the JSON Schema to the model and validates the model's arguments through `~standard.validate`, so defaults and coercion apply:

```ts
import { tool } from 'ai'

const weather = tool({
  description: 'Current weather for a city',
  inputSchema: Type.Object({
    city: Type.String(),
    unit: Type.Optional(Type.Union([Type.Literal('c'), Type.Literal('f')], { default: 'c' })),
  }),
  execute: async ({ city, unit }) => getWeather(city, unit),
})
```

## MCP tools

The MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) takes Standard Schema for both the input and the output of a tool:

```ts
import { McpServer } from '@modelcontextprotocol/server'

const Note = Type.Object({
  id: Type.Readonly(Type.String()),
  title: Type.String(),
  body: Type.String(),
})

const server = new McpServer({ name: 'notes', version: '1.0.0' })

server.registerTool('create-note', {
  description: 'Create a note',
  inputSchema: Type.Write(Note), // the model can't supply an id
  outputSchema: Type.Read(Note),
}, async ({ title, body }) => {
  const note = { id: crypto.randomUUID(), title, body }
  return { content: [{ type: 'text', text: JSON.stringify(note) }], structuredContent: note }
})
```

Version 1 of the SDK (`@modelcontextprotocol/sdk`) accepts only Zod schemas.
