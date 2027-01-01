// What the administrators hear about an automatic update of apps, from the payload of the job of `upgrades.resultJob`.
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** A later server can add a state, a code or a way back, so each is a plain text. */
const resultSchema = z.object({
    runId: z.string().min(1),
    state: z.string(),
    code: z.string().nullable(),
    packages: z.array(z.object({ name: z.string(), from: z.string(), to: z.string() })),
    wayBack: z.object({ kind: z.string() }).nullable(),
})

export type UpgradeResult = z.infer<typeof resultSchema>

/**
 * The server does not record the set of versions when an attempt fails before its upgrade starts, unless the refusal is
 * of the set itself, so the next window tries again. These pass with no act of a person, so they make no notice. Other
 * codes are also tried again, but can fail in each window until somebody looks, so they make one.
 *
 * It holds only with no way back: after the upgrade started, the set is recorded as failed, whatever the code.
 */
const PASSES_BY_ITSELF = new Set([
    'npm_unreachable',
    'window_closed',
    'set_changed',
    'not_enough_memory',
])

const WAY_BACK: Readonly<Record<string, string>> = {
    notNeeded: 'The old versions stay in use. The server does not try these versions again.',
    downgraded: 'The server went back to the old versions.',
    manual: 'The server could not go back to the old versions. Somebody must look at the server.',
    notRun: 'The new versions are in use, and the update had an error. Somebody must look at the server.',
}

/** A stop of the server: it says `manual`, but no way back was tried. */
const STOPPED =
    'The server stopped during the update. Somebody must look at the server to see which versions are in use.'

function textOf({ state, code, wayBack }: UpgradeResult): string | undefined {
    if (state === 'interrupted') return STOPPED
    // A way back of a later server is still news
    if (wayBack !== null) return WAY_BACK[wayBack.kind] ?? 'The update had an error.'
    if (state !== 'failed' || PASSES_BY_ITSELF.has(code ?? '')) return undefined
    return 'The old versions stay in use.'
}

export const resultOf = (payload: unknown) => resultSchema.parse(payload)

/** The texts of the notice, or null when nobody has to hear of this update. It throws for another form of payload. */
export function upgradeNotice(payload: unknown): { title: string; body: string } | null {
    const result = resultOf(payload)
    const text = textOf(result)
    if (text === undefined) return null
    const apps = result.packages.map(({ name, from, to }) => `${name} ${from} → ${to}`)
    return {
        title: 'An automatic update of apps failed',
        body: apps.length === 0 ? text : `${text} Apps: ${apps.join(', ')}`,
    }
}
