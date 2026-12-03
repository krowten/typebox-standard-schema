---
title: "Recursive TypeBox schemas with Type.Cyclic"
sidebar: "Recursive schemas"
description: "Model trees and other recursive types with Type.Cyclic: definitions live in the schema’s own $defs, so it stays self-contained and fully typed."
---

# Recursive schemas

Value composition cannot express cycles (a `const` cannot reference itself in its own initializer — that's JavaScript, not a library limitation). For recursion use `Type.Cyclic`: definitions live in the schema's own `$defs` and string refs resolve locally, so the schema stays self-contained and static inference works through the cycle:

```ts
const Tree = Type.Cyclic({
  Node: Type.Object({
    value: Type.String(),
    children: Type.Array(Type.Ref('Node')), // resolves against $defs, not a registry
  }),
}, 'Node')

type Tree = Static<typeof Tree> // { value: string, children: Tree[] } — recursive
```

The second argument names the root definition, the type the schema as a whole describes. It is required: without it TypeBox would build a schema that accepts anything. A missing name, or one that isn't a key of the definitions, throws a `TypeError` (`Type.Cyclic needs the name of its root definition as the second argument (got undefined)`). Several definitions can refer to one another; only the root is validated against directly.

Give definitions names that are unique across the schemas you nest together: two `Type.Cyclic` with the same definition name in one schema collide in TypeBox's reference resolution.

`Type.Read` / `Type.Write` project `$defs` definitions too. Note: `Type.Ref` is only meaningful inside `Type.Cyclic` — there is no global registry to resolve against anywhere else.
