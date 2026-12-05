---
title: "TypeBox readOnly writeOnly Schemas"
sidebar: "Projections"
description: "Derive request and response schemas from one TypeBox schema: Type.Read drops writeOnly fields like password, Type.Write drops readOnly ones like id."
---

# Projections

Mark fields with `Type.Readonly` (output-only) and `Type.Writeonly` (input-only), then derive the input shape with `Type.Write` and the output shape with `Type.Read`. Both produce runtime schemas and static types, and they recurse through the whole tree: nested schemas, arrays, unions, intersections, `Type.Dependent` branches and `Type.Cyclic` definitions.

```ts
const User = Type.Object({
  id: Type.Readonly(Type.String()),
  email: Type.String({ format: 'email' }),
  password: Type.Writeonly(Type.String({ minLength: 8 })),
})

const CreateUser = Type.Write(User) // { email, password }
const PublicUser = Type.Read(User) // { id, email }
```

## Nesting projections

A projection nested in a full schema keeps its own shape. `Type.Object({ user: Type.Read(User) })`, `Type.Array(Type.Read(User))` and `Type.Union([Type.Read(User), Type.Null()])` are full schemas, validated and described as their write shape, but the write projection stops at the nested `Type.Read`: its users keep `id` and lose `password`.

```ts
const UserList = Type.Object({ total: Type.Integer(), items: Type.Array(Type.Read(User)) })
validate(UserList, { total: 1, items: [{ id: 'u1', email: 'a@b.co', password: 'secret123' }] })
// → { success: true, data: { total: 1, items: [{ id: 'u1', email: 'a@b.co' }] } }
```

A `readOnly` field of the outer schema itself is still cut, as in any full schema. `~standard.jsonSchema` and the static type follow the same rule. Projecting the whole tree gives the same items: `Type.Read(Type.Object({ total: Type.Integer(), items: Type.Array(User) }))`.

What counts as a nested projection is the schema `Type.Read` or `Type.Write` returned, with or without options, and `Type.Partial`, `Type.Required`, `Type.Pick` or `Type.Omit` of one, wherever it sits: an object property, an array, a union or intersection member, a record value, a `Type.Cyclic` definition. A part taken out of a projection does not count:

- `Type.Composite([Type.Read(User), Extra])` and `Type.Evaluate` of an intersection merge the members into one new object, which is projected as a whole: `id` is cut from it (`password` stays cut). Project the merged schema instead: `Type.Read(Type.Composite([User, Extra]))`.
- `Type.Read(User).properties.profile` placed in another schema is projected with that schema. Nest `Type.Read(Profile)` instead.

An explicit projection around the tree projects every node, nested projections included, so a `writeOnly` field never reaches a read result: `Type.Read(Type.Object({ user: Type.Write(User) }))` keeps neither `id` nor `password`.

Keep nested `Type.Read` out of request bodies. A read shape declares `id`, so a client-supplied `id` inside it is accepted and kept; nest `User` or `Type.Write(User)` there.

## Named projections

Options clone a projection into a standalone schema. `suffix` renames every `$id` in the tree — `'/user'` → `'/user/input'`, nested ids too — so read and write shapes get distinct names for doc generators. GraphQL-style naming works the same: `{ $id: 'User' }` + suffix `'Input'` → `'UserInput'`. Cyclic subtrees are renamed consistently (`$defs` keys, `$id`s and `$ref`s move together), so local resolution keeps working. Any other option overrides the root — an explicit `$id` wins over the suffixed one.

```ts
const UserInput = Type.Write(User, { suffix: '/input' }) // $id: '/user/input'
```

## Partial updates

`Type.Partial` makes every property optional **and strips property defaults**. Plain TypeBox keeps `default` annotations on the now-optional fields, so validating a PATCH body would quietly materialize defaults — an update without `status` would reset it to `'draft'`:

```ts
const Article = Type.Object({
  title: Type.String(),
  status: Type.Union(
    [Type.Literal('draft'), Type.Literal('published')],
    { default: 'draft' },
  ),
})

const ArticlePatch = Type.Partial(Article)

validate(ArticlePatch, { title: 'New title' })
// → { success: true, data: { title: 'New title' } }
//   `status` stays absent — a missing field means "leave it unchanged"
```

The strip is shallow, matching `Type.Partial`'s own semantics: a nested object, when present in the input, still validates (and defaults) against its full schema. Explicit `Type.Optional(Type.X({ default }))` outside `Partial` keeps working — there the default is a deliberate choice:

```ts
const Query = Type.Object({
  page: Type.Optional(Type.Integer({ default: 1 })),
})

validate(Query, {}) // → { success: true, data: { page: 1 } }
```
