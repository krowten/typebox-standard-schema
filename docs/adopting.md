---
title: "Drizzle TypeBox as Standard Schema"
sidebar: "Adopting external schemas"
description: "Wrap Drizzle ORM's TypeBox schemas, or any TypeBox-compatible schema, as Standard Schema validators with adopt() and project Read/Write shapes from tables."
---

# Adopting external schemas

Schemas produced by other TypeBox-based generators — e.g. [Drizzle ORM's TypeBox integration](https://orm.drizzle.team/docs/typebox), which derives TypeBox schemas from your tables — are plain JSON Schema objects, but they are not created through this package's `Type`, so they don't get `~standard` automatically. Pass them through `adopt()` to attach it:

```ts
import { createInsertSchema } from 'drizzle-orm/typebox'
import { adopt } from 'typebox-standard-schema'

const InsertUser = adopt(createInsertSchema(usersTable))
InsertUser['~standard'].validate(data) // now a Standard Schema
```

Which Drizzle module to import from:

- **Drizzle 1.0: `drizzle-orm/typebox`.** Built into `drizzle-orm` and made for TypeBox 1.x (`typebox`), the line this package uses. Its schemas still need `adopt()`: Drizzle assembles the objects itself, so even `createSchemaFactory({ typeboxInstance: Type })` with this package's `Type` gives a root without `~standard`.
- **`drizzle-typebox` and `drizzle-orm/typebox-legacy`** produce TypeBox 0.34 (`@sinclair/typebox`) schemas. `adopt()` takes them too (they are plain JSON Schema underneath), but prefer `drizzle-orm/typebox` when you can.

## What `adopt` does

`adopt(schema)` works on any JSON Schema object: a drizzle-typebox schema, a TypeBox 0.34 (`@sinclair/typebox`) schema, or an object literal you wrote by hand.

- **It changes the object you pass and returns that same object**, typed as `WithStandard<T>`. It attaches `~standard` and marks each node with the TypeBox kind its shape implies. Both are invisible: `JSON.stringify`, `Object.keys` and the emitted JSON Schema are what they were before.
- **It is idempotent.** Adopting a schema twice, or a schema built by `Type`, changes nothing.
- **A `~standard` that is already there is kept.** A schema that another library already made a Standard Schema keeps that library's interface; `validate(schema, data)` from this package still runs this package's pipeline on it.
- **Static types come from the schema as typed.** For drizzle-typebox and TypeBox 0.34 schemas, `Static<typeof InsertUser>` infers the real row shape.

Once adopted, a schema is a full citizen: it nests in `Type.Object`, goes into `Type.Composite`, `Type.Override`, `Type.Evaluate`, `Type.Partial`, `Type.Required`, `Type.Pick` and `Type.Omit`, and projects with `Type.Read` / `Type.Write` (its own `readOnly` / `writeOnly` keywords count as marks):

```ts
import { adopt, Type, validate } from 'typebox-standard-schema'

const Row = adopt({
  type: 'object',
  properties: {
    id: { type: 'integer', readOnly: true },
    qty: { type: 'integer' },
  },
  required: ['id', 'qty'],
})

validate(Row, { qty: '2' }) // → { success: true, data: { qty: 2 } } — the write shape, coerced
validate(Type.Read(Row), { id: 1, qty: 2 }) // → { success: true, data: { id: 1, qty: 2 } }
```

## Coercion and defaults need `adopt`

TypeBox's coercion and defaults find their way through a schema by kind marks that only TypeBox's own factories set. A plain JSON Schema object has none, so without `adopt` it is **checked but never coerced or defaulted**, even when nested inside a `Type.Object`:

```ts
const Qty = { type: 'object', properties: { n: { type: 'integer' } } }

validate(Type.Object({ qty: Qty }), { qty: { n: '2' } }) // fails: '2' is not an integer
validate(Type.Object({ qty: adopt(Qty) }), { qty: { n: '2' } }) // → { qty: { n: 2 } }
```

`adopt` infers the kind from the keywords: `properties`, `anyOf`, `allOf`, `patternProperties`, an `additionalProperties` schema on an object, `items` on an array, and the primitive `type`s; a `oneOf` and an `if`/`then`/`else` are followed as they are. A node it can't classify, such as `{ type: 'object' }` with nothing else or a 2020-12 tuple written with `prefixItems`, is still fully checked, but its own value is not coerced or defaulted.

## Operators refuse a schema that was not adopted

TypeBox's own operators recognise a node by its kind mark, and drop one without it from what they build: `Type.Pick` of a plain JSON Schema object comes back empty, and an intersection member disappears from `Type.Evaluate`. The JSON stays valid, so nothing would say so. These operators check their schema arguments instead and throw a `TypeError` that names `adopt()`:

| Operator | What is checked |
|---|---|
| `Type.Composite`, `Type.Evaluate` | every intersection member |
| `Type.Override` | the base schema and every new field |
| `Type.Partial`, `Type.Required`, `Type.Pick`, `Type.Omit` | the schema being reshaped |

`Type.Object`, `Type.Union`, `Type.Intersect`, `Type.Array` and the other containers keep a foreign schema as it is and check it correctly, but without `adopt` it is not coerced or defaulted (see above).
