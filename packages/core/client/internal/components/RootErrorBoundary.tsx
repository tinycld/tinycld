import { canRollBack, noteFirstCommit } from '@tinycld/core/client/internal/lib/launch-rollback'
import { isOtherPage, type PageState } from '@tinycld/core/client/internal/lib/lost-page-state'
import { type ErrorBoundaryProps, handleSkewError, isChunkLoadError } from 'one'
import { Component, type ComponentType, type ReactNode } from 'react'
import { Platform } from 'react-native'

interface Props {
    children: ReactNode
    /** What shows in the place of the children. It reports the error. */
    view: ComponentType<ErrorBoundaryProps>
    /** The state of the root navigator, for children that show its page: they get another try when another page opens. */
    page?: PageState
}

interface State {
    error: Error | null
    /** `page` of the render that threw. */
    pageAtError: PageState | null
}

const NO_ERROR: State = { error: null, pageAtError: null }

/**
 * Shows `view` in the place of its children when one of them throws while it renders: the frame, the sign-in gate, the
 * records. For the root layout: One uses no `ErrorBoundary` export there, and its own view shows the raw error, reports
 * nothing and has no button on native.
 *
 * An error of `Providers` is above it. That one still goes to the view of One with no report, and the user of a native
 * app must then start the app again.
 */
export class RootErrorBoundary extends Component<Props, State> {
    state: State = NO_ERROR

    static getDerivedStateFromError(error: unknown): State {
        return {
            error: error instanceof Error ? error : new Error(String(error)),
            pageAtError: null,
        }
    }

    // React also calls it after `getDerivedStateFromError`, which has no props
    static getDerivedStateFromProps({ page }: Props, { error, pageAtError }: State) {
        if (error === null || page === undefined) return null
        if (pageAtError === null) return { pageAtError: page }
        return isOtherPage(pageAtError, page) ? NO_ERROR : null
    }

    componentDidMount(): void {
        noteFirstCommit()
    }

    componentDidCatch(error: unknown): void {
        // One does this in each boundary of its own: a file of the old version is gone from the server
        if (Platform.OS === 'web' && isChunkLoadError(error)) handleSkewError()
    }

    retry = () => new Promise<void>(resolve => this.setState(NO_ERROR, resolve))

    render() {
        const { error } = this.state
        const { children, view: View } = this.props
        if (error === null) return children
        // To show it here would commit the root, and One would keep the bad update
        if (canRollBack()) throw error
        return <View error={error} retry={this.retry} />
    }
}
