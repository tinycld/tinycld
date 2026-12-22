import { AppErrorBoundary } from '@tinycld/core/components/AppErrorBoundary'
import { handleSkewError, isChunkLoadError } from 'one'
import { Component, type ReactNode } from 'react'
import { Platform } from 'react-native'

interface State {
    error: Error | null
}

/**
 * Shows `AppErrorBoundary` in the place of the whole app when the frame, the sign-in gate or the records throw while
 * they render. For the root layout: One uses no `ErrorBoundary` export there, and its own view shows the raw error,
 * reports nothing and has no button on native.
 */
export class RootErrorBoundary extends Component<{ children: ReactNode }, State> {
    state: State = { error: null }

    static getDerivedStateFromError(error: unknown): State {
        return { error: error instanceof Error ? error : new Error(String(error)) }
    }

    componentDidCatch(error: unknown): void {
        // One does this in each boundary of its own: a file of the old version is gone from the server
        if (Platform.OS === 'web' && isChunkLoadError(error)) handleSkewError()
    }

    retry = () => new Promise<void>(resolve => this.setState({ error: null }, resolve))

    render() {
        const { error } = this.state
        if (error === null) return this.props.children
        return <AppErrorBoundary error={error} retry={this.retry} />
    }
}
