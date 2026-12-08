---
title: "SvelteKit Remote Functions with TypeBox"
sidebar: "SvelteKit"
description: "Validate SvelteKit remote functions (form, query, command) with TypeBox: form fields coerced from strings, issues on each field, readOnly fields blocked."
---

# SvelteKit remote functions

SvelteKit's remote functions, `query`, `command` and `form`, validate their argument with any Standard Schema. A schema built with this package's `Type` goes in as is, and form fields, which always arrive as strings, are [coerced](./validation.md) to the types the schema asks for.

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

## A form

```ts
// src/routes/signup/user.remote.ts
import { form } from '$app/server'
import { Type } from 'typebox-standard-schema'

const User = Type.Object({
  id: Type.Readonly(Type.Integer()),
  email: Type.String({ format: 'email' }),
  age: Type.Integer({ minimum: 13 }),
  password: Type.Writeonly(Type.String({ minLength: 8 })),
})

export const signup = form(Type.Write(User), async (user) => {
  // user: { email: string, age: number, password: string }
  await db.insertUser(user)
})
```

```svelte
<!-- src/routes/signup/+page.svelte -->
<script lang="ts">
  import { signup } from './user.remote'
</script>

<form {...signup}>
  <input {...signup.fields.email.as('email')} />
  <input {...signup.fields.age.as('number')} />
  <input {...signup.fields.password.as('password')} />

  {#each signup.fields.allIssues() ?? [] as issue}
    <p>{issue.message}</p>
  {/each}

  <button>Sign up</button>
</form>
```

`db` stands for your data layer. The age arrives as the string `'42'` and reaches the handler as the number `42`; `'abc'` is reported on the `age` field. `Type.Write(User)` has no `id`, so a crafted request can't set one.

A key the schema doesn't declare is dropped from what the handler receives, so `user` can go straight into the insert: a crafted `role=admin` field never reaches it.

## Checkboxes, whitespace and messages

An unchecked checkbox sends nothing, so SvelteKit refuses a form schema whose input has a required boolean. Give the field a default: `Type.Boolean({ default: false })` is optional in the schema's input type and always a `boolean` in the handler ([Input and output types](./validation.md#input-and-output-types)).

`trim: true` trims a text field before it is checked, so a name made of spaces fails `minLength: 1`. `errorMessage` sets the text shown for a field, and as a function it runs on every submission, so it can read the language of the request through `getRequestEvent()`:

```ts
// src/routes/settings/settings.remote.ts
import { form, getRequestEvent } from '$app/server'
import { Type } from 'typebox-standard-schema'

const t = (en: string, de: string) => () => getRequestEvent().locals.locale === 'de' ? de : en

const Settings = Type.Object({
  name: Type.String({ trim: true, minLength: 1, errorMessage: t('Enter your name', 'Namen eingeben') }),
  newsletter: Type.Boolean({ default: false }),
})

export const save = form(Settings, async ({ name, newsletter }) => {
  // name: string, trimmed; newsletter: boolean
  await db.saveSettings({ name, newsletter })
})
```

`locals.locale` stands for wherever your app keeps the language, set in a `handle` hook. To translate every message rather than one field's, use [`setErrorMessage`](./validation.md#custom-messages) once, in `hooks.server.ts`.

## Queries and commands

`query` and `command` take a schema the same way:

```ts
import { command, query } from '$app/server'
import { Type } from 'typebox-standard-schema'

export const getUser = query(Type.Object({ id: Type.Integer() }), ({ id }) => db.findUser(id))

export const rename = command(
  Type.Object({ id: Type.Integer(), name: Type.String({ minLength: 1 }) }),
  ({ id, name }) => db.renameUser(id, name),
)
```

For these two, SvelteKit answers an invalid argument with a bare `400` by design; the issues are only sent back for `form`.
