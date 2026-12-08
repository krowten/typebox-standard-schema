import { describe, expect, test } from 'bun:test'
import { parse, Type, validate } from './index'

const at = '2026-12-08T10:00:00.000Z'

describe('Type.Date', () => {
  const Event = Type.Object({ at: Type.Date() })

  test('an RFC 3339 string becomes a Date', () => {
    const { at: value } = parse(Event, { at: '2026-12-08T13:00:00+03:00' })
    expect(value).toBeInstanceOf(Date)
    expect((value as unknown as Date).toISOString()).toBe(at)
  })

  test('a Date instance is accepted as it is, a copy comes back', () => {
    const input = new Date(at)
    const { at: value } = parse(Event, { at: input }) as unknown as { at: Date }
    expect(value).toBeInstanceOf(Date)
    expect(value).not.toBe(input)
    expect(value.getTime()).toBe(input.getTime())
  })

  test('an invalid Date, a date without time and a non-string fail as a date-time format', () => {
    for (const value of [new Date('nope'), '2026-12-08', 'yesterday']) {
      const result = validate(Event, { at: value })
      expect(result.success ? undefined : result.errors).toEqual([{ keyword: 'format', message: 'must match format "date-time"', params: { format: 'date-time' }, path: ['at'] }])
    }
    expect(validate(Event, { at: 5 }).success).toBe(false)
  })

  test('nested in arrays, optional fields and unions with null', () => {
    const Log = Type.Object({ times: Type.Array(Type.Date()), until: Type.Optional(Type.Union([Type.Date(), Type.Null()])) })
    const value = parse(Log, { times: [at, new Date(at)], until: at }) as unknown as { times: Date[], until: Date }
    expect(value.times.map(time => time.getTime())).toEqual([Date.parse(at), Date.parse(at)])
    expect(value.until).toBeInstanceOf(Date)
    expect(parse(Log, { times: [], until: null })).toEqual({ times: [], until: null })
    expect(parse(Log, { times: [] })).toEqual({ times: [] })
  })

  test('through projections and in a Type.Cyclic', () => {
    const Post = Type.Object({ created: Type.Readonly(Type.Date()), title: Type.String() })
    expect(parse(Type.Read(Post), { created: at, title: 't' }).created).toBeInstanceOf(Date)
    expect(parse(Post, { created: at, title: 't' })).toEqual({ title: 't' })
    const Thread = Type.Cyclic({ Thread: Type.Object({ at: Type.Date(), reply: Type.Optional(Type.Ref('Thread')) }) }, 'Thread')
    const value = parse(Thread, { at, reply: { at } }) as unknown as { reply: { at: Date } }
    expect(value.reply.at).toBeInstanceOf(Date)
  })

  test('a default is used as given', () => {
    const value = parse(Type.Object({ at: Type.Date({ default: () => new Date(at) }) }), {}) as unknown as { at: Date }
    expect(value.at.toISOString()).toBe(at)
  })
})

describe('Type.BigInt', () => {
  const Row = Type.Object({ id: Type.BigInt() })

  test('a bigint, a decimal string and an exact integer number are accepted', () => {
    expect(parse(Row, { id: 5n })).toEqual({ id: 5n })
    expect(parse(Row, { id: '-12345678901234567890' })).toEqual({ id: -12345678901234567890n })
    expect(parse(Row, { id: 42 })).toEqual({ id: 42n })
  })

  test('anything else fails', () => {
    for (const id of ['1.5', '', 'abc', 1.5, 2 ** 60])
      expect(validate(Row, { id }).success).toBe(false)
  })
})

describe('Type.Codec is decoded by validation', () => {
  const Tags = Type.Codec(Type.String()).Decode(value => value.split(',')).Encode((value: string[]) => value.join(','))

  test('the result holds the decoded value', () => {
    expect(parse(Type.Object({ tags: Tags }), { tags: 'a,b' })).toEqual({ tags: ['a', 'b'] } as never)
  })

  test('the branch of a union the value took is decoded', () => {
    const Field = Type.Object({ tags: Type.Union([Tags, Type.Null()]) })
    expect(parse(Field, { tags: 'a' })).toEqual({ tags: ['a'] } as never)
    expect(parse(Field, { tags: null })).toEqual({ tags: null })
  })

  test('a decode callback that throws throws out of validate', () => {
    const Broken = Type.Codec(Type.String()).Decode(() => {
      throw new Error('cannot decode')
    }).Encode(() => '')
    expect(() => validate(Broken, 'x')).toThrow('cannot decode')
  })

  test('the caller\'s object is left alone', () => {
    const input = { tags: 'a,b' }
    parse(Type.Object({ tags: Tags }), input)
    expect(input).toEqual({ tags: 'a,b' })
  })

  test('only what decodes is copied: values under Unknown come back as they are', () => {
    class Money {
      #cents: number
      constructor(cents: number) {
        this.#cents = cents
      }

      get cents(): number {
        return this.#cents
      }
    }
    const meta = new Money(5)
    const untouched = { a: 1 }
    const result = parse(Type.Object({ tags: Tags, meta: Type.Unknown(), other: Type.Object({ a: Type.Number() }) }), { tags: 'a', meta, other: untouched })
    expect(result.meta).toBe(meta)
    expect(result.other).toBe(untouched)
  })

  test('a class instance in an object position is decoded on a copy that keeps its prototype', () => {
    class Row {
      tags = 'a,b'
    }
    const input = new Row()
    const result = parse(Type.Object({ tags: Tags }), input) as unknown
    expect(result).toBeInstanceOf(Row)
    expect((result as { tags: unknown }).tags).toEqual(['a', 'b'])
    expect(input.tags).toBe('a,b')
  })

  test('inside records, tuples, intersections and a Type.Cyclic', () => {
    expect(parse(Type.Record(Type.String(), Tags), { x: 'a,b' })).toEqual({ x: ['a', 'b'] } as never)
    expect(parse(Type.Tuple([Type.Number(), Tags]), [1, 'a'])).toEqual([1, ['a']] as never)
    const input = { a: 1, tags: 'a,b' }
    expect(parse(Type.Intersect([Type.Object({ a: Type.Number() }), Type.Object({ tags: Tags })]), input)).toEqual({ a: 1, tags: ['a', 'b'] } as never)
    expect(input).toEqual({ a: 1, tags: 'a,b' })
    const Tree = Type.Cyclic({ Tree: Type.Object({ tags: Tags, kids: Type.Array(Type.Ref('Tree')) }) }, 'Tree')
    expect(parse(Tree, { tags: 'a', kids: [{ tags: 'b,c', kids: [] }] })).toEqual({ tags: ['a'], kids: [{ tags: ['b', 'c'], kids: [] }] } as never)
  })
})
