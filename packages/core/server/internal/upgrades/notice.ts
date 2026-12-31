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
 * The server tries these again in its next window with no act of a person, so they make no notice. Each other failure
 * stays until somebody changes something.
 */
const TRIED_AGAIN = new Set([
    'npm_unreachable',
    'window_closed',
    'set_changed',
    'not_enough_memory',
])

const WAY_BACK: Readonly<Record<string, string>> = {
    downgraded: 'The server went back to the old versions.',
    manual: 'The server could not go back to the old versions. Somebody must look at the server.',
    notRun: 'The new versions are in use, and the update had an error. Somebody must look at the server.',
}

const STATES: Readonly<Record<string, string>> = {
    failed: 'The old versions stay in use.',
    interrupted: 'The server stopped during the update.',
    done_with_errors: 'The update ended with an error.',
}

function textOf({ state, code, wayBack }: UpgradeResult): string | undefined {
    const back = WAY_BACK[wayBack?.kind ?? '']
    if (back !== undefined) return back
    return TRIED_AGAIN.has(code ?? '') ? undefined : STATES[state]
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
