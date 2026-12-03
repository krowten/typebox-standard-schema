---
title: "Drizzle TypeBox as Standard Schema"
sidebar: "Adopting external schemas"
description: "Wrap drizzle-typebox schemas, or any TypeBox-compatible schema, as Standard Schema validators with adopt() and project Read/Write shapes from tables."
---

# Adopting external schemas

Schemas produced by other TypeBox-based generators — e.g. [`drizzle-typebox`](https://orm.drizzle.team/docs/typebox), which derives TypeBox schemas from your Drizzle ORM tables — are plain JSON Schema objects, but they are not created through this package's `Type`, so they don't get `~standard` automatically. Pass them through `adopt()` to attach it:

```ts
import { createInsertSchema } from 'drizzle-typebox'
import { adopt } from 'typebox-standard-schema'

const InsertUser = adopt(createInsertSchema(usersTable))
InsertUser['~standard'].validate(data) // now a Standard Schema
```

## What `adopt` does

`adopt(schema)` works on any JSON Schema object: a drizzle-typebox schema, a TypeBox 0.34 (`@sinclair/typebox`) schema, or an object literal you wrote by hand.

- **It changes the object you pass and returns that same object**, typed as `WithStandard<T>`. It attaches `~standard` and marks each node with the TypeBox kind its shape implies. Both are invisible: `JSON.stringify`, `Object.keys` and the emitted JSON Schema are what they were before.
- **It is idempotent.** Adopting a schema twice, or a schema built by `Type`, changes nothing.
- **A `~standard` that is already there is kept.** A schema that another library already made a Standard Schema keeps that library's interface; `validate(schema, data)` from this package still runs this package's pipeline on it.
- **Static types come from the schema as typed.** For drizzle-typebox and TypeBox 0.34 schemas, `Static<typeof InsertUser>` infers the real row shape.

Once adopted, a schema is a full citizen: it nests in `Type.Object`, goes into `Type.Composite` and `Type.Override`, and projects with `Type.Read` / `Type.Write` (its own `readOnly` / `writeOnly` keywords count as marks):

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

`adopt` infers the kind from the keywords: `properties`, `anyOf`, `allOf`, `patternProperties`, an `additionalProperties` schema on an object, `items` on an array, and the primitive `type`s. A node it can't classify, such as `{ type: 'object' }` with nothing else or a 2020-12 tuple written with `prefixItems`, is still fully checked, but its own value is not coerced or defaulted.

