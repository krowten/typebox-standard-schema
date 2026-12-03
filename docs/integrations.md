---
title: "TypeBox with tRPC, Hono, Elysia, SvelteKit"
sidebar: "All integrations"
description: "Use TypeBox schemas in tRPC, Hono, Elysia, oRPC, h3, SvelteKit, TanStack Form, React Hook Form, next-safe-action, T3 Env and Nuxt UI, tested."
---

# Framework integrations

Every schema built with this package's `Type` carries `~standard`, so any tool that accepts a [Standard Schema](https://standardschema.dev) takes it as is. There's no adapter package to install and nothing to register.

The examples below share one schema:

```ts
import { Type } from 'typebox-standard-schema'

const User = Type.Object({
  id: Type.Readonly(Type.String()),
  name: Type.String({ minLength: 1 }),
  password: Type.Writeonly(Type.String({ minLength: 8 })),
})
```

Validate request bodies, form values and arguments against `Type.Write(User)`: a client can't set `id`, and if it sends one anyway, the field is dropped before your handler sees it. Validate what you send back against `Type.Read(User)` where the framework checks output: `password` never leaves the server.

Each integration below was run against a real project created with the framework's own starter: type inference, a valid request, an invalid one, and the projection strip.

| Library | Tested version | Input | Output | Read-only field from the client |
| --- | --- | --- | --- | --- |
| [Elysia](./elysia.md) | 1.4.30 | ✅ | ✅ | dropped |
| [Hono](./hono.md) (`@hono/standard-validator`) | 4.13 / 0.4.0 | ✅ | — | dropped |
| [tRPC](./trpc.md) | 11.19 | ✅ | ✅ | dropped |
| [oRPC](#orpc) | 1.15.7 | ✅ | ✅ | dropped |
| [h3 / Nitro](#h3-and-nitro) | h3 2.0.5 | ✅ | — | dropped |
| [Fastify](#fastify) | 5.12.7 | JSON Schema | JSON Schema | kept, unless you use a Standard Schema plugin |
| [SvelteKit remote functions](./sveltekit.md) | kit 3.1 | ✅ | — | dropped |
| [TanStack Form](./tanstack-form.md) | 1.33.5 | ✅ | — | see notes |
| [TanStack Router](#tanstack-router) | 1.170 | ✅ | — | see notes |
| [React Hook Form](./react-hook-form.md) | 7.90 / resolvers 5.9 | ✅ | — | dropped |
| [next-safe-action](#next-safe-action) | 8.7.3 | ✅ | — | dropped |
| [T3 Env](#t3-env) | env-core 0.13 | ✅ | — | — |
| [Nuxt UI](#nuxt-ui) | 4.12 | ✅ | — | dropped |

The rest of the [list of tools that accept Standard Schema](https://standardschema.dev/schema#what-tools-frameworks-accept-spec-compliant-schemas) works the same way. Validation always runs this package's pipeline, coercion and defaults included; see [Validation](./validation.md) for what that does to incoming values.

## Server frameworks

[Elysia](./elysia.md), [Hono](./hono.md) and [tRPC](./trpc.md) have their own pages with complete examples.

### oRPC

```ts
import { os } from '@orpc/server'

export const createUserProcedure = os
  .route({ method: 'POST', path: '/users' })
  .input(Type.Write(User))
  .output(Type.Read(User))
  .handler(({ input }) => createUser(input))
```

oRPC sends structured issues with paths in its `400` response out of the box.

### h3 and Nitro

h3 2.x validates with any Standard Schema; Nitro 3 builds on it.

```ts
import { H3, readValidatedBody } from 'h3'

const app = new H3()

app.post('/users', async (event) => {
  const user = await readValidatedBody(event, Type.Write(User))
  return createUser(user)
})
```

`getValidatedQuery` and `defineValidatedHandler({ validate: { body } })` take the same schemas. Failures come back as `400` with the issues in `data.issues`.

### Fastify

Fastify doesn't take Standard Schema natively: it takes JSON Schema and compiles it with Ajv. The schemas here are JSON Schema, so they work there too, including with `@fastify/type-provider-typebox` and `@fastify/swagger`:

```ts
app.post('/users', {
  schema: { body: Type.Write(User), response: { 200: Type.Read(User) } },
}, handler)
```

On that path Ajv validates, not this package. Ajv treats `readOnly` and `writeOnly` as annotations, so a client-sent `id` reaches the handler, and Fastify's own coercion rules apply. To get the projection strip, either call [`parse`](./validation.md#targets-and-parse) in the handler, or register the community plugin `fastify-standard-schema`, which routes validation through `~standard`.

## Forms and full-stack frameworks

[SvelteKit remote functions](./sveltekit.md), [TanStack Form](./tanstack-form.md) and [React Hook Form](./react-hook-form.md) have their own pages with complete examples.

### TanStack Router

```ts
const Search = Type.Object({
  q: Type.String({ minLength: 1 }),
  page: Type.Optional(Type.Integer({ minimum: 1, default: 1 })),
})

const usersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/users',
  validateSearch: Search,
})
```

Search params are coerced from the URL and defaults are filled in. The router keeps search params the schema doesn't declare in `match.search`, and that includes a `readOnly` one: validation removes it from the value it returns, but the router puts the raw param back beside the validated ones. Search params are not a trust boundary anyway; validate again on the server whatever the server acts on.

### next-safe-action

```ts
'use server'

export const createUser = actionClient
  .inputSchema(Type.Write(User))
  .action(async ({ parsedInput }) => save(parsedInput))
```

Issues come back in `validationErrors`, keyed by field.

### T3 Env

Each variable takes its own schema. Coercion parses the strings `process.env` holds, and an unset variable gets its default:

```ts
import { createEnv } from '@t3-oss/env-core'

export const env = createEnv({
  server: {
    DATABASE_URL: Type.String({ format: 'uri' }),
    PORT: Type.Integer({ minimum: 1, maximum: 65535, default: 3000 }),
    DEBUG: Type.Boolean({ default: false }),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
})
```

### Nuxt UI

`<UForm>` takes the schema directly, and `@submit` receives the validated, stripped data:

```vue
<UForm :schema="CreateUser" :state="state" @submit="onSubmit">
  <UFormField name="name" label="Name"><UInput v-model="state.name" /></UFormField>
</UForm>
```
