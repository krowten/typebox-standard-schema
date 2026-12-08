// Standard JSON Schema (https://standardschema.dev/json-schema): the
// `~standard.jsonSchema.input()/output()` half of the interface.
//
// Turns the validation target of a schema (what targetOf() returns: the schema
// itself for a Read/Write projection, its write projection for a full schema)
// into a clean, fresh, plain-JSON JSON Schema for one of three targets. The
// projection has already cut the fields; this module only normalizes the
// result. It works on plain JSON and knows nothing about typebox.

import { excludedKey, ifFlagsKey } from './projection'

export type JsonSchemaTarget = 'draft-2020-12' | 'draft-07' | 'openapi-3.0' | (string & {})

// `libraryOptions` (all optional, unknown keys ignored):
//
// - keepIds: boolean        keep `$id` (default true; see settleIds)
// - inlineRoot: boolean     inline a root that is only a `$ref`, as produced by
//                           Type.Cyclic (default true)
// - components: object      openapi-3.0 only: a bag the recursive definitions
//                           are written to (`components.schemas`), referenced
//                           as `#/components/schemas/<Name>`
export type JsonSchemaOptions = {
  readonly target: JsonSchemaTarget
  readonly libraryOptions?: Record<string, unknown> | undefined
}

export type JsonSchemaIo = 'input' | 'output'

type Node = Record<string, unknown>
type Scope = Map<string, string>

const supported = ['draft-2020-12', 'draft-07', 'openapi-3.0'] as const
const jsonTypes = new Set(['string', 'number', 'integer', 'boolean', 'null', 'object', 'array'])
const headers: Record<string, string> = {
  'draft-2020-12': 'https://json-schema.org/draft/2020-12/schema',
  'draft-07': 'http://json-schema.org/draft-07/schema#',
}
const refPrefix: Record<string, string> = {
  'draft-2020-12': '#/$defs/',
  'draft-07': '#/definitions/',
  'openapi-3.0': '#/components/schemas/',
}

function fail(message: string): never {
  throw new Error(`typebox-standard-schema: ${message}`)
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value)

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function unique(items: unknown[]): unknown[] {
  return items.filter((item, index) => items.findIndex(other => same(other, item)) === index)
}

