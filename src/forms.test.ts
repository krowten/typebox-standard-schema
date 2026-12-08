import type { ValidationIssue } from './index'
import { afterEach, describe, expect, test } from 'bun:test'
import { setErrorMessage, Type, validate } from './index'

function issuesOf(schema: Parameters<typeof validate>[0], data: unknown): ValidationIssue[] {
  const result = validate(schema, data)
  return result.success ? [] : result.errors
}

describe('a failed union reports one issue', () => {
  const Link = Type.Object({ link: Type.Optional(Type.Union([Type.String({ format: 'url' }), Type.Literal('')])) })

  test('a value no branch can take gets a single anyOf issue', () => {
    expect(issuesOf(Link, { link: 5 })).toEqual([{ keyword: 'anyOf', message: 'must match a schema in anyOf', params: {}, path: ['link'] }])
  })

  test('a value only one branch can take gets that branch\'s issues', () => {
    expect(issuesOf(Link, { link: 'nope' })).toEqual([{ keyword: 'format', message: 'must match format "url"', params: { format: 'url' }, path: ['link'] }])
  })

  test('a tagged union reports the variant the tag names', () => {
    const Shape = Type.Union([
      Type.Object({ kind: Type.Literal('circle'), radius: Type.Number() }),
      Type.Object({ kind: Type.Literal('square'), side: Type.Number() }),
    ])
    expect(issuesOf(Shape, { kind: 'square', side: 'wide' }).map(issue => [issue.keyword, issue.path])).toEqual([['type', ['side']]])
  })
})

describe('custom error messages', () => {
  afterEach(() => setErrorMessage(undefined))

  test('a string errorMessage replaces every message of its node', () => {
    const Form = Type.Object({ name: Type.String({ minLength: 2, errorMessage: 'Enter your name' }) })
    expect(issuesOf(Form, { name: 'a' })[0]).toMatchObject({ keyword: 'minLength', message: 'Enter your name', params: { limit: 2 } })
    expect(issuesOf(Form, { name: 5 })[0]).toMatchObject({ keyword: 'type', message: 'Enter your name' })
  })

  test('a missing field gets the field\'s own message', () => {
    const Form = Type.Object({ name: Type.String({ errorMessage: 'Enter your name' }) })
    expect(issuesOf(Form, {})).toEqual([{ keyword: 'required', message: 'Enter your name', params: { missingProperty: 'name' }, path: ['name'] }])
  })

  test('a missing field defined through a Type.Ref gets its definition\'s message', () => {
    const Row = Type.Cyclic({ Name: Type.String({ errorMessage: 'Enter a name' }), Row: Type.Object({ name: Type.Ref('Name') }) }, 'Row')
    expect(issuesOf(Row, {})).toEqual([{ keyword: 'required', message: 'Enter a name', params: { missingProperty: 'name' }, path: ['name'] }])
  })

  test('a function errorMessage runs on every validation and sees the issue', () => {
    let language = 'en'
    const Form = Type.Object({
      name: Type.String({ minLength: 2, errorMessage: issue => language === 'de' ? `Mindestens ${issue.params.limit} Zeichen` : undefined }),
    })
    expect(issuesOf(Form, { name: 'a' })[0]!.message).toBe('must not have fewer than 2 characters')
    language = 'de'
    expect(issuesOf(Form, { name: 'a' })[0]!.message).toBe('Mindestens 2 Zeichen')
  })

  test('a union\'s errorMessage covers its single issue', () => {
    const Form = Type.Object({ link: Type.Union([Type.String({ format: 'url' }), Type.Literal('')], { errorMessage: 'Enter a link' }) })
    expect(issuesOf(Form, { link: 5 })[0]!.message).toBe('Enter a link')
  })

  test('setErrorMessage applies to every issue a node does not word itself', () => {
    setErrorMessage(issue => issue.keyword === 'required' ? 'Required' : undefined)
    const Form = Type.Object({ a: Type.String(), b: Type.String({ errorMessage: 'B!' }), c: Type.Number() })
    expect(issuesOf(Form, { c: 'x' }).map(issue => issue.message)).toEqual(['Required', 'B!', 'must be number'])
    setErrorMessage(undefined)
    expect(issuesOf(Form, {})[0]!.message).toBe('must have required property a')
  })

  test('the issues this package raises itself go through it too', () => {
    setErrorMessage(issue => `[${issue.keyword}]`)
    const Node = Type.Cyclic({ Node: Type.Object({ next: Type.Optional(Type.Ref('Node')) }) }, 'Node')
    const data: Record<string, unknown> = {}
    data.next = data
    expect(issuesOf(Node, data)).toEqual([{ keyword: 'circular', message: '[circular]', params: {}, path: [] }])
  })

  test('JSON Schema output leaves the messages out', () => {
    const Form = Type.Object({ a: Type.String({ errorMessage: 'A' }), b: Type.String({ errorMessage: () => 'B' }), errorMessage: Type.String() })
    expect(Form['~standard'].jsonSchema.input({ target: 'draft-2020-12' }).properties).toEqual({
      a: { type: 'string' },
      b: { type: 'string' },
      errorMessage: { type: 'string' },
    })
  })
})

