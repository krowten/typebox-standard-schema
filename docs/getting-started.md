---
title: "Install TypeBox Standard Schema"
sidebar: "Getting started"
description: "Install typebox-standard-schema, build a TypeBox schema and validate it through the Standard Schema interface in a few minutes, with Bun or Node."
---

# Getting started

## Installation

<!-- tabs -->

**bun**

```sh
bun add typebox-standard-schema
```

**npm**

```sh
npm install typebox-standard-schema
```

<!-- /tabs -->

typebox is a regular dependency of this package — don't install it separately, and don't import it directly: the curated export surface (`Type`, `validate`, `Value`, types) is the entire public API, and schemas built by a stray second TypeBox would miss `~standard`. TypeScript (>=5) is an optional peer dependency.

## Requirements

- **ES modules only.** The package ships one ESM build and no CommonJS one: use `import`, or `await import()` from CommonJS code. Bundlers (Vite, webpack, esbuild, Rollup) handle it as usual.
- **Runtimes:** Node.js 18 or later, Bun, Deno, and current browsers. It needs `structuredClone` (used to copy data whose reading throws, when the data holds something other than plain objects and arrays), which all of them have, and nothing Node-specific, so it also runs in edge runtimes and in the browser for form validation.
- **Validators are compiled to JavaScript functions** the first time a schema validates. Where generating code is forbidden (a strict Content Security Policy without `'unsafe-eval'`, Cloudflare Workers), TypeBox detects it and interprets the schema instead: same results, slower.
- **TypeScript 5 or later** if you use TypeScript. It is an optional peer dependency: plain JavaScript works too, without the static types.

## Usage

```ts
import type { Static } from 'typebox-standard-schema'
import { Type, validate } from 'typebox-standard-schema'

const User = Type.Object(
  {
    id: Type.Readonly(Type.String()),
    email: Type.String({ format: 'email' }),
    password: Type.Writeonly(Type.String({ minLength: 8 })),
  },
  { $id: '/user' }, // optional — a name for doc generators, nothing more
)

// Input shape: no readOnly fields → { email, password }
const CreateUser = Type.Write(User)
type CreateUser = Static<typeof CreateUser>

// Output shape: no writeOnly fields → { id, email }
const PublicUser = Type.Read(User)

// Direct validation (validates the write projection — inputs are the common case)
const result = validate(User, { email: 'a@b.c', password: 'secret123' })
if (result.success)
  console.log(result.data) // typed as the write shape: { email, password }
else console.log(result.errors) // [{ message, keyword, params, path }]

// Or hand the schema to any Standard Schema consumer — ~standard is already there
User['~standard'].validate({ email: 'a@b.c', password: 'secret123' })

// Consumers infer real types through the spec, receiver-aware
// (import type { StandardSchemaV1 } from '@standard-schema/spec'):
type In = StandardSchemaV1.InferInput<typeof User> // { email, password } — the write shape
type Out = StandardSchemaV1.InferOutput<typeof PublicUser> // { id, email } — the read shape
```

Next: build a complete API in the [tutorial](./tutorial.md), or read how [Projections](./projections.md) shape input and output and how [Validation](./validation.md) works.
