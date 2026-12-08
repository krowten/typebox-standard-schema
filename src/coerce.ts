// Convert and Default, the two coercion stages of the validation pipeline,
// done the way typebox's Value.Convert/Value.Default do them — except for
// unions. typebox resolves a union by running the whole stage on a fresh
// copy of the value once per branch, recursively: on a recursive union every
// level multiplies the work by the number of branches, and a payload of a
// couple of hundred bytes takes seconds (valid data included, once the
// matching branch isn't the first). Here a value is never copied to be
// tried: both stages are pure, copy-on-write, so a (schema, value) result can
// be memoized for the call and every pair is worked out once; and branches a
// value can't possibly match are ruled out before any work.
//
// Leaf kinds (String, Number, Literal, ...) convert from strings only, by
// Ajv's coerceTypes rules (toType below); those without a JSON type (Enum,
// BigInt) still by typebox itself. Composite kinds are
// walked here, following typebox's own rules for each, with one deliberate
// difference: an object's additionalProperties values are converted even
// when it declares no properties (typebox skips them then, by accident of
// how it loops).

import type { TSchema } from 'typebox'
import type { Validator } from 'typebox/compile'
import OriginalType from 'typebox'
import { Compile } from 'typebox/compile'
import Value, { DecodeUnsafe } from 'typebox/value'
import { compiledCache } from './format'

export type Defs = Readonly<Record<string, TSchema>>
type Node = Record<string, unknown>
type Stage = (schema: TSchema, value: unknown, defs: Defs) => unknown

const leafKinds = new Set(['BigInt', 'Boolean', 'Enum', 'Integer', 'Literal', 'Null', 'Number', 'String', 'TemplateLiteral', 'Undefined', 'Void'])

