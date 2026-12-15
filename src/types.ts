// Type-level companions to the runtime utilities in type.ts.

import type { StaticDecode, StaticEncode, TArray, TCyclic, TDependent, TEvaluate, TIntersect, TLiteral, TObject, TOmit, TOptional, TProperties, TRecord, TRest, TSchema, TTuple, TUnion } from 'typebox'

// ─── Readonly / Writeonly marks ──────────────────────────────────────────────
// TypeBox erases schema options from the type level, so a plain
// `Type.String({ readOnly: true })` is just TString and mapped types can't see
// the flag. Type.Readonly/Type.Writeonly (runtime, in type.ts) set the JSON
// Schema keyword AND brand the type so TRead/TWrite can filter properties
// statically. Our Type.Readonly REPLACES TypeBox's built-in (which only sets
// the TS `readonly` modifier via '~readonly' and never reaches the JSON output).

export type TReadonly<T extends TSchema> = T & { readOnly: true }
export type TWriteonly<T extends TSchema> = T & { writeOnly: true }

// ─── Composite / Override ────────────────────────────────────────────────────
// Spelled in typebox's own operators rather than as a hand-written object
// shape, because both are exactly what the runtime builds: Composite is
// Evaluate(Intersect(...)), Override is that over the schema minus the keys
// being replaced. A hand-written shape would be a second copy of typebox's
// flattening rules.

export type TComposite<Schemas extends TSchema[]> = TEvaluate<TIntersect<Schemas>>

// TOmit takes an indexer schema here, not a key list: typebox's own key-list
// overload turns the keys into an indexer by destructuring a tuple, and
// `keyof P` is a union, which has no tuple form. A single TLiteral carrying the
// whole union reaches the same operator, and typebox reduces it to the union's
// members.
// An override of a projection is that projection, overridden (TReshaped).
export type TOverride<T extends TSchema, P extends TProperties> = TReshaped<T, TComposite<
  [TOmit<T, TLiteral<keyof P & string>>, TObject<P>]
>>

// ─── TRead / TWrite (type-level projections) ─────────────────────────────────
// Schema-type transforms mirroring the runtime projections:
//   TWrite — drops Readonly-branded properties (input/validation shape),
//   TRead  — drops Writeonly-branded properties (output/response shape).
// Recurse through objects, tuples, records, arrays, unions, intersections,
// Type.Dependent branches, Optional wrappers and Type.Cyclic definitions —
// schemas compose by value, so the whole tree is visible to the type system.
// A Cyclic is projected definition by definition; its refs are plain names,
// so typebox's own recursive Static resolves them against the projected
// $defs as it would against the originals.

type Flag = 'readOnly' | 'writeOnly'

type TProjectProps<P extends TProperties, F extends Flag, Sealed extends boolean> = {
  [K in keyof P as P[K] extends Record<F, true> ? never : K]: TProjectProp<P[K], F, Sealed>
}
type TProjectProp<V extends TSchema, F extends Flag, Sealed extends boolean>
  = V extends TOptional<infer S extends TSchema> ? TOptional<TProject<S, F, Sealed>> : TProject<V, F, Sealed>
// Tuples are checked before arrays: their members live in an items array, which
// would otherwise be inferred as a single item schema. Members go through
// TProjectProp so an Optional one stays optional, and TRest is unwrapped so a
// rest element is projected like the runtime projects it.
// Unions/intersections are checked before Object: a TUnion/TIntersect is
// itself just `{ anyOf/allOf: TSchema[] }` at the type level and doesn't
// extend TObject, so ordering only matters for the mutual distinctness of
// these branches from each other, which their distinct member keys
// (anyOf vs allOf) already guarantee.
// Type.Dependent: the runtime projects then/else and leaves `if` alone (it
// selects the branch), but validation still cuts a field marked in `if` from
// the result — and Static of a Dependent folds `if` into the `then` shape. So
// `if` is projected here too.
//
// Sealed mirrors the runtime's implicit target: a projection nested in the
// tree is left as it is instead of being projected again.
//
// A node rebuilt here (a union, an object, an array...) keeps the `default`
// its factory recorded (TKeepDefault): InferInput and InferOutput read it
// after projecting.
type TProject<T extends TSchema, F extends Flag, Sealed extends boolean = false>
  = Sealed extends true
    ? T extends TProjection ? T : TKeepDefault<T, TProjectNode<T, F, Sealed>>
    : TKeepDefault<T, TProjectNode<T, F, Sealed>>
