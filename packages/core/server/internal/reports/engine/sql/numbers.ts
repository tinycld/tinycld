import {
    alias,
    type Expression,
    type ExpressionPart,
    type Name,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { MOST_SCALE } from '@tinycld/core/shared/internal/reports/definition/functions'

// Numbers in SQL, with the rounding of the forms (`roundHalfAway`): half away from zero.
//
// A subquery holds each argument, so its text is there one time and SQLite computes it one time. So an argument must not
// be an aggregate that names no column: `count(*)` would count the one row of the subquery. Write `count(<a column>)`.

/** It fails with "integer overflow", as `sum` does for a total that is too large. It runs only when a CASE gets to it. */
const TOO_LARGE = sql`abs(-9223372036854775807 - 1)`

// From here, a real number has no digits after the point that could round
const WHOLE_FROM = 2 ** 52

function powerOf(scale: number): number {
    if (!Number.isInteger(scale) || scale < 0 || scale > MOST_SCALE)
        throw new RangeError(`the scale is from 0 to ${MOST_SCALE}`)
    return 10 ** scale
}

/** A real number. With scale 0 the result is an integer. */
function roundReal(value: ExpressionPart, scale: number): Expression {
    const power = powerOf(scale)
    // `w` is the number with no fraction. The second test rounds a half that is stored a little under it, as 1.005 * 100
    const magnitude = sql`w + (y > w AND (y - w >= 0.5 OR CAST(y * (1 + ${Number.EPSILON}) + 0.5 AS INTEGER) > w))`
    const large =
        scale === 0
            ? sql`CASE WHEN abs(x) >= 9223372036854775807.0 THEN ${TOO_LARGE} ELSE CAST(x AS INTEGER) END`
            : sql`x`
    const signed = sql`CASE WHEN x < 0 THEN -(${magnitude}) ELSE ${magnitude} END`
    const small = scale === 0 ? signed : sql`(${signed}) * 1.0 / ${power}`
    return sql`(SELECT CASE WHEN y >= ${WHOLE_FROM} THEN ${large} ELSE ${small} END
        FROM (SELECT x, y, CAST(y AS INTEGER) AS w
            FROM (SELECT x, abs(x) * ${power} AS y FROM (SELECT ${value} AS x))))`
}

/** `x` rounded at `scale` decimals. An integer stays as it is. */
export function round(x: ExpressionPart, scale: number): Expression {
    return sql`(SELECT CASE typeof(n) WHEN 'integer' THEN n WHEN 'real' THEN ${roundReal(sql`n`, scale)} END
        FROM (SELECT ${x} AS n))`
}

/** Two integers `a` and `b` of the row around it, `b` not zero. No step uses a real number, so a half is exact. */
function divideIntegers(scale: number): Expression {
    // Two steps of three digits: the remainder of an amount times 1,000,000 can pass the largest integer
    const first = powerOf(Math.min(scale, 3))
    const second = powerOf(scale - Math.min(scale, 3))
    const sign = sql`CASE WHEN (a < 0) = (b < 0) THEN 1 ELSE -1 END`
    const quotient = sql`(q * ${first} + r * ${first} / b) * ${second} + s * ${second} / b`
    // The same as 2 * |t| >= |b|, which can pass the largest integer
    const rounded = sql`${quotient} + (abs(t) >= abs(b) - abs(t)) * ${sign}`
    const result = scale === 0 ? rounded : sql`(${rounded}) * 1.0 / ${first * second}`
    return sql`(SELECT CASE WHEN typeof(r * ${first}) = 'real' OR typeof(s * ${second}) = 'real'
            THEN ${TOO_LARGE} ELSE ${result} END
        FROM (SELECT q, r, s, s * ${second} % b AS t
            FROM (SELECT q, r, r * ${first} % b AS s
                FROM (SELECT a / b AS q, a % b AS r))))`
}

/** `a / b` rounded at `scale` decimals. A division by zero is 0, as in the forms, and one of nothing is null. */
export function divide(a: ExpressionPart, b: ExpressionPart, scale: number): Expression {
    return sql`(SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL
            WHEN b = 0 THEN 0
            WHEN typeof(a) = 'integer' AND typeof(b) = 'integer' THEN ${divideIntegers(scale)}
            ELSE ${roundReal(sql`a * 1.0 / b`, scale)} END
        FROM (SELECT ${a} AS a, ${b} AS b))`
}

// SQLite makes a real number of a whole result past the largest integer, which loses its last digits. The steps after it
// are real numbers too. So whole numbers give an exact result, or a failure.

type Sign = ' + ' | ' * '

/**
 * SQLite reads at most 1,000 levels of an expression, and `a + b + c + …` has a level for each term. So the terms are in
 * groups: 1,000 terms have 20 levels, and a formula of 32 levels with 1,000 parts can run.
 */
const GROUP = 4

/** `((a0 + a1 + a2 + a3) + (a4 + a5))`. A group alone can pass the largest integer where the whole does not. */
function inGroups(sign: Sign, terms: readonly (Name | Expression)[]): Expression {
    if (terms.length <= GROUP) return sql`(${sql.join(terms, sign)})`
    const groups = Array.from({ length: Math.ceil(terms.length / GROUP) }, (_, i) =>
        inGroups(sign, terms.slice(i * GROUP, (i + 1) * GROUP))
    )
    return inGroups(sign, groups)
}

const names: Name[] = []

/** The name of a term. A long sum has many of them, so each is one object for all sums. */
function nameAt(i: number): Name {
    const name = names[i] ?? alias(`a${i}`)
    names[i] = name
    return name
}

/**
 * With a real number in the terms, the result is a real number and never a failure. The largest name of a type is
 * 'integer' when all terms are whole: 'null', 'real' and 'text' come after it. The result of whole terms can be null too:
 * a group that is past all numbers, times 0.
 */
function combined(sign: Sign, terms: readonly ExpressionPart[]): Expression {
    // `max` of one value is the total of the rows
    if (terms.length < 2) throw new RangeError('a sum or a product has two terms or more')
    const result = inGroups(
        sign,
        terms.map((_, i) => nameAt(i))
    )
    const types = terms.map((_, i) => sql`typeof(${nameAt(i)})`)
    const columns = terms.map((term, i) => sql`${term} AS ${nameAt(i)}`)
    return sql`(SELECT CASE WHEN typeof(${result}) <> 'integer' AND max(${sql.join(types, ', ')}) = 'integer'
            THEN ${TOO_LARGE} ELSE ${result} END
        FROM (SELECT ${sql.join(columns, ', ')}))`
}

export const add = (...terms: readonly ExpressionPart[]) => combined(' + ', terms)
export const multiply = (...terms: readonly ExpressionPart[]) => combined(' * ', terms)

export const subtract = (a: ExpressionPart, b: ExpressionPart): Expression =>
    sql`(SELECT CASE WHEN typeof(a - b) = 'real' AND 'real' NOT IN (typeof(a), typeof(b))
            THEN ${TOO_LARGE} ELSE a - b END
        FROM (SELECT ${a} AS a, ${b} AS b))`

/** `part` as a percentage of `whole`. A share of nothing has no figure: null. */
export function percent(part: ExpressionPart, whole: ExpressionPart, scale: number): Expression {
    return sql`(SELECT CASE WHEN g IS NULL OR g = 0 THEN NULL
            WHEN typeof(p) = 'integer' AND typeof(p * 100) = 'real' THEN ${TOO_LARGE}
            ELSE ${divide(sql`p * 100`, sql`g`, scale)} END
        FROM (SELECT ${part} AS p, ${whole} AS g))`
}
