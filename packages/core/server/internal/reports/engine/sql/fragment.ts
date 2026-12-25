// The parts of a statement of the engine. SQL text comes only from a template in the code, a name only from `field`, `table`
// and `alias`, and each other value is bound. No function here makes a part from a text.
//
// There are three kinds of text, so that a formula of a user can never read a table (`WITH v` in `statement`):
//   `storedSql`  stored fields, names and bound values: a condition on the columns of a table
//   `sql`        the same, and an expression that has a formula in it. Only this one can hold another `sql`
//   `rowsSql`    a SELECT from tables. It takes no `sql`, so no formula runs beside a read rule
// A `sql` takes no table and no `rowsSql`. `statement` is the one place that puts the two together.

export type Value = string | number | boolean | null

type Separator = ', ' | ' AND ' | ' OR ' | ' UNION ALL '
const SEPARATORS: readonly string[] = [', ', ' AND ', ' OR ', ' UNION ALL '] satisfies Separator[]

export type Shape =
    | { readonly type: 'table'; readonly collection: string }
    | { readonly type: 'field'; readonly collection: string; readonly field: string }
    | { readonly type: 'alias'; readonly name: string }
    | {
          readonly type: 'text'
          readonly strings: TemplateStringsArray
          readonly parts: readonly (Value | AnyFragment)[]
      }
    | {
          readonly type: 'list'
          readonly items: readonly AnyFragment[]
          readonly separator: Separator
      }

type Kind = 'table' | 'field' | 'alias' | 'stored' | 'sql' | 'rows' | 'statement'
type AnyFragment = Fragment<Kind>

const MAKE = Symbol('make')

/** Only this file makes one: the class is no export, and its first argument is a symbol of this file. */
class Fragment<K extends Kind> {
    readonly kind: K
    readonly shape: Shape
    // An object of the same form is no fragment
    readonly #isMade = true

    constructor(key: typeof MAKE, kind: K, shape: Shape) {
        if (key !== MAKE) throw new TypeError('a fragment is made with a tag')
        this.kind = kind
        this.shape = shape
        Object.freeze(this)
    }

    static isFragment(value: unknown): value is AnyFragment {
        return typeof value === 'object' && value !== null && #isMade in value
    }
}

export const isFragment = Fragment.isFragment

export type Table = Fragment<'table'>
export type Name = Fragment<'field' | 'alias'>
export type Stored = Fragment<'stored'>
export type Expression = Fragment<'sql'>
export type Rows = Fragment<'rows'>
export type Statement = Fragment<'statement'>

export type StoredPart = Value | Name | Stored
export type ExpressionPart = StoredPart | Expression
export type RowsPart = StoredPart | Table | Rows

/** The rows of a collection that the reader may see. The reader of the statement makes the text. */
export const table = (collection: string): Table =>
    new Fragment(MAKE, 'table', { type: 'table', collection })

export const field = (collection: string, name: string): Name =>
    new Fragment(MAKE, 'field', { type: 'field', collection, field: name })

const ALIAS = /^[a-z][a-z0-9]{0,30}$/

/** A name that the engine gives a table or a column. It never comes from a user. */
export function alias(name: string): Name {
    if (!ALIAS.test(name)) throw new TypeError(`${JSON.stringify(name)} is no alias`)
    return new Fragment(MAKE, 'alias', { type: 'alias', name })
}

/** Only the engine of JavaScript makes a frozen list with the field `raw`, for a template in the code. */
function isTemplate(strings: unknown): strings is TemplateStringsArray {
    return Array.isArray(strings) && Object.isFrozen(strings) && Object.hasOwn(strings, 'raw')
}

const STAR = /\(\s*\*\s*\)/

function checkValue(value: unknown) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return
    if (Number.isFinite(value)) return
    throw new TypeError(`a value of a statement is no ${typeof value} such as ${String(value)}`)
}

function tagOf<K extends Kind, P extends Value | AnyFragment>(kind: K, takes: readonly Kind[]) {
    const checkFragment = (part: AnyFragment) => {
        if (!takes.includes(part.kind)) throw new TypeError(`${kind} takes no ${part.kind}`)
    }
    function tag(strings: TemplateStringsArray, ...parts: readonly P[]): Fragment<K> {
        if (!isTemplate(strings)) throw new TypeError('the text of a statement is a template')
        // In a subquery of `sql/numbers` it would count the one row of the subquery
        if (kind !== 'rows' && strings.some(text => STAR.test(text)))
            throw new TypeError('write count(<a column>)')
        for (const part of parts) {
            if (isFragment(part)) checkFragment(part)
            else checkValue(part)
        }
        return new Fragment(MAKE, kind, { type: 'text', strings, parts: Object.freeze(parts) })
    }
    function join(items: readonly Extract<P, AnyFragment>[], separator: Separator): Fragment<K> {
        if (items.length === 0) throw new TypeError('a list of a statement is not empty')
        if (!SEPARATORS.includes(separator)) throw new TypeError('no such separator')
        for (const item of items) {
            if (!isFragment(item)) throw new TypeError('a list has only fragments')
            checkFragment(item)
        }
        const copy = Object.freeze([...items])
        return new Fragment(MAKE, kind, { type: 'list', items: copy, separator })
    }
    return Object.assign(tag, { join })
}

const STORED: readonly Kind[] = ['field', 'alias', 'stored']

export const storedSql = tagOf<'stored', StoredPart>('stored', STORED)
export const sql = tagOf<'sql', ExpressionPart>('sql', [...STORED, 'sql'])
export const rowsSql = tagOf<'rows', RowsPart>('rows', [...STORED, 'table', 'rows'])

/** Only for `statement`: these take the rows and the formulas. */
const barrier = tagOf<'statement', Name | Rows | Expression>('statement', ['alias', 'rows', 'sql'])
const whole = tagOf<'statement', Statement | Expression | Rows>('statement', [
    'statement',
    'sql',
    'rows',
])

/** The rows of one collection or one source, by the alias that the formulas read. */
export interface Source {
    readonly name: Name
    readonly rows: Rows
}

/** Values that more than one place reads, computed one time for each row. It reads sources and the steps before it. */
export interface Step {
    readonly name: Name
    readonly select: Expression
}

/**
 * The one form of a statement with a formula: `WITH v AS MATERIALIZED (… LIMIT -1) SELECT … FROM v`. The formula sees only the
 * rows that passed the read rules. Without this, an error of a formula can tell that a hidden row exists.
 *
 * `MATERIALIZED` and `LIMIT -1` each keep SQLite from moving a condition into the rows. Both are always there, for each
 * source: each collection that a lookup or a link reads is a source of its own.
 */
export function statement(
    sources: readonly Source[],
    select: Expression,
    steps: readonly Step[] = []
): Statement {
    if (sources.length === 0) throw new TypeError('a statement reads one or more sources')
    const parts = [
        ...sources.map(({ name, rows }) => barrier`${name} AS MATERIALIZED (${rows} LIMIT -1)`),
        // SQLite would write the text of a step again in each place that reads it
        ...steps.map(step => barrier`${step.name} AS MATERIALIZED (${step.select} LIMIT -1)`),
    ]
    const list: Statement = new Fragment(MAKE, 'statement', {
        type: 'list',
        items: Object.freeze(parts),
        separator: ', ',
    })
    return whole`WITH ${list} ${select}`
}

/** A statement with no formula. By its type it has only stored fields and bound values. */
export const storedStatement = (select: Rows): Statement => whole`${select}`
