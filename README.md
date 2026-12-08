# typebox-standard-schema

[![npm version](https://img.shields.io/npm/v/typebox-standard-schema.svg)](https://www.npmjs.com/package/typebox-standard-schema)
[![CI](https://github.com/krowten/typebox-standard-schema/actions/workflows/ci.yml/badge.svg)](https://github.com/krowten/typebox-standard-schema/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

typebox-standard-schema makes every [TypeBox](https://github.com/sinclairzx81/typebox) 1.x schema a [Standard Schema](https://standardschema.dev) validator, so it works directly in tRPC, Hono, Elysia, TanStack Form, React Hook Form, SvelteKit remote functions and the other tools that accept Zod or Valibot, with no adapter. From one schema it also derives the request and response shapes, using JSON Schema `readOnly` and `writeOnly`, and it emits clean JSON Schema for OpenAPI, AI SDK tools and MCP.

**[Documentation](https://krowten.github.io/typebox-standard-schema/)** · [Getting started](https://krowten.github.io/typebox-standard-schema/getting-started/) · [Framework integrations](https://krowten.github.io/typebox-standard-schema/integrations/) · [API](https://krowten.github.io/typebox-standard-schema/api/)

## Installation

```bash
bun add typebox-standard-schema
# or
npm install typebox-standard-schema
```

TypeBox 1.x comes with the package: import `Type` and everything else from `typebox-standard-schema`, not from `typebox`.

## Quick start

One schema describes a user; `Type.Write` and `Type.Read` derive the request and the response from it. Here with [Hono](https://krowten.github.io/typebox-standard-schema/hono/):

```ts
import { sValidator } from '@hono/standard-validator'
import { Hono } from 'hono'
import { parse, Type } from 'typebox-standard-schema'

const User = Type.Object({
  id: Type.Readonly(Type.Integer()), // set by the server
  email: Type.String({ format: 'email' }),
  password: Type.Writeonly(Type.String({ minLength: 8 })), // never sent back
})

const users: Array<{ id: number, email: string, password: string }> = []
const app = new Hono()

app.post('/users', sValidator('json', Type.Write(User)), (c) => {
  const input = c.req.valid('json') // { email: string, password: string }
  const row = { id: users.length + 1, ...input }
  users.push(row)
  return c.json(parse(Type.Read(User), row), 201) // { id, email }
})

export default app
```

A client-sent `id` is dropped before the handler runs, and the password never leaves the server: at runtime and in the types. The array stands in for a database.

## Works with

Every schema carries `~standard`, so any tool that accepts a Standard Schema takes it as is. Each of these was tested against a project made with the framework's own starter:

- **Servers:** [Hono](https://krowten.github.io/typebox-standard-schema/hono/), [tRPC](https://krowten.github.io/typebox-standard-schema/trpc/), [Elysia](https://krowten.github.io/typebox-standard-schema/elysia/), [oRPC, h3 / Nitro, Fastify](https://krowten.github.io/typebox-standard-schema/integrations/#server-frameworks)
- **Forms and full-stack:** [SvelteKit remote functions](https://krowten.github.io/typebox-standard-schema/sveltekit/), [TanStack Form](https://krowten.github.io/typebox-standard-schema/tanstack-form/), [React Hook Form](https://krowten.github.io/typebox-standard-schema/react-hook-form/), [TanStack Router, next-safe-action, T3 Env, Nuxt UI](https://krowten.github.io/typebox-standard-schema/integrations/#forms-and-full-stack-frameworks)
- **JSON Schema consumers:** OpenAPI generators, the [AI SDK](https://krowten.github.io/typebox-standard-schema/json-schema/#ai-sdk-tools) and the [MCP SDK](https://krowten.github.io/typebox-standard-schema/json-schema/#mcp-tools), through [Standard JSON Schema](https://krowten.github.io/typebox-standard-schema/json-schema/)

## Features

- **Standard Schema out of the box:** no adapter, no compile step; `StandardSchemaV1.InferInput` / `InferOutput` resolve to real shapes.
- **[Read/write projections](https://krowten.github.io/typebox-standard-schema/projections/):** mark fields `Type.Readonly` / `Type.Writeonly`, derive input and output schemas with `Type.Write` / `Type.Read`. Cut fields are removed from validated data, through nested objects, arrays, unions and recursive schemas.
- **[Form-friendly validation](https://krowten.github.io/typebox-standard-schema/validation/):** strings from forms, query strings and env vars are coerced by Ajv's rules, defaults are applied, strings can be trimmed, keys the schema doesn't declare are dropped, issues come flat with field paths and one issue per failed union. Messages can be set per field or for all issues, per request. The input is never mutated and validation never throws.
- **[Input and output types](https://krowten.github.io/typebox-standard-schema/validation/#input-and-output-types):** a field with a default is optional going in and always there coming out, `Type.Date` takes a string and returns a `Date`, and `Type.Codec` values are decoded.
- **[Standard JSON Schema](https://krowten.github.io/typebox-standard-schema/json-schema/):** `schema['~standard'].jsonSchema.input()` / `.output()` return plain JSON Schema for draft 2020-12, draft-07 or OpenAPI 3.0. The output side of a projection forbids the keys it cut, so a tool that trims data by the JSON Schema can't let a `writeOnly` field through. A schema named with `$id` becomes one definition in `$defs`, referenced by `$ref` everywhere it occurs.
- **[Composition](https://krowten.github.io/typebox-standard-schema/composing/):** compose by nesting, flatten objects with `Type.Composite`, replace fields with `Type.Override`, recursive types with `Type.Cyclic`; projections survive all of it. No registry; validators are JIT-compiled and cached.

## Why this package

TypeBox doesn't implement Standard Schema itself. The alternatives:

- **[TypeMap](https://github.com/sinclairzx81/typemap)**, by TypeBox's author, compiles a schema into a validator that carries `~standard`. It is built for the 0.34 line (`@sinclair/typebox`), not TypeBox 1.x, and you pass `Compile(User)` around rather than `User`.
- **A hand-written adapter** around `typebox/compile` covers the happy path in a dozen lines. It leaves out per-field issue paths, coercion and defaults that don't touch the caller's object, typed `InferInput` / `InferOutput`, Standard JSON Schema, projections, and validation that stays fast on recursive unions.
- **Zod, Valibot or ArkType**, if JSON Schema doesn't need to be the source of truth: see the [comparison](https://krowten.github.io/typebox-standard-schema/comparison/).

## Documentation

- [Getting started](https://krowten.github.io/typebox-standard-schema/getting-started/), [Tutorial: a REST API](https://krowten.github.io/typebox-standard-schema/tutorial/) with Hono, SQLite, tests, OpenAPI and Docker
- [Projections](https://krowten.github.io/typebox-standard-schema/projections/), [Composing](https://krowten.github.io/typebox-standard-schema/composing/), [Recursive schemas](https://krowten.github.io/typebox-standard-schema/recursive/)
- [Validation](https://krowten.github.io/typebox-standard-schema/validation/): the pipeline, coercion rules, issue shape, `parse`
- [Custom formats and checks](https://krowten.github.io/typebox-standard-schema/custom-formats/), [Adopting external schemas](https://krowten.github.io/typebox-standard-schema/adopting/) (Drizzle ORM)
- [JSON Schema & OpenAPI](https://krowten.github.io/typebox-standard-schema/json-schema/), [API reference](https://krowten.github.io/typebox-standard-schema/api/)

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](./CONTRIBUTING.md). The project uses [Bun](https://bun.sh); `bun run test` runs everything CI does.

## License

MIT © [Vladimir Kraikovskii](https://github.com/krowten)
