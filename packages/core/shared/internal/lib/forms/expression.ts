import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { keySchema } from './key'

/**
 * A formula: a closed tree of arithmetic over numbers, field values and table
 * aggregates.
 */
export type ComputeExpr =
    | number
    | { var: string }
    | { add: ComputeExpr[] }
    | { sub: [ComputeExpr, ComputeExpr] }
    | { mul: ComputeExpr[] }
    | { div: [ComputeExpr, ComputeExpr] }
    | { round: [ComputeExpr, number] }
    | { min: ComputeExpr[] }
    | { max: ComputeExpr[] }
    | { sumOf: [{ var: string }, string] }
    | { count: [{ var: string }] }

const varRef = z.strictObject({ var: keySchema })

function exprSchemaWith(number: z.ZodType<number>): z.ZodType<ComputeExpr> {
    const expr: z.ZodType<ComputeExpr> = z.lazy(() =>
        z.union([
            number,
            varRef,
            z.strictObject({ add: z.array(expr).min(2) }),
            z.strictObject({ sub: z.tuple([expr, expr]) }),
            z.strictObject({ mul: z.array(expr).min(2) }),
            z.strictObject({ div: z.tuple([expr, expr]) }),
            z.strictObject({ round: z.tuple([expr, z.number().int().min(0).max(6)]) }),
            z.strictObject({ min: z.array(expr).min(1) }),
            z.strictObject({ max: z.array(expr).min(1) }),
            z.strictObject({ sumOf: z.tuple([varRef, keySchema]) }),
            z.strictObject({ count: z.tuple([varRef]) }),
        ])
    )
    return expr
}

export const computeExprSchema = exprSchemaWith(z.number())

/**
 * A formula in the builder. NaN is a part whose typed text is no number: the builder keeps the other parts, and
 * `computeExprSchema` refuses it at the save.
 */
export const draftExprSchema = exprSchemaWith(z.union([z.number(), z.nan()]))

export interface ExprRefs {
    vars: string[]
    aggregates: { table: string; column?: string }[]
}

/** Every field the formula reads, in the order it reads them. */
export function exprRefs(expr: ComputeExpr): ExprRefs {
    const out: ExprRefs = { vars: [], aggregates: [] }
    const walk = (e: ComputeExpr) => {
        if (typeof e === 'number') return
        if ('var' in e) out.vars.push(e.var)
        else if ('add' in e) e.add.forEach(walk)
        else if ('sub' in e) e.sub.forEach(walk)
        else if ('mul' in e) e.mul.forEach(walk)
        else if ('div' in e) e.div.forEach(walk)
        else if ('round' in e) walk(e.round[0])
        else if ('min' in e) e.min.forEach(walk)
        else if ('max' in e) e.max.forEach(walk)
        else if ('sumOf' in e) out.aggregates.push({ table: e.sumOf[0].var, column: e.sumOf[1] })
        else out.aggregates.push({ table: e.count[0].var })
    }
    walk(expr)
    return out
}

function num(v: unknown): number {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0
    return v === true ? 1 : 0
}

function rowsOf(v: unknown): Record<string, unknown>[] {
    if (!Array.isArray(v)) return []
    return v.filter(
        (r): r is Record<string, unknown> =>
            typeof r === 'object' && r !== null && !Array.isArray(r)
    )
}

/**
 * Rounds to a whole number, half away from zero; the report view uses this
 * one too. A fraction rounds up when
 * floor(|value| * (1 + EPSILON) + 0.5) is above floor(|value|), because a
 * decimal half is often stored a little under it (1.005 * 100 is
 * 100.49999999999999, and 5 * 1.001 * 100 is 500.4999999999999, 2 ulp under).
 * So a fraction 1 ulp of |value| under one half rounds up at every magnitude,
 * and about 2 ulp under often does. As the ulp grows with |value|, so does
 * the fraction that rounds up: at 1.2e14 (ulp 0.015625) 0.484375 does, and
 * from 2^50 0.25 does. No amount in cents of an ordinary book gets
 * there. A whole number is returned as it is, so whole cents stay exact up
 * to 2^53-1 (from 2^51 the nudge is 0.5 or more and would move it). The
 * nudge moves any other value by at most one step: 4503599627370494.5 is
 * 4503599627370495 and not 496. Keeps Infinity and NaN; a negative value
 * that rounds to 0 gives -0.
 */
