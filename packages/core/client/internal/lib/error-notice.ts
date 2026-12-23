import { log } from '@tinycld/core/client/lib/logger'

/** A failure that no form shows, for a message on the screen. */
export interface ErrorNotice {
    title: string
    body: string
    /** What the user was doing, for the logs. */
    operation: string
    /** A button in the message, for what the user can do about it. */
    action?: { label: string; onPress: () => void }
}

/** The title for a refusal that comes after the user left its form. */
export const LEFT_FORM_TITLE = 'Something went wrong in the form you left'

const listeners = new Set<(notice: ErrorNotice) => void>()

/** Calls `listener` for each failure that the user must see. The part of the shell that shows messages uses it. */
export function onErrorNotice(listener: (notice: ErrorNotice) => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export function showErrorNotice(notice: ErrorNotice): void {
    if (listeners.size === 0) {
        const { operation, title } = notice
        log.warn('core.error-notice', 'no part of the app shows this failure', { operation, title })
    }
    for (const listener of [...listeners]) listener(notice)
}