// ─── Structural walk over a plain JSON tree ─────────────────────────────────
// Only keyword positions that hold subschemas are visited: `default`, `const`,
// `enum`, `examples` are data and must never be mistaken for schemas.
const schemaMaps = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'] as const
const schemaLists = ['allOf', 'anyOf', 'oneOf', 'prefixItems'] as const
const schemaSingles = ['additionalItems', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties'] as const

// A shallow copy of `node` with every subschema replaced by `f(subschema)`;
// the container keywords named in `skip` are left alone.
function mapChildren(node: Node, f: (child: Node) => Node, skip: readonly string[] = []): Node {
  const out: Node = { ...node }
  const apply = (child: unknown): unknown => (isNode(child) ? f(child) : child)
  for (const key of schemaMaps) {
    const map = node[key]
    if (!skip.includes(key) && isNode(map))
      out[key] = Object.fromEntries(Object.entries(map).map(([name, child]) => [name, apply(child)]))
  }
  for (const key of schemaLists) {
    const list = node[key]
    if (Array.isArray(list))
      out[key] = list.map(apply)
  }
  for (const key of schemaSingles) {
    const child = node[key]
    if (isNode(child))
      out[key] = f(child)
  }
  if (Array.isArray(node.items))
    out.items = node.items.map(apply)
  else if (isNode(node.items))
    out.items = f(node.items)
  if (isNode(node.dependencies))
    out.dependencies = Object.fromEntries(Object.entries(node.dependencies).map(([name, child]) => [name, Array.isArray(child) ? child : apply(child)]))
  return out
}

// JSON pointer escaping for a definition name (RFC 6901), then percent-
// encoding for what a URI fragment can't hold ('#', '%', spaces, non-ASCII),
// plus the inverse.
function encodeName(name: string): string {
  const escaped = name.replaceAll('~', '~0').replaceAll('/', '~1')
  return escaped.replace(/[^\w\-.~!$&'()*+,;=:@?]/gu, encodeURIComponent)
}

function decodeName(name: string): string {
  let decoded = name
  try {
    decoded = decodeURIComponent(name)
  }
  catch {} // a stray '%' is part of the name
  return decoded.replaceAll('~1', '/').replaceAll('~0', '~')
}

// ─── Stage 1: hoist definitions, resolve refs ────────────────────────────────
// typebox's Type.Cyclic emits bare-name refs ({ $ref: 'Node' }) resolved
// against the nearest enclosing $defs entry (whose $id equals its key). Every
// definition, however deeply nested, is lifted to one root map and refs become
// real JSON pointers for the target.
//
// With `named`, a node below the root that carries an `$id` is a named type:
// it moves to the map under that name and every place it occurs becomes a
// `$ref` to it, as Zod, Valibot and ArkType emit their named types. A tool
// then sees one `User` used in three places rather than three copies, only
// the first of them named.
function hoist(root: Node, target: string, named: boolean): { node: Node, defs: Record<string, Node> } {
  // Null-prototype: a definition may be named '__proto__' or 'toString'.
  const defs: Record<string, Node> = Object.create(null)
  const sources = new Map<string, string>()
  const ids = new Map<string, Node>()
  function collect(node: Node): void {
    if (typeof node.$id === 'string' && !ids.has(node.$id))
      ids.set(node.$id, node)
    mapChildren(node, (child) => {
      collect(child)
      return child
    })
  }
  collect(root)

  // Two definitions with one name stay apart only if their content differs:
  // identical ones share a slot, different ones get `Name_2`, `Name_3`, ...
  // `context`: what the refs inside resolve against — the whole $defs block a
  // definition sits in. Two Type.Cyclic with the same `Wrap` but a different
  // `Val` beside it are different schemas.
  function allocate(key: string, def: Node, context = ''): { name: string, isNew: boolean } {
    const source = `${JSON.stringify(def)}\u0000${context}`
    for (let i = 0; ; i++) {
      const name = i === 0 ? key : `${key}_${i + 1}`
      const known = sources.get(name)
      if (known === undefined) {
        sources.set(name, source)
        defs[name] = {} // reserve the slot so recursion finds it
        return { name, isNew: true }
      }
      if (known === source)
        return { name, isNew: false }
    }
  }

  function resolve(ref: string, scopes: Scope[]): string {
    const pointer = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(ref)
    const key = pointer ? decodeName(pointer[1]!) : ref
    // Names in scope first, whatever they contain: a suffixed Type.Cyclic
    // calls its definition 'Node/input'.
    for (const scope of scopes) {
      const hit = scope.get(key)
      if (hit !== undefined)
        return refPrefix[target]! + encodeName(hit)
    }
    if (pointer || !/[:/#]/.test(ref)) {
      const byId = pointer ? undefined : ids.get(ref)
      if (byId) {
        const { name, isNew } = allocate(byId.$id as string, byId)
        if (isNew)
          defs[name] = visit(byId, scopes, true)
        return refPrefix[target]! + encodeName(name)
      }
      fail(`cannot resolve $ref "${ref}"`)
    }
    return ref // '#', other pointers and absolute URIs stay as written
  }

  // `definition`: the node is the root or a definition already, so its own
  // `$id` names it in place rather than moving it.
  function visit(node: Node, scopes: Scope[], definition = false): Node {
    if (named && !definition && typeof node.$id === 'string') {
      const { name, isNew } = allocate(node.$id, node)
      if (isNew)
        defs[name] = visit(node, scopes, true)
      return { $ref: refPrefix[target]! + encodeName(name) }
    }
    let local = scopes
    const containers = (['$defs', 'definitions'] as const).filter(key => isNode(node[key]))
    if (containers.length) {
      const scope: Scope = new Map()
      const fresh: Array<[string, Node]> = []
      const context = JSON.stringify(containers.map(container => node[container]))
      for (const container of containers) {
        for (const [key, def] of Object.entries(node[container] as Node)) {
          if (!isNode(def))
            continue
          const { name, isNew } = allocate(key, def, context)
          scope.set(key, name)
          if (typeof def.$id === 'string')
            scope.set(def.$id, name)
          if (isNew)
            fresh.push([name, def])
        }
      }
      local = [scope, ...scopes]
      for (const [name, def] of fresh)
        defs[name] = visit(def, local, true)
    }
    const out = mapChildren(node, child => visit(child, local), ['$defs', 'definitions'])
    delete out.$defs
    delete out.definitions
    if (typeof out.$ref === 'string')
      out.$ref = resolve(out.$ref, local)
    return out
  }

  return { node: visit(root, [], true), defs }
}

// `$id` stays where the author put it, so a consumer that cannot pass
// libraryOptions (any generic Standard Schema tool) still sees the names. It
// is dropped only where a validator could no longer read the document:
// - on a hoisted definition: its `$defs` key names it, and typebox's Type.Cyclic
//   sets `$id` equal to that key anyway;
// - on a repeat: Ajv refuses two schemas under one `$id`, and a schema nested
//   twice is the common case, so only the first occurrence keeps it;
// - above a local `$ref` below the root: `$id` starts a new base URI, which
//   would resolve '#/$defs/Node' against itself instead of the document.
function settleIds(hoisted: { node: Node, defs: Record<string, Node> }, keepIds: boolean): void {
  const seen = new Set<string>()
  // Returns whether the subtree holds a local ref.
  function walk(node: Node, isRoot: boolean): boolean {
    let local = typeof node.$ref === 'string' && node.$ref.startsWith('#')
    mapChildren(node, (child) => {
      local = walk(child, false) || local
      return child
    })
    if (typeof node.$id === 'string') {
      if (!keepIds || (local && !isRoot) || seen.has(node.$id))
        delete node.$id
      else
        seen.add(node.$id)
    }
    return local
  }
  walk(hoisted.node, true)
  for (const def of Object.values(hoisted.defs)) {
    delete def.$id
    walk(def, false)
  }
}

// ─── Stage 2: per-node rules (representability, io, target) ─────────────────
const nullSchema = (): Node => ({ nullable: true, enum: [null] })

// A node is the null schema if it has exactly its two keys, in any order.
const isNullSchema = (value: unknown): boolean => isNode(value) && Object.keys(value).length === 2 && value.nullable === true && same(value.enum, [null])

function adapt(n: Node, io: JsonSchemaIo, target: string): Node {
  // A bigint travels as a decimal string; x-native-type (the key oRPC uses)
  // tells a tool which type the string stands for. Its bounds were bigints,
  // dropped on the way in (see emitJsonSchema).
  if (n.type === 'bigint') {
    n.type = 'string'
    n.pattern = '^-?[0-9]+$'
    n['x-native-type'] = 'bigint'
  }
  // Representability: typebox has kinds with no JSON Schema meaning.
  const types = Array.isArray(n.type) ? n.type : n.type === undefined ? [] : [n.type]
  for (const type of types) {
    if (typeof type !== 'string' || !jsonTypes.has(type))
      fail(`type ${JSON.stringify(type)} has no JSON Schema representation`)
  }

  // Defaults are applied before checking: a defaulted property may be absent
  // from the input, and is always present in the output.
  const properties = isNode(n.properties) ? n.properties : undefined
  if (properties) {
    const withDefault = Object.keys(properties).filter((key) => {
      const property = properties[key]
      return isNode(property) && 'default' in property
    })
    if (withDefault.length) {
      const required = Array.isArray(n.required) ? n.required as string[] : []
      n.required = io === 'input'
        ? required.filter(key => !withDefault.includes(key))
        : [...required, ...withDefault.filter(key => !required.includes(key))]
    }
  }
  if (Array.isArray(n.required) && n.required.length === 0)
    delete n.required

  if (target === 'draft-2020-12') {
    if (Array.isArray(n.items)) {
      n.prefixItems = n.items
      if (n.additionalItems === false)
        n.items = false
      else if (isNode(n.additionalItems))
        n.items = n.additionalItems
      else
        delete n.items
    }
    delete n.additionalItems
    if (isNode(n.dependencies))
      splitDependencies(n, n.dependencies)
  }

  if (target === 'draft-07') {
    for (const key of ['unevaluatedItems', 'unevaluatedProperties', '$dynamicRef', '$dynamicAnchor', '$anchor', 'minContains', 'maxContains']) {
      if (key in n)
        fail(`"${key}" cannot be expressed in draft-07`)
    }
    if (Array.isArray(n.prefixItems)) {
      const rest = n.items
      n.items = n.prefixItems
      delete n.prefixItems
      if (rest !== undefined)
        n.additionalItems = rest
    }
    mergeDependencies(n)
    wrapRefSiblings(n)
  }

  if (target === 'openapi-3.0')
    openapi30(n)

  return n
}

function splitDependencies(n: Node, dependencies: Node): void {
  for (const [key, value] of Object.entries(dependencies)) {
    const slot = Array.isArray(value) ? 'dependentRequired' : 'dependentSchemas'
    n[slot] = { ...(n[slot] as Node | undefined), [key]: value }
  }
  delete n.dependencies
}

function mergeDependencies(n: Node): void {
  if (!isNode(n.dependentRequired) && !isNode(n.dependentSchemas))
    return
  n.dependencies = { ...(n.dependencies as Node | undefined), ...(n.dependentRequired as Node | undefined), ...(n.dependentSchemas as Node | undefined) }
  delete n.dependentRequired
  delete n.dependentSchemas
}

// Draft-07 and OpenAPI 3.0 ignore every sibling of $ref.
function wrapRefSiblings(n: Node): void {
  if (typeof n.$ref !== 'string' || Object.keys(n).length === 1)
    return
  const { $ref, allOf, ...rest } = n
  for (const key of Object.keys(n))
    delete n[key]
  Object.assign(n, rest, { allOf: [{ $ref }, ...(Array.isArray(allOf) ? allOf : [])] })
}

const openapiUnsupported = ['unevaluatedItems', 'unevaluatedProperties', '$dynamicRef', '$dynamicAnchor', 'minContains', 'maxContains', 'contains', 'propertyNames', 'if', 'then', 'else', 'dependentRequired', 'dependentSchemas', 'dependencies']

function openapi30(n: Node): void {
  for (const key of openapiUnsupported) {
    if (key in n)
      fail(`"${key}" cannot be expressed in OpenAPI 3.0`)
  }
  for (const key of ['$schema', '$id', '$comment', '$anchor', 'contentEncoding', 'contentMediaType'])
    delete n[key]

  if ('const' in n) {
    n.enum = [n.const]
    delete n.const
  }
  if (Array.isArray(n.examples)) {
    if (n.examples.length && !('example' in n))
      n.example = n.examples[0]
    delete n.examples
  }

  // type arrays: 'null' becomes nullable, several types become an anyOf — of
  // their own, beside any anyOf already there (the two must both hold), and
  // with null as one more member, since `nullable` means nothing without a
  // `type` next to it.
  if (Array.isArray(n.type)) {
    const kinds = (n.type as string[]).filter(type => type !== 'null')
    const nullable = kinds.length !== n.type.length
    if (kinds.length === 1) {
      n.type = kinds[0]
      if (nullable)
        n.nullable = true
    }
    else {
      delete n.type
      if (kinds.length) {
        const types = [...kinds.map(type => ({ type })), ...(nullable ? [nullSchema()] : [])]
        if (Array.isArray(n.anyOf))
          n.allOf = [...(Array.isArray(n.allOf) ? n.allOf : []), { anyOf: types }]
        else
          n.anyOf = types
      }
      else {
        Object.assign(n, nullSchema())
      }
    }
  }
  else if (n.type === 'null') {
    delete n.type
    Object.assign(n, nullSchema())
  }
  // anyOf: [X, null] with a typed X folds into X { nullable }
  if (Array.isArray(n.anyOf) && n.anyOf.length === 2) {
    const members = n.anyOf as unknown[]
    const index = members.findIndex(isNullSchema)
    const other = members[1 - index]
    // Only when nothing of the node itself would be overwritten; an enum
    // must list null to let it through.
    if (index >= 0 && isNode(other) && typeof other.type === 'string' && !('$ref' in other) && !('nullable' in other)
      && Object.keys(other).every(key => !(key in n))) {
      delete n.anyOf
      Object.assign(n, other, { nullable: true })
      if (Array.isArray(n.enum) && !n.enum.includes(null))
        n.enum = [...n.enum, null]
    }
  }

  // numeric exclusive bounds -> boolean form
  for (const [bound, flag] of [['minimum', 'exclusiveMinimum'], ['maximum', 'exclusiveMaximum']] as const) {
    const exclusive = n[flag]
    const inclusive = n[bound]
    if (typeof exclusive === 'number') {
      const stricter = typeof inclusive !== 'number' || (bound === 'minimum' ? exclusive >= inclusive : exclusive <= inclusive)
      if (stricter) {
        n[bound] = exclusive
        n[flag] = true
      }
      else {
        delete n[flag]
      }
    }
  }

  // tuples: positional items become a union item schema with fixed length
  if (Array.isArray(n.prefixItems) || Array.isArray(n.items)) {
    const positional = (Array.isArray(n.prefixItems) ? n.prefixItems : n.items) as unknown[]
    const rest = Array.isArray(n.prefixItems) ? n.items : n.additionalItems
    const members = unique(isNode(rest) ? [...positional, rest] : positional)
    n.items = members.length === 1 ? members[0] : members.length ? { anyOf: members } : {}
    // Positions are optional unless minItems says otherwise; only a closed
    // tuple caps the length.
    if (rest === false)
      n.maxItems = typeof n.maxItems === 'number' ? Math.min(n.maxItems, positional.length) : positional.length
    delete n.prefixItems
    delete n.additionalItems
  }
  else if (n.items === false) {
    n.maxItems = 0
    delete n.items
  }
  else {
    delete n.additionalItems
  }

  // Record: patternProperties become additionalProperties
  if (isNode(n.patternProperties)) {
    const values = unique(Object.values(n.patternProperties))
    if (values.length) {
      const value = values.length === 1 ? values[0] : { anyOf: values }
      n.additionalProperties = isNode(n.additionalProperties) ? { anyOf: [value, n.additionalProperties] } : value
    }
    delete n.patternProperties
  }

  wrapRefSiblings(n)
}

function transform(node: Node, io: JsonSchemaIo, target: string): Node {
  return adapt(mapChildren(node, child => transform(child, io, target)), io, target)
}

// OpenAPI 3.0 has no local definitions: inline them, or refuse recursion.
function inline(node: Node, defs: Record<string, Node>, stack: string[]): Node {
  const prefix = refPrefix['openapi-3.0']!
  if (typeof node.$ref === 'string' && node.$ref.startsWith(prefix)) {
    const name = decodeName(node.$ref.slice(prefix.length))
    if (stack.includes(name))
      fail(`recursive schema "${name}" cannot be expressed in OpenAPI 3.0 without components; pass libraryOptions.components or use draft-07/draft-2020-12`)
    return inline(structuredClone(defs[name]!), defs, [...stack, name])
  }
  return mapChildren(node, child => inline(child, defs, stack))
}

const computedDefault = '\u0000typebox-standard-schema:computed-default'
const dataKeys = new Set(['default', 'const', 'enum', 'examples'])

// A projection cut these keys from an object that still accepts additional
// properties, which is every object without `additionalProperties: false`
// (typebox's default is open). Validation strips them (strip() in
// validate.ts), so the output never carries one, but the JSON Schema would
// still accept them as extras: a consumer that checks or trims a value by the
// published schema would let a writeOnly password through. The output side
// forbids them by name, as `not: { anyOf: [{ required: [key] }] }`, which
// every target can express (OpenAPI 3.0 has no propertyNames). The input side
// stays silent: there a cut key is accepted and dropped, not refused.
//
// Validation also removes a key another union branch cut, from a branch that
// does not declare it itself, and a key a Dependent's `if` marks, from the
// branch taken (the `else` may declare it); those are forbidden there too.
function forbidCutKeys(value: unknown): unknown {
  if (!isNode(value))
    return value
  let node = forbidding(value, cutKeysOf(value), [])
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = value[key]
    if (!Array.isArray(branches) || !branches.some(branch => isNode(branch) && cutKeysOf(branch).length))
      continue
    node = { ...node, [key]: branches.map((branch, i) => isNode(branch)
      ? forbidding(branch, cutKeysOf(branch), branches.flatMap((other, j) => j !== i && isNode(other) ? cutKeysOf(other) : []))
      : branch) }
  }
  const flags = value[ifFlagsKey]
  if (Array.isArray(flags) && isNode(value.if) && isNode(value.if.properties)) {
    const marked = Object.entries(value.if.properties).filter(([, property]) => isNode(property) && flags.some(flag => property[flag] === true)).map(([key]) => key)
    if (marked.length) {
      node = { ...node }
      if (isNode(value.then))
        node.then = forbidding(value.then, [...cutKeysOf(value.then), ...marked], [])
      if (isNode(value.else))
        node.else = forbidding(value.else, cutKeysOf(value.else), marked)
    }
  }
  return node
}

function cutKeysOf(node: Node): string[] {
  const cut = node[excludedKey]
  return Array.isArray(cut) ? cut : []
}

// Whether a node holds a schema for `key` of its own: an uncut property, a
// matching pattern, an additionalProperties schema.
function declaresKey(node: Node, key: string): boolean {
  if (isNode(node.properties) && Object.hasOwn(node.properties, key))
    return !cutKeysOf(node).includes(key)
  const patterns = isNode(node.patternProperties) ? Object.keys(node.patternProperties) : []
  return patterns.some(pattern => new RegExp(pattern, 'u').test(key)) || isNode(node.additionalProperties)
}

// `node` refusing `own` keys outright and `others` where it declares nothing
// for them. A copy, carrying the `if` marks along (the walk reaches it next);
// the cut keys are dealt with here.
function forbidding(node: Node, own: readonly string[], others: readonly string[]): Node {
  const closed = node.additionalProperties === false && node.patternProperties === undefined
  const keys = [...new Set([...own, ...others.filter(key => !declaresKey(node, key))])]
  if (!keys.length || closed)
    return own.length || others.length ? withFlags({ ...node }, node) : node
  const forbid = { anyOf: keys.map(key => ({ required: [key] })) }
  const out = node.not === undefined ? { ...node, not: forbid } : { ...node, allOf: [...(Array.isArray(node.allOf) ? node.allOf : []), { not: forbid }] }
  return withFlags(out, node)
}

function withFlags(copy: Node, node: Node): Node {
  if (ifFlagsKey in node)
    Object.defineProperty(copy, ifFlagsKey, { value: node[ifFlagsKey], enumerable: false })
  return copy
}

function withoutIds(node: Node): Node {
  const out = mapChildren(node, withoutIds)
  delete out.$id
  return out
}

function dropComputedDefaults(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(dropComputedDefaults)
    return
  }
  if (!isNode(value))
    return
  if (value.default === computedDefault)
    delete value.default
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'const' && key !== 'enum' && key !== 'examples' && key !== 'default')
      dropComputedDefaults(child)
  }
}