export function roundHalfAwayToWhole(value: number): number {
    const a = Math.abs(value)
    const whole = Math.floor(a)
    const f = a - whole
    const roundsUp = f > 0 && (f >= 0.5 || Math.floor(a * (1 + Number.EPSILON) + 0.5) > whole)
    const r = roundsUp ? whole + 1 : whole
    return value < 0 ? -r : r
}

/**
 * Rounds half away from zero at `decimals` places with the rule of
 * roundHalfAwayToWhole, so 1.005 at 2
 * decimals is 1.01. Never returns -0. A value that is not finite, or overflows
 * when scaled, becomes 0: every computed value passes through here, and
 * Infinity or NaN cannot be stored as JSON.
 */
export function roundHalfAway(x: number, decimals: number): number {
    if (!Number.isFinite(x)) return 0
    const p = 10 ** decimals
    const r = roundHalfAwayToWhole(Math.abs(x) * p) / p
    if (r === 0 || !Number.isFinite(r)) return 0
    return x < 0 ? -r : r
}

export function evalCompute(expr: ComputeExpr, scope: Record<string, unknown>): number {
    if (typeof expr === 'number') return expr
    if ('var' in expr) return num(scope[expr.var])
    if ('add' in expr) return expr.add.reduce<number>((s, e) => s + evalCompute(e, scope), 0)
    if ('sub' in expr) return evalCompute(expr.sub[0], scope) - evalCompute(expr.sub[1], scope)
    if ('mul' in expr) return expr.mul.reduce<number>((p, e) => p * evalCompute(e, scope), 1)
    if ('div' in expr) {
        const d = evalCompute(expr.div[1], scope)
        return d === 0 ? 0 : evalCompute(expr.div[0], scope) / d
    }
    if ('round' in expr) return roundHalfAway(evalCompute(expr.round[0], scope), expr.round[1])
    // Not spread into the call: a formula can have more values than a call takes arguments
    if ('min' in expr)
        return expr.min.reduce<number>((m, e) => Math.min(m, evalCompute(e, scope)), Infinity)
    if ('max' in expr)
        return expr.max.reduce<number>((m, e) => Math.max(m, evalCompute(e, scope)), -Infinity)
    if ('sumOf' in expr) {
        const column = expr.sumOf[1]
        return rowsOf(scope[expr.sumOf[0].var]).reduce((s, r) => s + num(r[column]), 0)
    }
    return rowsOf(scope[expr.count[0].var]).length
}

/**
 * Orders nodes so each follows everything it depends on. Dependencies that are
 * not nodes (plain fields) are ignored. When no order exists, returns the keys
 * on one cycle, closed (`['a', 'b', 'a']`).
 */
export function orderNodes(deps: Map<string, string[]>): { order: string[] } | { cycle: string[] } {
    const order: string[] = []
    const state = new Map<string, 'visiting' | 'done'>()
    // A stack of its own: a chain of formulas can be longer than the call stack is deep
    const stack: { key: string; next: number }[] = []
    const enter = (key: string) => {
        state.set(key, 'visiting')
        stack.push({ key, next: 0 })
    }
    for (const start of [...deps.keys()].sort()) {
        if (!state.has(start)) enter(start)
        for (let top = stack.at(-1); top; top = stack.at(-1)) {
            const dependency = deps.get(top.key)?.[top.next++]
            if (dependency === undefined) {
                stack.pop()
                state.set(top.key, 'done')
                order.push(top.key)
            } else if (state.get(dependency) === 'visiting') {
                const keys = stack.map(frame => frame.key)
                return { cycle: [...keys.slice(keys.indexOf(dependency)), dependency] }
            } else if (deps.has(dependency) && !state.has(dependency)) enter(dependency)
        }
    }
    return { order }
}
