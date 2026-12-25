// What `core.formDeliveries` gives: the newest run of each destination of a web form for each submission.

/** `unmatched` is a run whose conditions did not match. `skipped` has an action that the server did not do. */
export type DeliveryState = 'delivered' | 'failed' | 'skipped' | 'running' | 'unmatched'

export interface DeliveryRun {
    submission: string
    rule: string
    firedAt: number
    state: DeliveryState
    error?: string | null
    results?: unknown
}
