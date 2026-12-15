import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { InferInput, InferOutput } from './index'
import { describe, expect, test } from 'bun:test'
import { expectTypeOf } from 'expect-type'
import { parse, Type, validate } from './index'

type In<S extends StandardSchemaV1> = StandardSchemaV1.InferInput<S>
type Out<S extends StandardSchemaV1> = StandardSchemaV1.InferOutput<S>

// SvelteKit refuses a form schema whose input has a boolean field that is
// not optional: an unchecked checkbox sends nothing.
type HasRequiredBoolean<T> = { [K in keyof T]-?: undefined extends T[K] ? never : T[K] extends boolean ? K : never }[keyof T]

describe('input and output types differ where validation fills or decodes', () => {
  test('a property with a default is optional in the input and present in the output', () => {
    const Form = Type.Object({ on: Type.Boolean({ default: false }), name: Type.String(), page: Type.Optional(Type.Integer({ default: 1 })) })
    expectTypeOf<In<typeof Form>>().toEqualTypeOf<{ on?: boolean, name: string, page?: number }>()
    expectTypeOf<Out<typeof Form>>().toEqualTypeOf<{ on: boolean, name: string, page: number }>()
    expectTypeOf<HasRequiredBoolean<In<typeof Form>>>().toEqualTypeOf<never>()
    expectTypeOf<InferInput<typeof Form>>().toEqualTypeOf<In<typeof Form>>()
    expectTypeOf<InferOutput<typeof Form>>().toEqualTypeOf<Out<typeof Form>>()
    const data = parse(Form, { name: 'x' })
    expectTypeOf(data).toEqualTypeOf<{ on: boolean, name: string, page: number }>()
    expect(data).toEqual({ on: false, name: 'x', page: 1 })
  })

  test('no default, no difference', () => {
    const Plain = Type.Object({ a: Type.String({ minLength: 1 }), b: Type.Optional(Type.Number()) })
    expectTypeOf<In<typeof Plain>>().toEqualTypeOf<{ a: string, b?: number }>()
    expectTypeOf<Out<typeof Plain>>().toEqualTypeOf<{ a: string, b?: number }>()
    expect(validate(Plain, { a: 'x' })).toEqual({ success: true, data: { a: 'x' } })
  })

  test('nested objects, arrays, unions and intersections', () => {
    const S = Type.Object({
      items: Type.Array(Type.Object({ qty: Type.Integer({ default: 1 }) })),
      either: Type.Union([Type.Object({ kind: Type.Literal('a'), x: Type.String({ default: '' }) }), Type.Null()]),
      both: Type.Intersect([Type.Object({ p: Type.Number({ default: 0 }) }), Type.Object({ q: Type.String() })]),
    })
    expectTypeOf<In<typeof S>['items'][number]>().toEqualTypeOf<{ qty?: number }>()
    expectTypeOf<Out<typeof S>['items'][number]>().toEqualTypeOf<{ qty: number }>()
    expectTypeOf<In<typeof S>['either']>().toEqualTypeOf<{ kind: 'a', x?: string } | null>()
    expectTypeOf<In<typeof S>['both']>().toEqualTypeOf<{ p?: number } & { q: string }>()
    expect(parse(S, { items: [{}], either: null, both: { q: 'q' } })).toEqual({ items: [{ qty: 1 }], either: null, both: { p: 0, q: 'q' } })
  })

  test('a default on a composite schema makes its property optional too', () => {
    const S = Type.Object({
      literal: Type.Literal('a', { default: 'a' }),
      union: Type.Union([Type.Literal('a'), Type.Literal('b')], { default: 'a' }),
      both: Type.Intersect([Type.Object({ x: Type.Number() }), Type.Object({ y: Type.Number() })], { default: { x: 1, y: 2 } }),
      nested: Type.Object({ z: Type.String() }, { default: { z: 'z' } }),
      list: Type.Array(Type.String(), { default: [] }),
      pair: Type.Tuple([Type.String(), Type.Number()], { default: ['a', 1] }),
      map: Type.Record(Type.String(), Type.Number(), { default: { k: 1 } }),
      maybe: Type.Optional(Type.Union([Type.Literal('a'), Type.Literal('b')], { default: 'b' })),
    })
    expectTypeOf<In<typeof S>>().toEqualTypeOf<{
      literal?: 'a'
      union?: 'a' | 'b'
      both?: { x: number } & { y: number }
      nested?: { z: string }
      list?: string[]
      pair?: [string, number]
      map?: { [key: string]: number }
      maybe?: 'a' | 'b'
    }>()
    expectTypeOf<Out<typeof S>>().toEqualTypeOf<{
      literal: 'a'
      union: 'a' | 'b'
      both: { x: number } & { y: number }
      nested: { z: string }
      list: string[]
      pair: [string, number]
      map: { [key: string]: number }
      maybe: 'a' | 'b'
    }>()
    expect(parse(S, {})).toEqual({ literal: 'a', union: 'a', both: { x: 1, y: 2 }, nested: { z: 'z' }, list: [], pair: ['a', 1], map: { k: 1 }, maybe: 'b' })
  })

  test('projections keep the difference', () => {
    const User = Type.Object({ id: Type.Readonly(Type.String()), role: Type.String({ default: 'user' }) })
    expectTypeOf<In<typeof User>>().toEqualTypeOf<{ role?: string }>()
    expectTypeOf<Out<typeof User>>().toEqualTypeOf<{ role: string }>()
    expectTypeOf<Out<ReturnType<typeof Type.Read<typeof User>>>>().toEqualTypeOf<{ id: string, role: string }>()
    expect(parse(User, { id: 'x' })).toEqual({ role: 'user' })
  })

  test('Type.Partial drops defaults in the type as it does at runtime', () => {
    const Patch = Type.Partial(Type.Object({ status: Type.String({ default: 'draft' }) }))
    expectTypeOf<Out<typeof Patch>>().toEqualTypeOf<{ status?: string }>()
    expect(validate(Patch, {})).toEqual({ success: true, data: {} })
  })

  test('codecs: encoded in, decoded out; a date accepts a string or a Date', () => {
    const Event = Type.Object({
      at: Type.Date(),
      tags: Type.Codec(Type.String()).Decode(value => value.split(',')).Encode((value: string[]) => value.join(',')),
    })
    expectTypeOf<In<typeof Event>>().toEqualTypeOf<{ at: string | Date, tags: string }>()
    expectTypeOf<Out<typeof Event>>().toEqualTypeOf<{ at: Date, tags: string[] }>()
    expectTypeOf(parse(Event, { at: '2026-01-01T00:00:00Z', tags: 'a' })).toEqualTypeOf<{ at: Date, tags: string[] }>()
  })
})
