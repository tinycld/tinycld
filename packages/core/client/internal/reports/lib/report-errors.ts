import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    errorToString,
    isCancelled,
    isSessionEnd,
    logFailure,
} from '@tinycld/core/client/lib/errors'

/** The `onError` of a write of the reports that no form shows: the message has the text of the server. */
export const showReportError = (operation: string, title: string) => (error: unknown) => {
    if (isCancelled(error) || isSessionEnd(error)) return
    logFailure(operation, error)
    showErrorNotice({ title, body: errorToString(error), operation })
}
