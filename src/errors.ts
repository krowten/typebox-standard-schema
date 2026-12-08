// Error collection for schemas where typebox's own would explode. typebox
// reports a failed union by collecting every error of every branch — and for
// an object it collects every property's errors, not just the first — so a
// recursive union handed a deep invalid value walks every combination of
// branches down to the bottom: a couple of hundred bytes, seconds of work.
//
// This walk only descends where the value actually fails. A node that passes
// its compiled Check contributes nothing; a failing object, array, tuple or
// record gets typebox's errors for its own level alone (its children replaced
// by "anything" — so required, additionalProperties, length and the like are
// judged there), then the walk moves into the children that fail. A failing
// union reports the branch the value can only have meant, when the cheap
// filter leaves exactly one (a tagged union), and a single anyOf error
// otherwise. Each value is checked once per schema node on its way down.
//
// Used where the risk is: schemas that recurse (a Type.Cyclic) and branch
// (a union) — elsewhere typebox's own collection stands, error for error.

import type { TSchema } from 'typebox'
import type { Defs } from './coerce'
import OriginalType from 'typebox'
import Value from 'typebox/value'
import { check, isDictionary, isNode, kindOf, ruledOut, scopeOf } from './coerce'
import { cloneWith } from './projection'

export type SchemaError = {
  keyword: string
  instancePath: string
  params: Record<string, unknown>
  message: string
  // The node whose rule failed: where a custom errorMessage is looked up,
  // with the definitions its $refs resolve against.
  schema?: TSchema
  defs?: Defs
}

type Node = Record<string, unknown>

const shallows = new WeakMap<TSchema, TSchema>()

// The node with every child schema replaced by Unknown: its own keywords,
// nothing below.
function shallowOf(schema: TSchema): TSchema {
  let shallow = shallows.get(schema)
  if (shallow)
    return shallow
  const node = schema as Node
  const overrides: Record<string, unknown> = {}
  for (const key of ['properties', 'patternProperties'] as const) {
    if (isDictionary(node[key]))
      overrides[key] = Object.assign(Object.create(null), Object.fromEntries(Object.keys(node[key] as object).map(name => [name, OriginalType.Unknown()])))
  }
  for (const key of ['items', 'additionalItems', 'additionalProperties'] as const) {
    const child = node[key]
    if (Array.isArray(child))
      overrides[key] = child.map(() => OriginalType.Unknown())
    else if (isNode(child))
      overrides[key] = OriginalType.Unknown()
  }
  shallows.set(schema, shallow = cloneWith(schema, overrides))
  return shallow
}

// `checked` is what typebox judges (a shallow copy, for a container), `node`
// the schema it stands for, against which each error's schemaPath resolves.
function own(checked: TSchema, defs: Defs, value: unknown, path: string, out: SchemaError[], node: TSchema = checked): void {
  for (const error of Value.Errors(defs as Record<string, TSchema>, checked, value) as unknown as (SchemaError & { schemaPath?: string })[]) {
    const { schemaPath, ...rest } = error
    out.push({ ...rest, instancePath: path + error.instancePath, schema: at(node, schemaPath), defs })
  }
}