describe('trim', () => {
  const Form = Type.Object({
    name: Type.String({ trim: true, minLength: 1 }),
    email: Type.Optional(Type.String({ trim: true, format: 'email' })),
  })

  test('strings are trimmed before they are checked', () => {
    expect(issuesOf(Form, { name: '   ' })[0]).toMatchObject({ keyword: 'minLength', path: ['name'] })
    expect(validate(Form, { name: ' Ada ', email: ' ada@example.com ' })).toEqual({ success: true, data: { name: 'Ada', email: 'ada@example.com' } })
  })

  test('a union branch that trims is not passed by the untrimmed string', () => {
    const Field = Type.Object({ note: Type.Union([Type.String({ trim: true, minLength: 1 }), Type.Null()]) })
    expect(issuesOf(Field, { note: '  ' })[0]).toMatchObject({ keyword: 'minLength', path: ['note'] })
    expect(validate(Field, { note: ' x ' })).toEqual({ success: true, data: { note: 'x' } })
    expect(validate(Field, { note: null })).toEqual({ success: true, data: { note: null } })
  })

  test('a union branch that trims through a $ref is not passed by the untrimmed string', () => {
    const Row = Type.Cyclic({
      Name: Type.String({ trim: true, minLength: 1 }),
      Row: Type.Object({ name: Type.Union([Type.Ref('Name'), Type.Null()]) }),
    }, 'Row')
    expect(issuesOf(Row, { name: '  ' })[0]).toMatchObject({ keyword: 'minLength', path: ['name'] })
    expect(validate(Row, { name: ' x ' })).toEqual({ success: true, data: { name: 'x' } })
  })

  test('inside arrays and through projections', () => {
    const Tags = Type.Object({ id: Type.Readonly(Type.String()), tags: Type.Array(Type.String({ trim: true })) })
    expect(validate(Tags, { id: 'x', tags: [' a', 'b '] })).toEqual({ success: true, data: { tags: ['a', 'b'] } })
    expect(validate(Type.Read(Tags), { id: ' x ', tags: [' a'] })).toEqual({ success: true, data: { id: ' x ', tags: ['a'] } })
  })

  test('the caller\'s object is left alone', () => {
    const input = { name: ' Ada ' }
    validate(Form, input)
    expect(input).toEqual({ name: ' Ada ' })
  })

  test('JSON Schema output leaves `trim` out', () => {
    expect(Form['~standard'].jsonSchema.input({ target: 'draft-2020-12' }).properties).toEqual({
      name: { type: 'string', minLength: 1 },
      email: { type: 'string', format: 'email' },
    })
  })
})

