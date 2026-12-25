import type { Read } from '@tinycld/core/server/internal/reports/engine/read'
import {
    isFragment,
    type Statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    type NodeDatabase,
    plainStatement,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'

// The form of the statements of a run. A run that reads the rows two times, or that reads each row of a large table, has
// the correct answer, so only its form shows it.

/** The read with a list of the statements that it ran. */
export function observed(read: Read): { read: Read; seen: Statement[] } {
    const seen: Statement[] = []
    return {
        seen,
        read: {
            all(statement, options) {
                seen.push(statement)
                return read.all(statement, options)
            },
            stream(statement, options) {
                seen.push(statement)
                return read.stream(statement, options)
            },
            collections: () => read.collections(),
        },
    }
}

const ALIAS = /^[a-z][a-z0-9]{0,30}$/
const COLLECTION = /^[a-z][a-z0-9_]*(\/[a-z][a-z0-9_]*)?$/
const FIELD = /^[A-Za-z][A-Za-z0-9_]*$/
const PLAIN = /^[\n\x20-\x7e]*$/

/** Each name and each text of a statement with a character that the engine does not write. */
export function textProblems({ shape }: Pick<Statement, 'shape'>): string[] {
    const unless = (isSound: boolean, text: string) => (isSound ? [] : [text])
    switch (shape.type) {
        case 'alias':
            return unless(ALIAS.test(shape.name), shape.name)
        case 'table':
            return unless(COLLECTION.test(shape.collection), shape.collection)
        case 'field':
            return [
                ...unless(COLLECTION.test(shape.collection), shape.collection),
                ...unless(FIELD.test(shape.field), shape.field),
            ]
        case 'list':
            return shape.items.flatMap(textProblems)
        case 'text':
            return [
                ...shape.strings.filter(text => !PLAIN.test(text)),
                ...shape.parts.flatMap(part => (isFragment(part) ? textProblems(part) : [])),
            ]
    }
}

/** The steps of the plan of SQLite. */
export function queryPlan(db: NodeDatabase, statement: Statement, visible: Visible = {}): string[] {
    const { text, values } = plainStatement(statement, visible)
    const bound = values.map(value => (typeof value === 'boolean' ? Number(value) : value))
    const steps = db.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...bound) as { detail: string }[]
    return steps.map(({ detail }) => detail)
}

/**
 * The steps that read the rows of a collection from its table. The plan calls the table by its alias in the statement. A read
 * inside a subquery with no row, for a lookup of a blank value, is not in the list: it runs only when there is a blank value.
 */
export function tableSteps(db: NodeDatabase, statement: Statement, collection: string): string[] {
    const { text } = plainStatement(statement)
    const aliases = [...text.matchAll(/"(\w+)"\s+AS\s+"(\w+)"/g)]
        .filter(([, table]) => table === collection)
        .map(([, , name]) => name)
    return queryPlan(db, statement).filter((step, i, steps) => {
        const [, name] = /^(?:SCAN|SEARCH) (\S+)/.exec(step) ?? []
        return aliases.includes(name) && !steps[i - 1]?.startsWith('SCAN (subquery-')
    })
}

/** The steps that are slow for many rows: a read of all rows of a large table, and an index that SQLite makes itself. */
export function planFaults(plan: readonly string[], largeTables: readonly string[]): string[] {
    return plan.filter(step => {
        const [, scanned] = /^SCAN (\S+)/.exec(step) ?? []
        return step.includes('AUTOMATIC') || (scanned && largeTables.includes(scanned))
    })
}
