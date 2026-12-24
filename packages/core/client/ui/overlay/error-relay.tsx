import { Component, type ReactNode, useState } from 'react'

interface Thrown {
    error: unknown
}

interface Props {
    onError: (thrown: Thrown) => void
    children: ReactNode
}

class ErrorRelay extends Component<Props, { hasError: boolean }> {
    state = { hasError: false }

    static getDerivedStateFromError() {
        return { hasError: true }
    }

    componentDidCatch(error: unknown) {
        this.props.onError({ error })
    }

    render() {
        return this.state.hasError ? null : this.props.children
    }
}

/**
 * For a layer whose content renders at the root of the app and not where the layer is declared. No error boundary is
 * above that place, so an error in the content would end the whole app. This catches it, and throws it again in the
 * caller: the boundary around the layer gets it, as with a portal of the web.
 */
export function useErrorRelay() {
    const [thrown, setThrown] = useState<Thrown | null>(null)
    if (thrown !== null) throw thrown.error
    return (children: ReactNode) => <ErrorRelay onError={setThrown}>{children}</ErrorRelay>
}
