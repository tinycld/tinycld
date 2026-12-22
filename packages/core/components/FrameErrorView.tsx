import { AppErrorBoundary } from '@tinycld/core/components/AppErrorBoundary'
import { lostPageState } from '@tinycld/core/lib/lost-page-state'
import { type ErrorBoundaryProps, Navigator } from 'one'
import { useState } from 'react'

/** `AppErrorBoundary` in the place of the frame. Its retry opens the same page, with its params. Inside `Navigator`. */
export function FrameErrorView({ error, retry }: ErrorBoundaryProps) {
    const { state, navigation } = Navigator.useContext()
    // The first render is before the navigators of the frame clear their state
    const [atError] = useState(state)

    const retryPage = () => {
        const lost = lostPageState(atError, state)
        if (lost !== null) navigation.reset(lost)
        return retry()
    }
    return <AppErrorBoundary error={error} retry={retryPage} />
}