// ─── Entry point ────────────────────────────────────────────────────────────
// Every call builds a fresh object: consumers (the AI SDK among them) mutate
// what they get back, so nothing here may be cached or shared.
export function emitJsonSchema(schema: object, io: JsonSchemaIo, options: JsonSchemaOptions): Record<string, unknown> {
  const target: unknown = options?.target
  if (typeof target !== 'string' || !(supported as readonly string[]).includes(target))
    fail(`unsupported JSON Schema target ${JSON.stringify(target)} (supported: ${supported.join(', ')})`)
  const library = options.libraryOptions ?? {}
  const keepIds = library.keepIds !== false
  const components = isNode(library.components) ? library.components : undefined

  // None of typebox's markers or this package's own bookkeeping is enumerable,
  // so a JSON round trip is a complete, plain, independent copy. A function
  // default (computed on each validation) has no JSON form: it stays as a
  // placeholder so its property still counts as defaulted, and is dropped below.
  let plain: unknown
  try {
    // Objects under a data keyword are data, written as they are; objects
    // under properties, $defs and the like map names to schemas — a property
    // named `default` or `trim` is a schema.
    const data = new WeakSet<object>()
    const maps = new WeakSet<object>()
    plain = JSON.parse(JSON.stringify(schema, function (this: object, key: string, value: unknown) {
      const named = maps.has(this)
      let out: unknown
      if (!named && key === 'default' && typeof value === 'function') {
        out = computedDefault
      }
      else if (data.has(this) || (!named && dataKeys.has(key))) {
        // A bigint has no JSON form: as data it is written the way it
        // travels, a decimal string.
        out = typeof value === 'bigint' ? String(value) : value
        if (typeof out === 'object' && out !== null)
          data.add(out)
        return out
      }
      // A bigint bound (minimum, multipleOf) means nothing on the string a
      // bigint travels as. `trim: true` and a string errorMessage are
      // validation-only (a function one has no JSON form anyway).
      else if (typeof value === 'bigint' || (key === 'trim' && typeof value === 'boolean') || (key === 'errorMessage' && typeof value !== 'object')) {
        return undefined
      }
      else {
        out = io === 'output' ? forbidCutKeys(value) : value
      }
      if (!named && (schemaMaps as readonly string[]).includes(key) && typeof out === 'object' && out !== null)
        maps.add(out)
      return out
    }))
  }
  catch (error) {
    fail(`schema is not JSON-serializable (${(error as Error).message})`)
  }
  if (!isNode(plain))
    fail('only object schemas can be converted')

  delete plain.$schema // a foreign draft header (adopted schemas) is replaced below
  const hoisted = hoist(plain, target, keepIds)
  settleIds(hoisted, keepIds)
  let root = transform(hoisted.node, io, target)
  const defs = Object.fromEntries(Object.entries(hoisted.defs).map(([name, def]) => [name, transform(def, io, target)]))

  // A root that is only a ref (Type.Cyclic) gets the definition inlined, so the
  // root states its own type; the definition stays for the recursive refs.
  // The copy goes without the $ids inside it: the definition keeps them, and
  // Ajv refuses two schemas under one $id.
  const prefix = refPrefix[target]!
  if (library.inlineRoot !== false && typeof root.$ref === 'string' && root.$ref.startsWith(prefix) && Object.keys(root).length === 1) {
    const def = defs[decodeName(root.$ref.slice(prefix.length))]
    if (def)
      root = withoutIds(structuredClone(def))
  }

  dropComputedDefaults(root)
  Object.values(defs).forEach(dropComputedDefaults)

  if (target === 'openapi-3.0') {
    if (!components)
      return inline(root, defs, [])
    const schemas = isNode(components.schemas) ? components.schemas : (components.schemas = {}) as Node
    for (const [name, def] of Object.entries(defs)) {
      if (Object.hasOwn(schemas, name) && !same(schemas[name], def))
        fail(`components.schemas.${name} already holds a different schema`)
      Object.defineProperty(schemas, name, { value: def, enumerable: true, writable: true, configurable: true })
    }
    return root
  }

  const result: Node = { $schema: headers[target], ...root }
  if (Object.keys(defs).length)
    result[target === 'draft-07' ? 'definitions' : '$defs'] = defs
  return result
}
