import type { Static, TComposite, TObject, TOverride, TSchema } from './index'
import { describe, expect, test } from 'bun:test'
import { expectTypeOf } from 'expect-type'
import { adopt, parse, Type, validate } from './index'

type TString = ReturnType<typeof Type.String>

// Type.Composite and Type.Override: flattening and replacing fields.
//
// Two things get measured here, and they have to be measured separately:
//
//   the JSON — unchanged, byte for byte, from before the types were touched;
//   the type — equal to that JSON, and provably not `unknown` and not `never`.
//
// `never` is the failure mode that matters most and the one an "is it assignable"
// check cannot see. Override is Omit-then-Composite because an intersection is a
// real intersection at BOTH levels: replace `status: string` with `status: number`
// and a plain intersect yields `string & number` — `never` in the type, and
// {"not":{}} in the JSON. The key itself survives in `properties` and `required`,
// so a test asking which fields exist passes over an unsatisfiable field; that is
// what makes it quiet, not a correct JSON. Every test below that replaces a field
// therefore replaces it with an INCOMPATIBLE one, and asserts the field's schema
// rather than just its presence. Replacing `string` with `Literal('draft')` would
// pass either way — `string & 'draft'` is `'draft'` — so it proves nothing on its
// own and appears here only as a regression guard.

// `unknown` and `never` both swallow assertions written the easy way:
// `toMatchTypeOf`/`toExtend` accept anything against `unknown`, and `never` is
// assignable to everything. Asserted as booleans, they cannot be satisfied by
// accident.
type IsUnknown<T> = [unknown] extends [T] ? ([T] extends [unknown] ? true : false) : false
type IsNever<T> = [T] extends [never] ? true : false

// The emitted JSON, read as data. Schema types are branded ('~kind',
// '~standard'), so a plain object literal is not assignable to one — the JSON
// assertions compare values and must not be typechecked against the schema.
const json = (schema: unknown) => schema as Record<string, any>

const Base = Type.Object({ id: Type.String(), status: Type.String() })

describe('Type.Composite', () => {
  const Composed = Type.Composite([Base, Type.Object({ extra: Type.Number() })])

  test('emits one flat object, not an allOf', () => {
    expect(json(Composed)).toEqual({
      type: 'object',
      required: ['id', 'status', 'extra'],
      properties: { id: { type: 'string' }, status: { type: 'string' }, extra: { type: 'number' } },
    })
  })

  test('the static type is the object that was emitted', () => {
    expectTypeOf<IsUnknown<Static<typeof Composed>>>().toEqualTypeOf<false>()
    expectTypeOf<IsNever<Static<typeof Composed>>>().toEqualTypeOf<false>()
    expectTypeOf<Static<typeof Composed>>().toEqualTypeOf<{ id: string, status: string, extra: number }>()
    // One field on its own, so a failure names the field rather than the object.
    expectTypeOf<Static<typeof Composed>['extra']>().toEqualTypeOf<number>()
  })

  test('the schema type stays a TObject, so it composes again', () => {
    const Again = Type.Composite([Composed, Type.Object({ more: Type.Boolean() })])

    expectTypeOf<Static<typeof Again>>().toEqualTypeOf<{
      id: string
      status: string
      extra: number
      more: boolean
    }>()
    expect(Object.keys(json(Again).properties)).toEqual(['id', 'status', 'extra', 'more'])
  })

  test('TComposite names the type Composite returns', () => {
    type Actual = ReturnType<typeof Type.Composite<[typeof Base, TObject<{ extra: TString }>]>>
    type Named = TComposite<[typeof Base, TObject<{ extra: TString }>]>

    expectTypeOf<Static<Named>>().toEqualTypeOf<Static<Actual>>()
    expectTypeOf<Static<Named>>().toEqualTypeOf<{ id: string, status: string, extra: string }>()
  })

  test('still refuses a foreign node', () => {
    const foreign = { type: 'object', properties: { id: { type: 'string' } } }
    expect(() => Type.Composite([foreign as never, Base])).toThrow(/adopt\(\)/)
  })
})

