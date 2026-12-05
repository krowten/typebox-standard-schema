---
title: "Composing TypeBox schemas by value"
sidebar: "Composing schemas"
description: "Nest TypeBox schemas by value to keep every tree self-contained, with projections and static types flowing through and $id names surviving."
---

# Composing schemas

Nest schemas **by value** — the tree stays self-contained, static types and projections flow through with zero hints:

```ts
const Post = Type.Object(
  {
    title: Type.String(),
    author: User, // readOnly/writeOnly fields inside are projected recursively
  },
  { $id: '/post' },
)
```

A projection nests like any schema and keeps its shape there: in `Type.Object({ author: Type.Read(User) })` the author keeps `id`, while a `readOnly` field of the outer object is cut as usual. To read the whole tree, project the outer schema: `Type.Read(Type.Object({ author: User }))`. See [Nesting projections](./projections.md#nesting-projections).

`$id` survives projections, so a doc generator can walk any schema tree, extract every node carrying an `$id` into named components (OpenAPI, GraphQL, OpenRPC — whatever the target), and replace occurrences with links.

## Combining objects

`Type.Composite` flattens several object schemas into one. TypeBox 1.x spells this `Type.Evaluate(Type.Intersect([...]))`; the result is a single `type: 'object'` node rather than an `allOf`, which is what most generators and forms expect:

```ts
const Timestamps = Type.Object({ createdAt: Type.Readonly(Type.String({ format: 'date-time' })) })
const Article = Type.Composite([Post, Timestamps], { $id: 'Article' })
```

`Type.Override` replaces fields instead of intersecting them:

```ts
const Draft = Type.Override(Post, { title: Type.Optional(Type.String()) })
```

The difference matters because an intersection is a real one. Intersect `title: string` with `title: number` and the field becomes `never` — `{"not":{}}` in the JSON — while `properties` and `required` still list it, so nothing looks wrong until every value is rejected. A compatible replacement narrows instead, and one that re-declares a field drops the base's constraints on it. `Type.Override` omits the fields first, so each of those is a plain replacement.

Both accept projections and schemas passed through [`adopt`](./adopting.md). `Type.Composite([Type.Read(User), Extra])` keeps the read cuts, nested ones included, in a new full schema validated as its write shape: the projection is merged away, so `id` is cut as well. For a read shape, project the merge: `Type.Read(Type.Composite([User, Extra]))`. `Type.Override(Type.Read(User), { ... })` stays the read projection, like `Type.Pick` and `Type.Partial` of one: it is `Type.Read` of the overridden `User`, so a new field marked `Type.Writeonly` is cut as well. Members should be object schemas; a union of objects distributes (`Composite([A | B, C])` is `A & C | B & C`). A member of any other kind — `Type.String()`, say — is dropped by TypeBox's evaluation without an error, so don't rely on it.

Options (`$id`, `title`, `description`, any schema keyword) go on the resulting object. Nothing else carries over from the inputs' own options: `Type.Override(User, { ... })` does not keep `User`'s `$id` or `title`, so pass them again if the result needs them. The exception is a named projection (`Type.Read(User, { $id: 'UserOut' })`), which keeps its own options through `Type.Override` and the reshapes; options you pass to the call win over them.

### Errors

Both throw a `TypeError` synchronously, at the point where the schema is built:

| Call | Message |
| --- | --- |
| `Type.Composite(notAnArray)` | `Type.Composite expects an array of schemas` |
| a member (or an `Override` base or field) that is a schema-shaped object not built by `Type` and not adopted | `Type.<Composite\|Override> received a schema built outside this package. typebox would silently drop it from the result; pass it through adopt() first.` |
| a member (or base or field) that is not a schema at all | `Type.<Composite\|Override> expects schemas built with Type` |

`Type.Evaluate` (each intersection member) and `Type.Partial`, `Type.Required`, `Type.Pick`, `Type.Omit` (the schema they reshape) throw the same two errors with their own name.
| `Type.Override(base, fields)` where `fields` is not a plain object of schemas (an array, `null`, or a schema such as `Type.Object({...})`) | `Type.Override expects a properties object as its second argument` |

The foreign-schema check exists because TypeBox recognises its own nodes by a brand and would silently leave an unbranded one out of the result. Wrap such schemas with [`adopt`](./adopting.md) first.