export function isDictionary(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// An object whose fields the stages may fill or convert: not an array, nor a
// Date, Map or other host object a copy of its keys would break.
function isFields(value: unknown): value is Record<string, unknown> {
  if (!isDictionary(value))
    return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const patternCache = new WeakMap<object, [RegExp, TSchema][]>()

// Compiled as typebox compiles them, with the `u` flag.
function patternsOf(node: Node): [RegExp, TSchema][] {
  if (!isDictionary(node.patternProperties))
    return []
  let patterns = patternCache.get(node.patternProperties)
  if (!patterns)
    patternCache.set(node.patternProperties, patterns = Object.entries(node.patternProperties as Record<string, TSchema>).map(([source, schema]) => [new RegExp(source, 'u'), schema]))
  return patterns
}

// The branches of a union: a typebox one, or the oneOf of an adopted schema.
function branchesOf(schema: TSchema): TSchema[] | undefined {
  const node = schema as Node
  const kind = kindOf(schema)
  if (kind === 'Union')
    return (node.anyOf as TSchema[]) ?? []
  return kind === undefined && Array.isArray(node.oneOf) ? node.oneOf as TSchema[] : undefined
}

export function isNode(value: unknown): value is TSchema {
  return typeof value === 'object' && value !== null
}

export function kindOf(schema: TSchema): unknown {
  return (schema as Node)['~kind']
}

// A copy that can take any key — '__proto__' included — as an own property.
// Plain assignment where it does the same thing: on an ordinary object, for
// any key but '__proto__' (defineProperty is several times slower).
function define(target: object, key: string | number, value: unknown): void {
  if (key !== '__proto__' && Object.getPrototypeOf(target) === Object.prototype)
    (target as Record<string | number, unknown>)[key] = value
  else
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function copyOf(source: object): Record<string, unknown> {
  if (Array.isArray(source))
    return source.slice() as unknown as Record<string, unknown>
  const copy = Object.create(Object.getPrototypeOf(source)) as Record<string, unknown>
  for (const key of Object.keys(source))
    define(copy, key, (source as Record<string, unknown>)[key])
  return copy
}

// Lexical $defs (or draft-07 `definitions`) of a node — a Type.Cyclic, or the
// root of an adopted JSON Schema — merged into the names in scope, the same
// context typebox threads through. Each definition is reachable by its bare
// name (Type.Ref) and by the pointers JSON Schema uses (#/$defs/Name,
// #/definitions/Name): typebox resolves a ref in a compiled context by its
// literal string. One object per (scope, node), so compiled validators cache.
const scopes = new WeakMap<Defs, WeakMap<TSchema, Defs>>()

function addDefinitions(out: Record<string, TSchema>, node: Node, keep: boolean): void {
  for (const container of ['$defs', 'definitions'] as const) {
    if (!isDictionary(node[container]))
      continue
    for (const [name, definition] of Object.entries(node[container] as Record<string, TSchema>)) {
      const pointer = name.replace(/~/g, '~0').replace(/\//g, '~1')
      for (const key of [name, `#/$defs/${pointer}`, `#/definitions/${pointer}`]) {
        if (!keep || !(key in out))
          out[key] = definition
      }
    }
  }
}

function hasDefinitions(node: Node): boolean {
  return isDictionary(node.$defs) || isDictionary(node.definitions)
}

export function enter(defs: Defs, schema: TSchema): Defs {
  let byNode = scopes.get(defs)
  if (!byNode)
    scopes.set(defs, byNode = new WeakMap())
  let merged = byNode.get(schema)
  if (!merged) {
    const out = Object.assign(Object.create(null), defs) as Record<string, TSchema>
    addDefinitions(out, schema as Node, false)
    merged = liftNested(out)
    byNode.set(schema, merged)
  }
  return merged
}

// The names in scope inside `schema`: its own definitions added, if it has any.
export function scopeOf(schema: TSchema, defs: Defs): Defs {
  return hasDefinitions(schema as Node) ? enter(defs, schema) : defs
}

// typebox resolves the refs of a subschema compiled with a context against
// that context only, not against the $defs of a Type.Cyclic nested inside one
// of its definitions: Compile({ N0 }, Ref('N0')) rejects valid data when N0
// holds a Cyclic of its own. Lift every nested definition into the context so
// such a branch checks as it does inside the whole schema. Names already in
// scope win — two Type.Cyclic sharing a definition name are unsupported anyway.
const dataKeywords = new Set(['default', 'const', 'enum', 'examples'])

export function liftNested(defs: Defs): Defs {
  const out = defs as Record<string, TSchema>
  const seen = new WeakSet<object>()
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || seen.has(value))
      return
    seen.add(value)
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    addDefinitions(out, value as Node, true)
    const node = value as Node
    for (const [key, child] of Object.entries(node)) {
      if (!dataKeywords.has(key))
        visit(child)
    }
  }
  Object.values(defs).forEach(visit)
  return out
}

const validators = compiledCache<TSchema, WeakMap<Defs, Validator>>()

export function check(schema: TSchema, defs: Defs, value: unknown): boolean {
  let byDefs = validators().get(schema)
  if (!byDefs)
    validators().set(schema, byDefs = new WeakMap())
  let validator = byDefs.get(defs)
  if (!validator)
    byDefs.set(defs, validator = Compile(defs as Record<string, TSchema>, schema))
  return validator.Check(value)
}

function typeFits(type: unknown, value: unknown): boolean {
  switch (type) {
    case 'null': return value === null
    case 'object': return isDictionary(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'boolean': return typeof value === 'boolean'
    case 'number': return typeof value === 'number'
    case 'integer': return Number.isInteger(value)
    default: return true
  }
}

// Whether a union branch can't match `value` even after coercion: a
// different JSON container type, or a property `const` (a tagged union's
// discriminator) the value already contradicts. Primitives are left alone —
// Convert may turn '42' into 42 — and so is an undefined value a branch
// could default into existence. `settled`: coercion is over (error
// reporting), so any JSON type mismatch rules a branch out.
function sameTypeOther(constant: unknown, value: unknown): boolean {
  return constant !== undefined && (typeof constant !== 'object' || constant === null)
    && typeof value === typeof constant && value !== constant
}

export function ruledOut(schema: TSchema, defs: Defs, value: unknown, settled = false, depth = 0): boolean {
  const node = schema as Node
  if (depth > 8 || value === undefined)
    return false
  if (typeof node.$ref === 'string')
    return isNode(defs[node.$ref]) && ruledOut(defs[node.$ref]!, defs, value, settled, depth + 1)
  // Before coercion only an object branch is decided: Convert may wrap a
  // string into an array.
  const decidable = settled ? typeof node.type === 'string' : node.type === 'object'
  if (decidable && !typeFits(node.type, value))
    return true
  // A literal of the value's own type that isn't it: no coercion turns 'x'
  // into 'y'.
  if (sameTypeOther(node.const, value))
    return true
  if (isDictionary(value) && isDictionary(node.properties)) {
    for (const [key, property] of Object.entries(node.properties)) {
      if (Object.hasOwn(value, key) && isDictionary(property) && 'const' in property
        && sameTypeOther(property.const, value[key])) {
        return true
      }
    }
  }
  return false
}

const evaluated = new WeakMap<TSchema, WeakMap<Defs, TSchema>>()

// typebox merges an intersection into one schema before coercing it — its
// refs instantiated from the names in scope first, as typebox does.
function merge(schema: TSchema, defs: Defs): TSchema | undefined {
  let byDefs = evaluated.get(schema)
  if (!byDefs)
    evaluated.set(schema, byDefs = new WeakMap())
  let result = byDefs.get(defs)
  if (!result) {
    try {
      const instantiated = (OriginalType.Instantiate as (context: Defs, type: TSchema) => TSchema)(defs, schema)
      result = (OriginalType.Evaluate as (type: TSchema) => TSchema)(instantiated)
    }
    catch {
      result = schema
    }
    byDefs.set(defs, result)
  }
  return result === schema || kindOf(result) === 'Intersect' ? undefined : result
}

type Memo = Map<TSchema, WeakMap<object, unknown>>

function memoized(memo: Memo, stage: Stage): Stage {
  return (schema, value, outer) => {
    const defs = scopeOf(schema, outer)
    if (typeof value !== 'object' || value === null)
      return stage(schema, value, defs)
    let byValue = memo.get(schema)
    if (!byValue)
      memo.set(schema, byValue = new WeakMap())
    if (byValue.has(value))
      return byValue.get(value)
    const result = stage(schema, value, defs)
    byValue.set(value, result)
    return result
  }
}

// Shared by both stages: Cyclic, Ref, Intersect and the structural walk of
// arrays, tuples and records. `child` recurses into the same stage.
function navigate(schema: TSchema, value: unknown, defs: Defs, child: Stage): { done: true, value: unknown } | { done: false } {
  const node = schema as Node
  const kind = kindOf(schema)
  // A Type.Cyclic or Type.Ref, or a plain { $ref } of an adopted schema; the
  // definitions are already in scope (memoized() enters them).
  if (typeof node.$ref === 'string' && (kind === 'Cyclic' || kind === 'Ref' || kind === undefined)) {
    const target = defs[node.$ref]
    return { done: true, value: target ? child(target, value, defs) : value }
  }
  if (kind === 'Intersect') {
    const flat = merge(schema, defs)
    if (flat)
      return { done: true, value: child(flat, value, defs) }
    let current = value
    for (const member of (node.allOf as TSchema[]) ?? []) current = child(member, current, defs)
    return { done: true, value: current }
  }
  // Type.Dependent: the branch its `if` picks — as the value stands, or as
  // this stage would make it — describes the value.
  if (isNode(node.if) && (kind === 'Dependent' || kind === undefined)) {
    const taken = check(node.if, defs, value) || check(node.if, defs, child(node.if, value, defs))
    const branch = taken ? node.then : node.else
    return { done: true, value: isNode(branch) ? child(branch, value, defs) : value }
  }
  if (kind === 'Tuple') {
    if (!Array.isArray(value))
      return { done: true, value }
    const items = (node.items as TSchema[] | undefined) ?? []
    // The rest of an adopted draft-07 tuple.
    const rest = isNode(node.additionalItems) ? node.additionalItems : undefined
    let out: unknown[] | undefined
    for (let index = 0; index < value.length; index++) {
      const schema = items[index] ?? rest
      if (!schema)
        break
      const next = child(schema, value[index], defs)
      if (next !== value[index])
        (out ??= value.slice())[index] = next
    }
    return { done: true, value: out ?? value }
  }
  return { done: false }
}

function convertWith(memo: Memo): Stage {
  const convert: Stage = memoized(memo, (schema, value, defs) => {
    // `undefined` is "no value", never something to convert: TypeBox's
    // Convert would turn it into '' / 0 / false and let an explicitly
    // undefined required field pass.
    if (value === undefined)
      return value
    const node = schema as Node
    const kind = kindOf(schema)
    const navigated = navigate(schema, value, defs, convert)
    if (navigated.done)
      return navigated.value
    if (kind === 'Array') {
      // A form field or query parameter sent once arrives as a lone string.
      const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : undefined
      if (!items)
        return value
      let out: unknown[] | undefined = Array.isArray(value) ? undefined : items.slice()
      items.forEach((item, index) => {
        const next = convert(node.items as TSchema, item, defs)
        if (next !== item)
          (out ??= items.slice())[index] = next
      })
      return out ?? value
    }
    if (kind === 'Object' || kind === 'Record') {
      if (!isFields(value))
        return value
      const properties = kind === 'Object' && isDictionary(node.properties) ? node.properties as Record<string, TSchema> : {}
      const patterns = patternsOf(node)
      const additional = isNode(node.additionalProperties) ? node.additionalProperties as TSchema : undefined
      let out: Record<string, unknown> | undefined
      for (const key of Object.keys(value)) {
        // The property and every matching pattern all describe the value;
        // additionalProperties only what neither covers.
        const targets: TSchema[] = []
        if (Object.hasOwn(properties, key)) {
          const property = properties[key]
          if (!isNode(property) || ('~optional' in property && value[key] === undefined))
            continue
          targets.push(property)
        }
        for (const [pattern, schema] of patterns) {
          if (pattern.test(key))
            targets.push(schema)
        }
        if (!targets.length && additional)
          targets.push(additional)
        let next = value[key]
        for (const target of targets)
          next = convert(target, next, defs)
        if (next !== value[key])
          define(out ??= copyOf(value), key, next)
      }
      return out ?? value
    }
    const branches = branchesOf(schema)
    if (branches) {
      // A branch that trims has its say even when the raw value already
      // passes: '  ' must not slip through a String({ trim, minLength: 1 })
      // because it is a string as it stands.
      const trimming = trimsWith(schema, defs)
      if (!trimming && branches.some(branch => check(branch, defs, value)))
        return value
      let trimmed: unknown
      for (const branch of branches) {
        if (ruledOut(branch, defs, value))
          continue
        const candidate = convert(branch, value, defs)
        // With trimming, the branch itself must take its candidate: an
        // untrimmed one would pass through the trimming branch otherwise.
        if (check(trimming ? branch : schema, defs, candidate))
          return candidate
        if (trimmed === undefined && candidate !== value && trimsWith(branch, defs))
          trimmed = candidate
      }
      return trimmed ?? value
    }
    if (node.trim === true && typeof value === 'string')
      return value.trim()
    // Type.Date: a Date instance is checked as the string it stands for (an
    // invalid one as a string no date-time format accepts).
    if (node['x-native-type'] === 'date' && value instanceof Date)
      return Number.isNaN(value.getTime()) ? String(value) : value.toISOString()
    // A JSON number where a bigint belongs, when it is an exact integer.
    if (kind === 'BigInt' && typeof value === 'number' && Number.isSafeInteger(value))
      return globalThis.BigInt(value)
    if (typeof kind === 'string' && leafKinds.has(kind) && typeof value === 'string') {
      if (typeof node.type === 'string')
        return toType(node.type, value)
      // Enum and BigInt by typebox — which reads '' and '  ' as 0, unlike
      // toType().
      return value.trim() === '' ? value : Value.Convert(defs as Record<string, TSchema>, schema, value)
    }
    return value
  })
  return convert
}

// Ajv's coerceTypes rules, from strings only: forms, query strings and
// environment variables deliver nothing else, and in JSON a null or a number
// where a string belongs is a client bug, not something to paper over. Only
// a string that means the same thing converts: '' and '  ' are not numbers,
// '1.5' is not an integer, 'Infinity' is not a JSON number.
function toType(type: string, value: string): unknown {
  switch (type) {
    case 'number':
    case 'integer': {
      const number = value.trim() === '' ? Number.NaN : Number(value)
      return Number.isFinite(number) && (type === 'number' || Number.isInteger(number)) ? number : value
    }
    case 'boolean':
      return value === 'true' ? true : value === 'false' ? false : value
    case 'bigint':
      return /^-?\d+$/.test(value) ? globalThis.BigInt(value) : value
    case 'null':
      return value === '' ? null : value
    default:
      return value
  }
}

function fallbackOf(schema: TSchema): unknown {
  const fallback = (schema as Node).default
  return typeof fallback === 'function' ? (fallback as () => unknown)() : structuredClone(fallback)
}

// Whether a node, or anything written under it, passes `test`. $refs are not
// followed. A schema whose objects loop back on themselves counts as "yes"
// for the loop: a wrong yes costs time, a wrong no a skipped stage.
function anyBelow(test: (node: Node) => boolean): (schema: unknown) => boolean {
  const memo = new WeakMap<object, boolean>()
  const below = (schema: unknown): boolean => {
    if (typeof schema !== 'object' || schema === null)
      return false
    let found = memo.get(schema)
    if (found === undefined) {
      memo.set(schema, true)
      const node = schema as Node
      found = test(node) || Object.entries(node).some(([key, child]) => !dataKeywords.has(key) && below(child))
      memo.set(schema, found)
    }
    return found
  }
  return below
}

// Whether a schema trims a string anywhere in it (`trim: true` on a node,
// its own $defs included).
export const trimsBelow = anyBelow(node => node.trim === true)

const refersBelow = anyBelow(node => typeof node.$ref === 'string')
const definitionsTrim = new WeakMap<Defs, boolean>()

// trimsBelow() for a schema inside a Type.Cyclic: a $ref under it may lead
// to a definition that trims.
function trimsWith(schema: unknown, defs: Defs): boolean {
  if (trimsBelow(schema))
    return true
  if (!refersBelow(schema))
    return false
  let found = definitionsTrim.get(defs)
  if (found === undefined)
    definitionsTrim.set(defs, found = Object.values(defs).some(trimsBelow))
  return found
}

// A schema's properties, listed once rather than on every object it fills.
const propertyEntries = new WeakMap<object, [string, TSchema][]>()

function entriesOf(properties: Record<string, TSchema>): [string, TSchema][] {
  let entries = propertyEntries.get(properties)
  if (!entries)
    propertyEntries.set(properties, entries = Object.entries(properties))
  return entries
}

// Whether Default can change anything under a schema: a `default` on it or
// below it, or a $ref that may lead to one. Everything else comes back as it
// went in, so it is not walked.
const defaultsBelow = anyBelow(node => 'default' in node || typeof node.$ref === 'string')

function defaultWith(memo: Memo): Stage {
  // fill() skips what walk() need not see; walk() recurses through fill().
  let walk: Stage
  const fill: Stage = (schema, input, defs) => defaultsBelow(schema) ? walk(schema, input, defs) : input
  walk = memoized(memo, (schema, input, defs) => {
    const node = schema as Node
    const kind = kindOf(schema)
    const value = input === undefined && 'default' in node ? fallbackOf(schema) : input
    // Unlike Convert, Default fills tuple positions the value doesn't reach.
    if (kind === 'Tuple') {
      if (!Array.isArray(value))
        return value
      const items = (node.items as TSchema[] | undefined) ?? []
      let out: unknown[] | undefined
      for (let index = 0; index < items.length; index++) {
        const next = fill(items[index]!, value[index], defs)
        if (next !== value[index])
          (out ??= value.slice())[index] = next
      }
      return out ?? value
    }
    const navigated = navigate(schema, value, defs, fill)
    if (navigated.done)
      return navigated.value
    if (kind === 'Array') {
      if (!Array.isArray(value))
        return value
      let out: unknown[] | undefined
      value.forEach((item, index) => {
        const next = fill(node.items as TSchema, item, defs)
        if (next !== item)
          (out ??= value.slice())[index] = next
      })
      return out ?? value
    }
    if (kind === 'Object') {
      if (!isFields(value))
        return value
      const source = value as Record<string, unknown>
      const properties = isDictionary(node.properties) ? node.properties as Record<string, TSchema> : {}
      let out: Record<string, unknown> | undefined
      for (const [key, property] of entriesOf(properties)) {
        if (!isNode(property))
          continue
        // Own keys only: an absent `toString` is absent, not Object.prototype's.
        const own = Object.hasOwn(source, key)
        const current = own ? source[key] : undefined
        const next = fill(property, current, defs)
        // Undefined with nothing to assign — optional, or no default — stays absent.
        if (next === undefined && ('~optional' in property || !('default' in property)))
          continue
        if (next !== current || !own)
          define(out ??= copyOf(source), key, next)
      }
      const additional = node.additionalProperties
      if (isNode(additional)) {
        for (const key of Object.keys(source)) {
          if (Object.hasOwn(properties, key))
            continue
          const next = fill(additional, source[key], defs)
          if (next !== source[key])
            define(out ??= copyOf(source), key, next)
        }
      }
      return out ?? value
    }
    if (kind === 'Record') {
      if (!isFields(value))
        return value
      const source = value as Record<string, unknown>
      const patterns = patternsOf(node)
      const additional = node.additionalProperties
      let out: Record<string, unknown> | undefined
      for (const name of Object.keys(source)) {
        const matched = patterns.filter(([pattern]) => pattern.test(name)).map(([, schema]) => schema)
        // typebox only descends into record values whose schema itself
        // carries a default.
        const targets = matched.length ? matched.filter(schema => 'default' in schema) : isNode(additional) ? [additional] : []
        let next = source[name]
        for (const target of targets)
          next = fill(target, next, defs)
        if (next !== source[name])
          define(out ??= copyOf(source), name, next)
      }
      return out ?? value
    }
    const branches = branchesOf(schema)
    if (branches) {
      // The branch the value matches with its defaults — or, failing that,
      // once its strings are converted too: Convert comes after Default, and
      // a form posting { kind: 'a', count: '42' } still means branch 'a'.
      const filled: [TSchema, unknown][] = []
      for (const branch of branches) {
        if (ruledOut(branch, defs, value))
          continue
        const candidate = fill(branch, value, defs)
        if (check(branch, defs, candidate))
          return candidate
        filled.push([branch, candidate])
      }
      const converting = convertWith(new Map())
      return filled.find(([branch, candidate]) => check(branch, defs, converting(branch, candidate, defs)))?.[1] ?? value
    }
    return value
  })
  return fill
}

// Decode: every Type.Codec value replaced by what its decode callback
// returns, after the rules of typebox's DecodeUnsafe, which writes into the
// value it is given. The validated value may share objects with the caller's
// data, so this one copies what it changes instead, and nothing else: values
// under Type.Unknown, class instances included, come back as they are.
function decodeWith(memo: Memo): Stage {
  const decode: Stage = memoized(memo, (schema, value, defs) => {
    const node = schema as Node
    const kind = kindOf(schema)
    // DecodeUnsafe decodes an intersection on clones of the value, member by
    // member, and merges them: nothing of the value is written to.
    if (kind === 'Intersect')
      return DecodeUnsafe(defs, schema, value)
    let out = value
    if (typeof node.$ref === 'string' && (kind === 'Cyclic' || kind === 'Ref')) {
      const target = defs[node.$ref]
      if (target)
        out = decode(target, value, defs)
    }
    else if (kind === 'Union') {
      const branch = ((node.anyOf as TSchema[]) ?? []).find(branch => check(branch, defs, value))
      if (branch)
        out = decode(branch, value, defs)
    }
    else if ((kind === 'Array' || kind === 'Tuple') && Array.isArray(value)) {
      const items = kind === 'Tuple' ? (node.items as TSchema[] | undefined) ?? [] : undefined
      const length = items ? Math.min(items.length, value.length) : value.length
      let copy: unknown[] | undefined
      for (let index = 0; index < length; index++) {
        const next = decode(items ? items[index]! : node.items as TSchema, value[index], defs)
        if (next !== value[index])
          (copy ??= value.slice())[index] = next
      }
      out = copy ?? value
    }
    else if ((kind === 'Object' || kind === 'Record') && isDictionary(value)) {
      const fields = value as Record<string, unknown>
      const properties = kind === 'Object' && isDictionary(node.properties) ? node.properties as Record<string, TSchema> : {}
      const patterns = kind === 'Record' ? patternsOf(node) : []
      let copy: Record<string, unknown> | undefined
      for (const key of Object.keys(fields)) {
        const target = Object.hasOwn(properties, key) ? properties[key] : patterns.find(([pattern]) => pattern.test(key))?.[1]
        // An optional property set to undefined is no value to decode.
        if (!target || (fields[key] === undefined && '~optional' in target))
          continue
        const next = decode(target, fields[key], defs)
        if (next !== fields[key])
          define(copy ??= copyOf(fields), key, next)
      }
      out = copy ?? value
    }
    const codec = node['~codec'] as { decode: (value: unknown) => unknown } | undefined
    return codec ? codec.decode(out) : out
  })
  return decode
}

export function decode(schema: TSchema, value: unknown): unknown {
  return decodeWith(new Map())(schema, value, Object.create(null))
}

export function convert(schema: TSchema, value: unknown): unknown {
  return convertWith(new Map())(schema, value, Object.create(null))
}

export function applyDefaults(schema: TSchema, value: unknown): unknown {
  return defaultWith(new Map())(schema, value, Object.create(null))
}