describe('Type.Override', () => {
  // string -> number: incompatible on purpose. `string & number` is `never`, so
  // this passes only if the omit really happened.
  const Retyped = Type.Override(Base, { status: Type.Number() })

  test('replaces the field in the JSON and keeps the rest', () => {
    expect(json(Retyped)).toEqual({
      type: 'object',
      required: ['id', 'status'],
      properties: { id: { type: 'string' }, status: { type: 'number' } },
    })
  })

  test('the static type carries the replacement, not an intersection', () => {
    expectTypeOf<IsUnknown<Static<typeof Retyped>>>().toEqualTypeOf<false>()
    expectTypeOf<IsNever<Static<typeof Retyped>>>().toEqualTypeOf<false>()
    expectTypeOf<Static<typeof Retyped>>().toEqualTypeOf<{ id: string, status: number }>()
    // The replaced field alone: `never` here is the exact bug being guarded.
    expectTypeOf<IsNever<Static<typeof Retyped>['status']>>().toEqualTypeOf<false>()
    expectTypeOf<Static<typeof Retyped>['status']>().toEqualTypeOf<number>()
    // And the field that was NOT replaced survives untouched.
    expectTypeOf<Static<typeof Retyped>['id']>().toEqualTypeOf<string>()
  })

  test('a narrowing replacement works too (regression guard)', () => {
    const Draft = Type.Override(Base, { status: Type.Literal('draft') })

    expect(json(Draft)).toEqual({
      type: 'object',
      required: ['id', 'status'],
      properties: { id: { type: 'string' }, status: { type: 'string', const: 'draft' } },
    })
    expectTypeOf<Static<typeof Draft>>().toEqualTypeOf<{ id: string, status: 'draft' }>()
  })

  test('replaces several fields at once, and adds new ones', () => {
    const Wide = Type.Object({ id: Type.String(), status: Type.String(), count: Type.Number() })
    const Mixed = Type.Override(Wide, { status: Type.Number(), count: Type.Boolean(), added: Type.String() })

    expectTypeOf<Static<typeof Mixed>>().toEqualTypeOf<{
      id: string
      status: number
      count: boolean
      added: string
    }>()
    expect(json(Mixed)).toEqual({
      type: 'object',
      required: ['id', 'status', 'count', 'added'],
      properties: {
        id: { type: 'string' },
        status: { type: 'number' },
        count: { type: 'boolean' },
        added: { type: 'string' },
      },
    })
  })

  test('replacing nothing returns the schema as it was', () => {
    const Same = Type.Override(Base, {})

    expectTypeOf<Static<typeof Same>>().toEqualTypeOf<{ id: string, status: string }>()
    expect(json(Same)).toEqual({
      type: 'object',
      required: ['id', 'status'],
      properties: { id: { type: 'string' }, status: { type: 'string' } },
    })
  })

  test('optional fields on the base stay optional', () => {
    const WithNote = Type.Object({ id: Type.String(), note: Type.Optional(Type.String()), status: Type.String() })
    const Reduced = Type.Override(WithNote, { status: Type.Number() })

    expectTypeOf<Static<typeof Reduced>>().toEqualTypeOf<{ id: string, note?: string, status: number }>()
    // `note` optional in the type means `note` absent from `required` here.
    expect(json(Reduced).required).toEqual(['id', 'status'])
  })

  test('TOverride is the static type a replaced field produces', () => {
    type Named = TOverride<typeof Base, { status: TString }>

    expectTypeOf<Static<Named>>().toEqualTypeOf<{ id: string, status: string }>()
    expectTypeOf<Static<ReturnType<typeof Type.Override<typeof Base, { status: TString }>>>>().toEqualTypeOf<{
      id: string
      status: string
    }>()
  })

  test('the result composes further, and the replacement survives that too', () => {
    const Extended = Type.Composite([Retyped, Type.Object({ extra: Type.Boolean() })])

    expectTypeOf<Static<typeof Extended>>().toEqualTypeOf<{ id: string, status: number, extra: boolean }>()
    expect(json(Extended).properties.status).toEqual({ type: 'number' })
  })

  test('still refuses a foreign node', () => {
    const foreign = { type: 'string' }
    expect(() => Type.Override(Base, { status: foreign as never })).toThrow(/adopt\(\)/)
  })
})