type TKeepDefault<T extends TSchema, R> = T extends TDefaulted ? R & TDefaulted : R
type TProjectNode<T extends TSchema, F extends Flag, Sealed extends boolean>
  = T extends TCyclic<infer Defs extends TProperties, infer Ref extends string>
    ? TCyclic<{ [K in keyof Defs]: TProject<Defs[K], F, Sealed> }, Ref>
    : T extends TDependent<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema>
      ? TDependent<TProject<If, F, Sealed>, TProject<Then, F, Sealed>, TProject<Else, F, Sealed>>
      : T extends TUnion<infer Types extends TSchema[]>
        ? TUnion<{ [K in keyof Types]: TProject<Types[K], F, Sealed> }>
        : T extends TIntersect<infer Types extends TSchema[]>
          ? TIntersect<{ [K in keyof Types]: TProjectMember<Types[K], F, Sealed, TCutKeys<Types, F, Sealed>> }>
          : T extends TObject<infer P extends TProperties>
            ? TObject<TProjectProps<P, F, Sealed>>
            : T extends TTuple<infer Types extends TSchema[]>
              ? TTuple<{ [K in keyof Types]: TProjectProp<Types[K], F, Sealed> }>
              : T extends TRest<infer S extends TSchema>
                ? TRest<TProject<S, F, Sealed>>
                : T extends TRecord<infer K extends string, infer V extends TSchema>
                  ? TRecord<K, TProject<V, F, Sealed>>
                  : T extends TArray<infer I extends TSchema>
                    ? TArray<TProject<I, F, Sealed>>
                    : T

// Intersection members describe one value: a key one member marks is cut
// from all of them at runtime, so it leaves every member's static shape too.
// A sealed projection member is neither projected nor a source of cuts.
type TCutKeys<Types extends TSchema[], F extends Flag, Sealed extends boolean> = {
  [I in keyof Types]: Sealed extends true
    ? Types[I] extends TProjection ? never : TMarkedKeys<Types[I], F>
    : TMarkedKeys<Types[I], F>
}[number]
type TMarkedKeys<T extends TSchema, F extends Flag> = T extends TObject<infer P extends TProperties>
  ? { [K in keyof P]: P[K] extends Record<F, true> ? K : never }[keyof P]
  : never
type TProjectMember<T extends TSchema, F extends Flag, Sealed extends boolean, Cut extends PropertyKey>
  = [Cut] extends [never]
    ? TProject<T, F, Sealed>
    : Sealed extends true
      ? T extends TProjection ? TCutSealed<T, Cut> : TCutMember<T, F, Sealed, Cut>
      : TCutMember<T, F, Sealed, Cut>
// A sealed member keeps its own shape, minus the keys other members mark.
type TCutSealed<T extends TSchema, Cut extends PropertyKey>
  = T extends TObject<infer P extends TProperties> ? TObject<Omit<P, Cut>> : T
type TCutMember<T extends TSchema, F extends Flag, Sealed extends boolean, Cut extends PropertyKey>
  = T extends TObject<infer P extends TProperties>
    ? TObject<Omit<TProjectProps<P, F, Sealed>, Cut>>
    : TProject<T, F, Sealed>

// The phantom twin of the runtime mode tag: it marks a schema as "already a
// projection" so TValidated can tell one from a full schema. Type-level only —
// nothing is written to the schema object, so the JSON output is untouched.
type TProjection = { readonly '~projection': true }

// A reshaping factory (Partial/Required/Pick/Omit) applied to a projection
// returns that same projection, reshaped — the runtime carries the mode tag
// across (preserveProjection), and this carries the brand.
export type TReshaped<Source extends TSchema, Result extends TSchema> = Source extends TProjection ? Result & TProjection : Result

