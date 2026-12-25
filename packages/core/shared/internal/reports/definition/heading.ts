import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'
import { type Checker, conditionAt, RowContext } from './checker'
import { evaluate } from './context'
import type { ResultType } from './plan'
import { Refused } from './problems'
import type { SpecHop, SpecNode } from './schema'
import { isCondition, type Value } from './values'

/** A formula that has one value for the whole run: it reads no row of the report. */
class RunContext extends RowContext {
    override readonly isGrouped = true

    constructor(
        checker: Checker,
        /** How a message names the formula. */
        readonly what: string,
        readonly hasLookups: boolean
    ) {
        super(checker)
    }

    #refuse(at: string): never {
        const parts = this.hasLookups ? 'params, values and lookups' : 'params and values'
        throw new Refused(at, `${this.what} reads ${parts} only`)
    }

    column(_id: string, at: string): Value {
        return this.#refuse(at)
    }

    path(_path: readonly SpecHop[], at: string): Value {
        return this.#refuse(at.replace(/\.(path|outer)$/, ''))
    }

    override lookup(node: SpecNode, at: string): Value {
        return this.hasLookups ? super.lookup(node, at) : this.#refuse(at)
    }

    override subtotal(_id: string, at: string): Value {
        return this.#refuse(at)
    }

    override exists(_node: SpecNode, at: string): Value {
        return this.#refuse(at)
    }

    override record(_group: string, _path: readonly SpecHop[], at: string): Value {
        return this.#refuse(at)
    }

    aggregate(_op: Aggregate, _arg: SpecNode, _scale: number, at: string): Value {
        return this.#refuse(at)
    }

    running(_op: string, _arg: SpecNode, at: string): Value {
        return this.#refuse(at)
    }
}

const PLAIN: readonly ResultType[] = ['text', 'date', 'datetime', 'number', '']
const WITH_LOOKUPS: readonly ResultType[] = ['text', 'date', 'number', 'money', '']

/** A value that a heading or a header line shows. */
export function checkRunValue(
    checker: Checker,
    node: SpecNode,
    at: string,
    what: string,
    hasLookups = false
): Value {
    const value = evaluate(new RunContext(checker, what, hasLookups), node, at)
    if (!value.form && (hasLookups ? WITH_LOOKUPS : PLAIN).includes(value.type)) return value
    throw new Refused(
        at,
        `${what} is ${hasLookups ? 'a text, a day, a number or an amount' : 'a text, a day or a number'}`
    )
}

export function checkRunCondition(checker: Checker, node: SpecNode, at: string, what: string) {
    const value = evaluate(new RunContext(checker, what, false), node, at)
    if (!isCondition(value.type)) conditionAt(value, at, `${what} is a condition`)
}
