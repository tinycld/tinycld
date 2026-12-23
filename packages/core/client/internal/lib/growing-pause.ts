/** The pause after the first failed try. Each further one doubles it, up to the limit. */
export const FIRST_PAUSE_MS = 3_000
const LONGEST_PAUSE_MS = 30_000

/** The pauses between the tries to reach a server. */
export function createGrowingPause() {
    let next = FIRST_PAUSE_MS
    return {
        take(): number {
            const pause = next
            next = Math.min(next * 2, LONGEST_PAUSE_MS)
            return pause
        },
        reset(): void {
            next = FIRST_PAUSE_MS
        },
    }
}
