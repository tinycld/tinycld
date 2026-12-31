// The parts of a statement of the engine. SQL text comes only from a template in the code, a name only from `field`, `table`
// and `alias`, and each other value is bound. No function here makes a part from a text.
//
// There are three kinds of text, so that a formula of a user can never read a table (`WITH v` in `statement`):
//   `storedSql`  stored fields, names and bound values: a condition on the columns of a table
//   `sql`        the same, and an expression that has a formula in it. Only this one can hold another `sql`
//   `rowsSql`    a SELECT from tables. It takes no `sql`, so no formula runs beside a read rule
// A `sql` takes no table and no `rowsSql`. `statement` is the one place that puts the two together.

export type Value = string | number | boolean | null

const SEPARATORS = [', ', ' ', ' + ', ' * ', ' AND ', ' OR ', ' UNION ALL '] as const
type Separator = (typeof SEPARATORS)[number]

export type FieldValue = Exclude<Value, null>

/** The rows whose field has one of `values`, when it has a list, and is in the range from `start` up to and without `end`. */
export interface FieldFilter {
    readonly field: string
    readonly values?: readonly FieldValue[]
    readonly start?: string | number
    readonly end?: string | number
}

/**
 * With more rows than this, the statement that needs them reads its table without a filter. Each hundred values are one more
 * read of the table in the statement.
 */
export const MOST_PRIOR_ROWS = 2000

/** A column of a statement that runs before this one. */
export interface Prior {
    readonly statement: Statement
    /** Its place in the SELECT. */
    readonly column: number
    /** The rows that the links of the statement start from. */
    readonly base: Rows
    /** The statement with one link less. This one has the same rows, or more. */
    readonly inner?: Statement
}

/** A filter with the values of a statement before. */
export interface PriorFilter {
    readonly field: string
    readonly prior: Prior
    /** `values`: the rows whose field has one of the values. `blank`: no row, when none of the values is null. */
    readonly use: 'values' | 'blank'
}

export type Shape =
    | {
          readonly type: 'table'
          readonly collection: string
          readonly filters: readonly FieldFilter[]
          readonly priors: readonly PriorFilter[]
      }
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
        // Its text is checked one time only, so it cannot change after that
        this.shape = Object.freeze(shape)
        Object.freeze(this)
    }

    static isFragment(value: unknown): value is AnyFragment {
        return typeof value === 'object' && value !== null && #isMade in value
    }
}

export const isFragment = Fragment.isFragment

const isAlias = (value: unknown): value is Fragment<'alias'> =>
    isFragment(value) && value.kind === 'alias'

export type Table = Fragment<'table'>
export type Name = Fragment<'field' | 'alias'>
export type Stored = Fragment<'stored'>
export type Expression = Fragment<'sql'>
export type Rows = Fragment<'rows'>
export type Statement = Fragment<'statement'>

export type StoredPart = Value | Name | Stored
export type ExpressionPart = StoredPart | Expression
export type RowsPart = StoredPart | Table | Rows

/**
 * The rows of a collection that the reader may see. The reader of the statement makes the text. The server puts the filters
 * beside the read rule, so they can use an index: a condition of the statement cannot, when the rule hides rows.
 */
export const table = (
    collection: string,
    filters: readonly FieldFilter[] = [],
    priors: readonly PriorFilter[] = []
): Table =>
    new Fragment(MAKE, 'table', {
        type: 'table',
        collection,
        filters: Object.freeze([...filters]),
        priors: Object.freeze([...priors]),
    })

export const field = (collection: string, name: string): Name =>
    new Fragment(MAKE, 'field', { type: 'field', collection, field: name })

const ALIAS = /^[a-z][a-z0-9]{0,30}$/

/** A name that the engine gives a table or a column. It never comes from a user. */
export function alias(name: string): Name {
    if (!ALIAS.test(name)) throw new TypeError(`${JSON.stringify(name)} is no alias`)
    return new Fragment(MAKE, 'alias', { type: 'alias', name })
}

/** The name that an expression is, when there is nothing else in it. */
export function nameOf({ shape }: Expression): Name | undefined {
    if (shape.type !== 'text' || shape.parts.length !== 1) return
    const [part] = shape.parts
    return isAlias(part) && shape.strings.every(text => text === '') ? part : undefined
}

/** The text of a name, to compare two of them. It makes no part of a statement. */
export const aliasText = ({ shape }: Name) => (shape.type === 'alias' ? shape.name : '')

