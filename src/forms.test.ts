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