// What Override exists to prevent — pinned, because the comments above and the
// docs make claims about it and prose drifts. These use the raw
// idiom on purpose: this is the behaviour a consumer gets WITHOUT Override.
describe('a plain intersection, for contrast', () => {
  const intersect = (a: Parameters<typeof Type.Composite>[0][number], b: typeof a) =>
    json(Type.Composite([a, b] as never))

  test('incompatible types collapse to an unsatisfiable schema', () => {
    const collapsed = intersect(Type.Object({ status: Type.String() }), Type.Object({ status: Type.Number() }))

    expect(collapsed.properties.status).toEqual({ not: {} })
    // ...and this is the quiet part: the key is still there, and still required.
    expect(Object.keys(collapsed.properties)).toEqual(['status'])
    expect(collapsed.required).toEqual(['status'])
  })

  test('compatible types narrow instead', () => {
    const narrowed = intersect(Type.Object({ status: Type.String() }), Type.Object({ status: Type.Literal('draft') }))

    expect(narrowed.properties.status).toEqual({ type: 'string', const: 'draft' })
  })

  test('a constraint on the left is dropped when the right re-declares the field', () => {
    const lost = intersect(Type.Object({ slug: Type.String({ minLength: 1 }) }), Type.Object({ slug: Type.String() }))

    expect(lost.properties.slug).toEqual({ type: 'string' })
    // Override makes the same loss explicit — the field is stated, not merged.
    expect(
      json(Type.Override(Type.Object({ slug: Type.String({ minLength: 1 }) }), { slug: Type.String() })).properties.slug,
    ).toEqual({ type: 'string' })
  })
})

describe('the options of a composition', () => {
  // Evaluate builds the result from the members and keeps nothing of the node
  // it flattened, so options handed to Intersect were silently gone: a named
  // schema composed this way had no $id, which took it out of the shared
  // catalog and out of every $ref that pointed at it.
  test('Composite keeps $id, title and description', () => {
    const composed = Type.Composite([Type.Object({ a: Type.String() }), Type.Object({ b: Type.Number() })], {
      $id: 'Composed',
      description: 'two halves',
    })

    // $id and description are JSON Schema keywords, not part of the static
    // type of the node, so they are read off the plain object.
    expect((composed as unknown as Record<string, unknown>).$id).toBe('Composed')
    expect((composed as unknown as Record<string, unknown>).description).toBe('two halves')
    expect(Object.keys(composed.properties).sort()).toEqual(['a', 'b'])
  })

  test('so does Override', () => {
    const overridden = Type.Override(
      Type.Object({ status: Type.String() }),
      { status: Type.Number() },
      {
        $id: 'Overridden',
        description: 'status is a code here',
      },
    )

    expect((overridden as unknown as Record<string, unknown>).$id).toBe('Overridden')
    expect((overridden as unknown as Record<string, unknown>).description).toBe('status is a code here')
    expect(overridden.properties.status.type).toBe('number')
  })
})