/** The two parts give the same text with the same values. */
export function isSameText(a: Value | AnyFragment, b: Value | AnyFragment): boolean {
    if (a === b || !isFragment(a) || !isFragment(b)) return a === b
    const [one, other] = [a.shape, b.shape]
    const areSame = (
        list: readonly (Value | AnyFragment)[],
        others: readonly (Value | AnyFragment)[]
    ) =>
        list.length === others.length &&
        list.every((part, i) => isSameText(part, others[i] ?? null))
    if (one.type === 'alias') return other.type === 'alias' && one.name === other.name
    if (one.type === 'text') {
        // One template in the code has one list of texts
        const isTemplate = other.type === 'text' && one.strings === other.strings
        return isTemplate && areSame(one.parts, other.parts)
    }
    if (one.type !== 'list' || other.type !== 'list') return false
    return one.separator === other.separator && areSame(one.items, other.items)
}

/**
 * A template in the code gives a frozen list with the field `raw`. Code can make such a list too, and `scripts/sql-text.mjs`
 * looks for that. JSON cannot: its lists are not frozen and have no `raw`.
 */
function isTemplate(strings: unknown): strings is TemplateStringsArray {
    return Array.isArray(strings) && Object.isFrozen(strings) && Object.hasOwn(strings, 'raw')
}

const STAR = /\(\s*\*\s*\)/
/** The server looks for the names of tables in the text. With other white space or a comment, it could miss one. */
const PLAIN = /^[\t\n\x20-\x7e]*$/
const COMMENT = /--|\/\*/

function checkText(kind: Kind, strings: TemplateStringsArray) {
    if (strings.some(text => !PLAIN.test(text) || COMMENT.test(text)))
        throw new TypeError('the text of a statement is printable ASCII with no comment')
    // In a subquery of `sql/numbers` it would count the one row of the subquery
    if (kind !== 'rows' && strings.some(text => STAR.test(text)))
        throw new TypeError('write count(<a column>)')
}

function checkValue(value: unknown) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return
    if (Number.isFinite(value)) return
    throw new TypeError(`a value of a statement is no ${typeof value} such as ${String(value)}`)
}

function tagOf<K extends Kind, P extends Value | AnyFragment>(kind: K, takes: readonly Kind[]) {
    const checkFragment = (part: AnyFragment) => {
        if (!takes.includes(part.kind)) throw new TypeError(`${kind} takes no ${part.kind}`)
    }
    // A template in the code has one list of texts, which cannot change, so each needs one check
    const checked = new WeakSet<TemplateStringsArray>()
    function tag(strings: TemplateStringsArray, ...parts: readonly P[]): Fragment<K> {
        if (!isTemplate(strings)) throw new TypeError('the text of a statement is a template')
        if (!checked.has(strings)) {
            checkText(kind, strings)
            checked.add(strings)
        }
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

/** `(a OR b)`, with each term one time. Terms that are such a list themselves give their own terms. */
export function anyTerm(terms: readonly Expression[]): Expression | undefined {
    const known: Expression[] = []
    for (const term of terms.flatMap(termsOf)) {
        if (!known.some(one => isSameText(one, term))) known.push(term)
    }
    return known.length > 1 ? sql`(${sql.join(known, ' OR ')})` : known[0]
}

const isExpression = (part: unknown): part is Expression => isFragment(part) && part.kind === 'sql'

function termsOf(term: Expression): readonly Expression[] {
    const { shape } = term
    if (shape.type !== 'text' || shape.strings.join() !== '(,)') return [term]
    const [list] = shape.parts
    if (!isExpression(list)) return [term]
    if (list.shape.type !== 'list' || list.shape.separator !== ' OR ') return termsOf(list)
    return list.shape.items.filter(isExpression)
}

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
    /** With a function, the rows have only the values whose names stand in the rest of the statement. */
    readonly rows: Rows | ((isUsed: IsUsed) => Rows)
}

export type IsUsed = (name: Name) => boolean

function addNames(names: Set<string>, { shape }: AnyFragment) {
    if (shape.type === 'alias') names.add(shape.name)
    const textParts = shape.type === 'text' ? shape.parts : []
    const parts = shape.type === 'list' ? shape.items : textParts
    for (const part of parts) if (isFragment(part)) addNames(names, part)
}

/** The rows of each source. One source can read those before it, so the last one is first here. */
function rowsOf(sources: readonly Source[], select: Expression, steps: readonly Step[]): Rows[] {
    const names = new Set<string>()
    for (const part of [select, ...steps.map(step => step.select)]) addNames(names, part)
    const isUsed: IsUsed = name => names.has(aliasText(name))
    const written = sources.toReversed().map(({ rows }) => {
        const made = typeof rows === 'function' ? rows(isUsed) : rows
        addNames(names, made)
        return made
    })
    return written.reverse()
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
    const written = rowsOf(sources, select, steps)
    const parts = [
        ...written.map(
            (rows, i) => barrier`${sources[i]?.name ?? null} AS MATERIALIZED (${rows} LIMIT -1)`
        ),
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
