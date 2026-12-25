import { ReportFrame } from './ReportFrame'

interface HostFrameProps {
    title: string
    status: 'pending' | 'failed'
    onRetry: () => void
    onBack: () => void
    backLabel?: string
}

/** A report screen while core has no entry of the package of its source: it draws, runs and moves nothing. */
export function HostFrame({ status, onRetry, ...frame }: HostFrameProps) {
    const state = status === 'failed' ? 'host-failed' : 'loading'
    return <ReportFrame state={state} onRetry={onRetry} {...frame} />
}