// The node a JSON pointer ('#/properties/a/anyOf/1') names inside a schema.
function at(schema: TSchema, pointer: string | undefined): TSchema {
  let node: unknown = schema
  for (const raw of (pointer ?? '#').replace(/^#\/?/, '').split('/').filter(Boolean)) {
    const next = isNode(node) ? (node as Node)[raw.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined
    if (!isNode(next) && !Array.isArray(next))
      return isNode(node) ? node as TSchema : schema
    node = next
  }
  return isNode(node) ? node as TSchema : schema
}

// A failed node always reports something. The walk below can find nothing
// wrong where the fault is the node's own rather than a child's — a
// Type.Refine over a union, whose branches all pass — and a failed validation
// must never come with an empty issue list.
function collect(schema: TSchema, value: unknown, outer: Defs, path: string, out: SchemaError[]): void {
  if (!isNode(schema))
    return
  const defs = scopeOf(schema, outer)
  if (check(schema, defs, value))
    return
  const before = out.length
  descend(schema, value, defs, path, out)
  if (out.length === before)
    refinements(schema, value, path, out)
  if (out.length === before)
    out.push({ keyword: 'schema', instancePath: path, params: {}, message: 'must match the schema', schema })
}

// What typebox reports for a failed Type.Refine: each failing refinement's
// own message.
function refinements(schema: TSchema, value: unknown, path: string, out: SchemaError[]): void {
  const refine = (schema as Node)['~refine']
  if (!Array.isArray(refine))
    return
  refine.forEach((refinement: { check: (value: unknown) => boolean, error: (value: unknown) => string }, index) => {
    if (!refinement.check(value)) {
      const message = refinement.error(value)
      out.push({ keyword: '~refine', instancePath: path, params: { index, message }, message, schema })
    }
  })
}

const patternCache = new WeakMap<object, [RegExp, TSchema][]>()

// Compiled as typebox compiles them, with the `u` flag.
function patternsOf(node: Node): [RegExp, TSchema][] {
  if (!isDictionary(node.patternProperties))
    return []
  let patterns = patternCache.get(node.patternProperties)
  if (!patterns)
    patternCache.set(node.patternProperties, patterns = Object.entries(node.patternProperties as Record<string, TSchema>).map(([source, child]) => [new RegExp(source, 'u'), child]))
  return patterns
}

function descend(schema: TSchema, value: unknown, defs: Defs, path: string, out: SchemaError[]): void {
  const node = schema as Node
  const kind = kindOf(schema)
  // A Type.Cyclic or Type.Ref, or a plain { $ref } of an adopted schema.
  if (typeof node.$ref === 'string' && (kind === 'Cyclic' || kind === 'Ref' || kind === undefined)) {
    const target = defs[node.$ref]
    return target ? collect(target, value, defs, path, out) : own(schema, defs, value, path, out)
  }
  // The oneOf of an adopted schema: typebox gives it no kind of its own.
  if (kind === undefined && Array.isArray(node.oneOf)) {
    const candidates = (node.oneOf as TSchema[]).filter(branch => !ruledOut(branch, defs, value, true))
    if (candidates.length === 1)
      return collect(candidates[0]!, value, defs, path, out)
    out.push({ keyword: 'oneOf', instancePath: path, params: {}, message: 'must match exactly one schema in oneOf', schema })
    return
  }
  switch (kind) {
    case 'Union': {
      const candidates = ((node.anyOf as TSchema[]) ?? []).filter(branch => !ruledOut(branch, defs, value, true))
      if (candidates.length === 1)
        return collect(candidates[0]!, value, defs, path, out)
      out.push({ keyword: 'anyOf', instancePath: path, params: {}, message: 'must match a schema in anyOf', schema })
      return
    }
    case 'Intersect': {
      const before = out.length
      const members = (node.allOf as TSchema[]) ?? []
      for (const member of members) collect(member, value, defs, path, out)
      // Only then unevaluatedProperties, at this level alone: the members
      // shallow still name every key they evaluate.
      if (out.length === before && 'unevaluatedProperties' in node)
        own(cloneWith(schema, { allOf: members.map(shallowOf) }), defs, value, path, out, schema)
      return
    }
    case 'Object':
    case 'Record': {
      own(shallowOf(schema), defs, value, path, out, schema)
      if (!isDictionary(value))
        return
      const properties = isDictionary(node.properties) ? node.properties as Record<string, TSchema> : {}
      const patterns = patternsOf(node)
      const additional = isNode(node.additionalProperties) ? node.additionalProperties as TSchema : undefined
      for (const key of Object.keys(value)) {
        // A property and every pattern that matches the key all apply.
        const matched = patterns.filter(([pattern]) => pattern.test(key)).map(([, child]) => child)
        const children = Object.hasOwn(properties, key) ? [properties[key]!, ...matched] : matched.length ? matched : additional ? [additional] : []
        for (const child of children)
          collect(child, value[key], defs, `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, out)
      }
      return
    }
    case 'Array':
    case 'Tuple': {
      own(shallowOf(schema), defs, value, path, out, schema)
      if (!Array.isArray(value))
        return
      const positional = Array.isArray(node.items) ? node.items as TSchema[] : []
      const rest = Array.isArray(node.items) ? node.additionalItems : node.items
      value.forEach((item, index) => {
        const child = positional[index] ?? (isNode(rest) ? rest as TSchema : undefined)
        if (child)
          collect(child, item, defs, `${path}/${index}`, out)
      })
      return
    }
    default:
      own(schema, defs, value, path, out)
  }
}

export function collectErrors(schema: TSchema, value: unknown): SchemaError[] {
  const out: SchemaError[] = []
  collect(schema, value, Object.create(null), '', out)
  return out
}
