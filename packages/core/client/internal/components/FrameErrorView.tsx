import { AppErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'
import { isOtherPage, lostPageState } from '@tinycld/core/client/internal/lib/lost-page-state'
import { type ErrorBoundaryProps, Navigator } from 'one'
import { useState } from 'react'

/** `AppErrorBoundary` in the place of the frame. Its retry opens the same page, with its params. Inside `Navigator`. */
export function FrameErrorView({ error, retry }: ErrorBoundaryProps) {
    const { state, navigation } = Navigator.useContext()
    // The first render is before the navigators of the frame clear their state
    const [atError, setAtError] = useState(state)
    // Another page opened and also threw: this view stayed, and the state is again from before the frame clears it
    if (isOtherPage(atError, state)) setAtError(state)

    const retryPage = () => {
        const lost = lostPageState(atError, state)
        if (lost !== null) navigation.reset(lost)
        return retry()
    }
    return <AppErrorBoundary error={error} retry={retryPage} />
}
