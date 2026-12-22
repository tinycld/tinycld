import { canRollBack, noteFirstCommit } from '@tinycld/core/lib/launch-rollback'
import { type ErrorBoundaryProps, handleSkewError, isChunkLoadError } from 'one'
import { Component, type ComponentType, type ReactNode } from 'react'
import { Platform } from 'react-native'

interface Props {
    children: ReactNode
    /** What shows in the place of the children. It reports the error. */
    view: ComponentType<ErrorBoundaryProps>
}

interface State {
    error: Error | null
}

/**
 * Shows `view` in the place of its children when one of them throws while it renders: the frame, the sign-in gate, the
 * records. For the root layout: One uses no `ErrorBoundary` export there, and its own view shows the raw error, reports
 * nothing and has no button on native.
 *
 * An error of `Providers` is above it. That one still goes to the view of One with no report, and the user of a native
 * app must then start the app again.
 */
export class RootErrorBoundary extends Component<Props, State> {
    state: State = { error: null }

    static getDerivedStateFromError(error: unknown): State {
        return { error: error instanceof Error ? error : new Error(String(error)) }
    }

    componentDidMount(): void {
        noteFirstCommit()
    }

    componentDidCatch(error: unknown): void {
        // One does this in each boundary of its own: a file of the old version is gone from the server
        if (Platform.OS === 'web' && isChunkLoadError(error)) handleSkewError()
    }

    retry = () => new Promise<void>(resolve => this.setState({ error: null }, resolve))

    render() {
        const { error } = this.state
        const { children, view: View } = this.props
        if (error === null) return children
        // To show it here would commit the root, and One would keep the bad update
        if (canRollBack()) throw error
        return <View error={error} retry={this.retry} />
    }
}
