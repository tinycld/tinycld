import {
    type Expression,
    type ExpressionPart,
    type Name,
    type Stored,
    sql,
    storedSql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

/** The text with no difference of case, to compare two texts. A real number fails the function, so the value is a text. */
export const foldText = (text: ExpressionPart): Expression => sql`fold(CAST(${text} AS TEXT))`

/** The key that sorts `A-2` before `A-10`. `naturalKey` gives the same key in JavaScript. */
export const naturalText = (text: ExpressionPart): Expression => sql`natural(CAST(${text} AS TEXT))`

/** A list as one bound value, so a list of each length has one text of the statement: `x IN (SELECT value FROM …)`. */
export const listRows = (values: readonly (string | number)[]): Stored =>
    storedSql`(SELECT value FROM json_each(${JSON.stringify(values)}))`

/** A select with nothing in it can be null or an empty text. */
export const selectValue = (column: Name | Stored): Stored => storedSql`NULLIF(${column}, '')`

/**
 * A select is equal to one of its options. The first test gives the value of the condition: false for an empty select. No
 * index serves it, so the second test names the column alone. It never changes the value.
 */
export const selectEquals = (column: Name | Stored, option: string): Stored =>
    storedSql`(${selectValue(column)} IS ${option} AND ${column} = ${option})`

/**
 * A select is one of these options. The second test is for the index, as in `selectEquals`. The NULL at its end keeps the
 * condition unknown for an empty select, as the first test does.
 */
export function selectIn(column: Name | Stored, options: readonly string[]): Stored {
    const values = [...new Set(options)].map(option => storedSql`${option}`)
    const list = storedSql.join([...values, storedSql`NULL`], ', ')
    return storedSql`(${selectValue(column)} IN ${listRows(options)} AND ${column} IN (${list}))`
}
