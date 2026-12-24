import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** The row of `core/settings` that says how far the setup is. There is none until the first action. */
export const SETUP_WIZARD = { app: 'core', name: 'setup.wizard' } as const

const wizardStateSchema = z.object({
    startedAt: z.string(),
    acknowledged: z.array(z.string()),
    skipped: z.array(z.string()),
    completedAt: z.string().optional(),
})

/** How far the setup is: the value of the row `SETUP_WIZARD`. */
export type WizardState = z.infer<typeof wizardStateSchema>

/** Null for a value that is no state. */
export function parseWizardState(value: unknown): WizardState | null {
    return wizardStateSchema.safeParse(value).data ?? null
}

/**
 * The value that the server stores in place of `next`. A tab writes the whole state, so of two tabs that write at the
 * same time, the last one does not know what the first one wrote. What no action removes stays: the first end of the
 * setup, and the acknowledged steps. `skipped` is as it was sent, because Continue removes a step from it, and a join
 * would put the step back.
 */
export function keepProgress(old: unknown, next: unknown): unknown {
    const before = parseWizardState(old)
    if (before === null) return next
    const after = parseWizardState(next)
    if (after === null) return before.completedAt === undefined ? next : before
    const completedAt = before.completedAt ?? after.completedAt
    return {
        ...after,
        acknowledged: [...new Set([...before.acknowledged, ...after.acknowledged])],
        ...(completedAt !== undefined && { completedAt }),
    }
}