describe('undeclared keys are dropped from the result', () => {
  test('an object hands back only the keys it declares, at any depth', () => {
    const User = Type.Object({ name: Type.String(), tags: Type.Array(Type.Object({ label: Type.String() })) })
    expect(validate(User, { name: 'x', role: 'admin', tags: [{ label: 'a', color: 'red' }] })).toEqual({ success: true, data: { name: 'x', tags: [{ label: 'a' }] } })
  })

  test('additionalProperties: true keeps them, false still rejects them', () => {
    expect(validate(Type.Object({ a: Type.String() }, { additionalProperties: true }), { a: 'x', b: 1 }) as unknown).toEqual({ success: true, data: { a: 'x', b: 1 } })
    expect(validate(Type.Object({ a: Type.String() }, { additionalProperties: false }), { a: 'x', b: 1 }).success).toBe(false)
  })

  test('records, additionalProperties schemas and Unknown keep what they cover', () => {
    expect(validate(Type.Record(Type.String(), Type.Number()), { a: 1, b: 2 })).toEqual({ success: true, data: { a: 1, b: 2 } })
    expect(validate(Type.Object({ a: Type.String() }, { additionalProperties: Type.Number() }), { a: 'x', b: '2' }) as unknown).toEqual({ success: true, data: { a: 'x', b: 2 } })
    expect(validate(Type.Object({ meta: Type.Unknown() }), { meta: { any: { thing: 1 } } })).toEqual({ success: true, data: { meta: { any: { thing: 1 } } } })
  })

  test('declarations add up across intersection members and the union variants a value matches', () => {
    const Both = Type.Intersect([Type.Object({ a: Type.String() }), Type.Object({ b: Type.String() })])
    expect(validate(Both, { a: 'x', b: 'y', c: 'z' })).toEqual({ success: true, data: { a: 'x', b: 'y' } })
    const Shape = Type.Union([
      Type.Object({ kind: Type.Literal('circle'), radius: Type.Number() }),
      Type.Object({ kind: Type.Literal('square'), side: Type.Number() }),
    ])
    expect(validate(Shape, { kind: 'square', side: 2, radius: 1 })).toEqual({ success: true, data: { kind: 'square', side: 2 } })
  })

  test('a Dependent keeps the keys its condition names', () => {
    const S = Type.Dependent(Type.Object({ kind: Type.Literal('a') }), Type.Object({ n: Type.Number() }), Type.Object({ m: Type.Number() }))
    expect(validate(S, { kind: 'a', n: 1, x: 0 })).toEqual({ success: true, data: { kind: 'a', n: 1 } })
    expect(validate(S, { kind: 'b', m: 1, x: 0 }) as unknown).toEqual({ success: true, data: { kind: 'b', m: 1 } })
  })

  test('a `contains` tests items without closing them, whatever the other items hold', () => {
    const List = Type.Array(Type.Unknown(), { contains: Type.Object({ a: Type.Number() }) })
    expect(validate(List, [{ a: 1, x: 1 }])).toEqual({ success: true, data: [{ a: 1, x: 1 }] })
    expect(validate(List, [{ a: 1, x: 1 }, { a: 2 }])).toEqual({ success: true, data: [{ a: 1, x: 1 }, { a: 2 }] })
    const Closed = Type.Array(Type.Object({ a: Type.Number() }), { contains: Type.Object({ a: Type.Literal(1) }) })
    expect(validate(Closed, [{ a: 1, x: 1 }, { a: 2 }])).toEqual({ success: true, data: [{ a: 1 }, { a: 2 }] })
  })

  test('a read projection of a database row returns the declared columns only', () => {
    const User = Type.Object({ id: Type.Readonly(Type.String()), password: Type.Writeonly(Type.String()), name: Type.String() })
    expect(validate(Type.Read(User), { id: '1', password: 'h', name: 'n', internal_flag: true })).toEqual({ success: true, data: { id: '1', name: 'n' } })
  })

  test('the caller\'s object is left alone', () => {
    const input = { a: 'x', b: 1 }
    validate(Type.Object({ a: Type.String() }), input)
    expect(input).toEqual({ a: 'x', b: 1 })
  })
})
