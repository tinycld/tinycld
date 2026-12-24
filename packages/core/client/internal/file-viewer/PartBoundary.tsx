import { log } from '@tinycld/core/client/lib/logger'
import { Component, type ReactNode } from 'react'

interface PartBoundaryProps {
    /** The part of a package, for the report. */
    part: string
    /** What shows in the place of a part that failed. */
    fallback: ReactNode
    children: ReactNode
}

/** Holds a part that a package gives. When it does not load or throws, the preview around it stays. */
export class PartBoundary extends Component<PartBoundaryProps, { hasFailed: boolean }> {
    state = { hasFailed: false }

    static getDerivedStateFromError() {
        return { hasFailed: true }
    }

    componentDidCatch(error: unknown): void {
        log.error('core.preview', error, { part: this.props.part })
    }

    render() {
        return this.state.hasFailed ? this.props.fallback : this.props.children
    }
}