describe('composing adopted and projected schemas', () => {
  test('an adopted schema composes like one built here', () => {
    const foreign = adopt({ type: 'object', properties: { id: { type: 'string' } }, required: ['id'] })
    expect(json(Type.Composite([foreign, Type.Object({ n: Type.Number() })]))).toEqual({
      type: 'object',
      required: ['id', 'n'],
      properties: { id: { type: 'string' }, n: { type: 'number' } },
    })
  })

  test('a projection keeps its cuts through Composite and Override', () => {
    const User = Type.Object({
      id: Type.Readonly(Type.String()),
      password: Type.Writeonly(Type.String()),
      name: Type.String(),
    })
    const composed = Type.Composite([Type.Read(User), Type.Object({ extra: Type.Number() })])
    expect(Object.keys(json(composed).properties).sort()).toEqual(['extra', 'id', 'name'])
    expectTypeOf<Static<typeof composed>>().toEqualTypeOf<{ id: string, name: string, extra: number }>()

    const overridden = Type.Override(Type.Read(User), { name: Type.Number() })
    expect(Object.keys(json(overridden).properties).sort()).toEqual(['id', 'name'])
    expect(json(overridden).properties.name).toEqual({ type: 'number' })
  })

  test('a nested cut survives a merge with another member', () => {
    const Profile = Type.Object({ bio: Type.String(), secretToken: Type.Writeonly(Type.String()) })
    const User = Type.Object({ id: Type.Readonly(Type.String()), profile: Profile })
    const Composed = Type.Composite([Type.Read(User), Type.Object({ profile: Type.Object({ avatar: Type.String() }) })])

    expect(parse(Composed, { profile: { bio: 'b', avatar: 'a', secretToken: 't' } })).toEqual({ profile: { bio: 'b', avatar: 'a' } } as never)
  })

  test('marks survive an intersection typebox distributes over a union', () => {
    const Distributed = Type.Evaluate(Type.Intersect([
      Type.Union([
        Type.Object({ kind: Type.Literal('a'), secret: Type.Writeonly(Type.String()) }),
        Type.Object({ kind: Type.Literal('b'), secret: Type.String() }),
      ]),
      Type.Object({ secret: Type.String(), n: Type.Number() }),
    ]))

    expect(parse(Type.Read(Distributed), { kind: 'a', secret: 's', n: 1 })).toEqual({ kind: 'a', n: 1 } as never)
    expect(parse(Type.Read(Distributed), { kind: 'b', secret: 's', n: 1 })).toEqual({ kind: 'b', secret: 's', n: 1 } as never)
  })

  test('an override of a projection validates as that projection', () => {
    const User = Type.Object({ id: Type.Readonly(Type.String()), password: Type.Writeonly(Type.String()), name: Type.String() })
    const Response = Type.Override(Type.Read(User), { name: Type.Number() })

    expect(parse(Response, { id: '1', name: 42, password: 'p' })).toEqual({ id: '1', name: 42 } as never)
    expectTypeOf<Static<typeof Response>>().toEqualTypeOf<{ id: string, name: number }>()
  })

  test('options given to a reshape of a named projection win', () => {
    const idOf = (schema: object): unknown => (schema as { $id?: string }).$id
    const User = Type.Object({ id: Type.Readonly(Type.String()), name: Type.String() })
    const Named = Type.Read(User, { $id: 'UserOut' })

    expect(idOf(Type.Partial(Named, { $id: 'UserOutPatch' }))).toBe('UserOutPatch')
    expect(idOf(Type.Pick(Named, ['name'], { $id: 'UserName' }))).toBe('UserName')
    expect(idOf(Type.Override(Named, { name: Type.Number() }, { $id: 'UserNumbered' }))).toBe('UserNumbered')
  })

  test('indexing a cut key through a literal schema finds nothing', () => {
    const User = Type.Object({ name: Type.String(), password: Type.Writeonly(Type.String()) })

    expect(json(Type.Index(Type.Read(User), Type.Literal('password')))).not.toEqual({ type: 'string', writeOnly: true })
    expect(validate(Type.Index(Type.Read(User), Type.Literal('password')), 'p').success).toBe(false)
  })

  test('a reshape refuses a schema built outside this package', () => {
    const foreign = { type: 'object', properties: { id: { type: 'string' } } }

    expect(() => Type.Partial(foreign as never)).toThrow(/adopt\(\)/)
    expect(() => Type.Pick(foreign as never, ['id'])).toThrow(/adopt\(\)/)
  })

  test('a subschema shared at every level is walked once, not once per path', () => {
    let dag: TSchema = Type.Object({ x: Type.String(), secret: Type.Writeonly(Type.String()) })
    for (let i = 0; i < 24; i++)
      dag = Type.Object({ a: dag, b: dag })

    const started = performance.now()
    Type.Read(dag, { suffix: 'Out' })
    Type.Partial(dag)
    expect(performance.now() - started).toBeLessThan(500)
  })

  test('Partial drops a default inside a oneOf branch too', () => {
    const S = adopt({ type: 'object', properties: { status: { oneOf: [{ type: 'string', default: 'draft' }, { type: 'number' }] } } })

    expect(parse(Type.Partial(S), {})).toEqual({} as never)
  })

  test('a bigint default does not break composing a projection', () => {
    const S = Type.Object({ n: Type.BigInt({ default: 1n }), secret: Type.Writeonly(Type.String()) })

    expect(() => Type.KeyOf(Type.Read(S))).not.toThrow()
  })

  test('refuses what is not a schema at all', () => {
    expect(() => Type.Composite('nope' as never)).toThrow(TypeError)
    expect(() => Type.Override(Base, Type.Object({}) as never)).toThrow(/properties object/)
  })
})

describe('foreign members of a merge', () => {
  test('Evaluate refuses an intersection member built outside this package', () => {
    const foreign = { type: 'object', properties: { id: { type: 'string' } } }

    expect(() => Type.Evaluate(Type.Intersect([foreign as never, Type.Object({ x: Type.String() })]))).toThrow(/adopt\(\)/)
    expect(Object.keys((Type.Evaluate(Type.Intersect([adopt(foreign as never), Type.Object({ x: Type.String() })])) as { properties: object }).properties)).toEqual(['id', 'x'])
  })
})
