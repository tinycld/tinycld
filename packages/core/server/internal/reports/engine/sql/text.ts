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
