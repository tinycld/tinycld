import { One } from 'one'

let hasCommitted = false

/**
 * True while the app runs a new update that has not drawn anything. An error of the first render must then reach One,
 * which starts the version before. One has the same rule, but it does not export it.
 */
export const canRollBack = (): boolean =>
    One.Updates.isEnabled && !One.Updates.isEmbeddedLaunch && !hasCommitted

/** For the root layout, after its first commit: One counts the update as good from then on. */
export function noteFirstCommit(): void {
    hasCommitted = true
}