export type TWrite<T extends TSchema> = TProject<T, 'readOnly'> & TProjection
export type TRead<T extends TSchema> = TProject<T, 'writeOnly'> & TProjection

// What validate() and ~standard.validate() actually check, mirroring
// targetOf(): a projection validates as itself, any other schema against its
// write projection — inputs are the common case, and the readOnly fields it
// would strip are gone from the result — with projections nested in it left
// as they are.
export type TValidated<T extends TSchema> = T extends TProjection ? T : TProject<T, 'readOnly', true> & TProjection

// ─── Input and output types ──────────────────────────────────────────────────
// Validation fills defaults and decodes codecs, so what it accepts and what it
// hands back differ, as `z.input` / `z.output` do in Zod:
//   input  — a property with a default may be left out; a codec is its
//            encoded side (a Type.Date: a string or a Date);
//   output — a property with a default is always there, Optional or not; a
//            codec is its decoded side.
// TypeBox erases options from the type level, so `Type` captures a `default`
// passed to its factories as `{ default: unknown }` on the result type
// (TDefaultOf) — true of the schema object at runtime, too.

export type TDefaultOf<O> = O extends { default: unknown } ? { default: unknown } : unknown

type TDefaulted = { default: unknown }

// Type.Partial drops the defaults of the properties it makes optional (an
// absent field stays absent), and so does its type.
export type TWithoutDefaults<T extends TSchema>
  = T extends TObject<infer P extends TProperties>
    ? TObject<{ [K in keyof P]: P[K] extends TDefaulted ? Omit<P[K], 'default'> : P[K] }>
    : T extends TUnion<infer Types extends TSchema[]>
      ? TUnion<{ [K in keyof Types]: TWithoutDefaults<Types[K]> }>
      : T

type TIOProp<V extends TSchema, D extends 'input' | 'output'>
  = V extends TOptional<infer S extends TSchema>
    ? D extends 'output' ? S extends TDefaulted ? TIO<S, D> : TOptional<TIO<S, D>> : TOptional<TIO<S, D>>
    : D extends 'input' ? V extends TDefaulted ? TOptional<TIO<V, D>> : TIO<V, D> : TIO<V, D>

// A codec is left whole: its two sides are StaticEncode's and StaticDecode's
// business, and rebuilding an object codec as a plain TObject would lose them.
type TIO<T extends TSchema, D extends 'input' | 'output'>
  = T extends { '~codec': unknown }
    ? T
    : T extends TCyclic<infer Defs extends TProperties, infer Ref extends string>
      ? TCyclic<{ [K in keyof Defs]: TIO<Defs[K], D> }, Ref>
      : T extends TDependent<infer If extends TSchema, infer Then extends TSchema, infer Else extends TSchema>
        ? TDependent<TIO<If, D>, TIO<Then, D>, TIO<Else, D>>
        : T extends TUnion<infer Types extends TSchema[]>
          ? TUnion<{ [K in keyof Types]: TIO<Types[K], D> }>
          : T extends TIntersect<infer Types extends TSchema[]>
            ? TIntersect<{ [K in keyof Types]: TIO<Types[K], D> }>
            : T extends TObject<infer P extends TProperties>
              ? TObject<{ [K in keyof P]: TIOProp<P[K], D> }>
              : T extends TTuple<infer Types extends TSchema[]>
                ? TTuple<{ [K in keyof Types]: TIOProp<Types[K], D> }>
                : T extends TRecord<infer K extends string, infer V extends TSchema>
                  ? TRecord<K, TIO<V, D>>
                  : T extends TArray<infer I extends TSchema>
                    ? TArray<TIO<I, D>>
                    : T

/** What validation of `T` accepts: `StandardSchemaV1.InferInput` of the schema. */
export type InferInput<T extends TSchema> = StaticEncode<TIO<TValidated<T>, 'input'>>
/** What validation of `T` returns: `StandardSchemaV1.InferOutput` of the schema. */
export type InferOutput<T extends TSchema> = StaticDecode<TIO<TValidated<T>, 'output'>>
