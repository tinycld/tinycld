import { EmptyState } from '@tinycld/core/client/components/EmptyState'

/** `onRetry` for a load that the screen can start again. A live query loads again by itself. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry?: () => void }) {
    const action = onRetry ? { label: 'Try again', onPress: onRetry } : undefined
    return <EmptyState message={`The ${what} did not load.`} action={action} />
}
