import type { LoadedSetupStep } from '@tinycld/core/client/internal/lib/setup/use-setup-steps'
import { useStepAnswersStore } from '@tinycld/core/client/internal/lib/stores/step-answers-store'
import { log } from '@tinycld/core/client/lib/logger'
import { Component, type ReactNode, useLayoutEffect } from 'react'

/**
 * Runs the hooks of each step. Each step has a component of its own, beside the page and not around it: a step that comes
 * late, or that throws, then changes nothing in the open step.
 */
export function StepProbes({ steps }: { steps: readonly LoadedSetupStep[] }) {
    return steps.map(step => (
        <ProbeBoundary key={step.id} step={step}>
            <StepProbe step={step} />
        </ProbeBoundary>
    ))
}

function StepProbe({ step }: { step: LoadedSetupStep }) {
    const { id, useIsStepDone, useIsStepVisible } = step
    const isDone = useIsStepDone()
    const isVisible = useIsStepVisible()
    const publish = useStepAnswersStore(s => s.publish)
    // The answers come from the hooks of another component, so no render of the frame can compute them
    useLayoutEffect(() => publish(id, { isDone, isVisible }), [publish, id, isDone, isVisible])
    return null
}

interface BoundaryProps {
    step: LoadedSetupStep
    children: ReactNode
}

/** A step whose hook throws does not show, and the setup goes on with the others. */
class ProbeBoundary extends Component<BoundaryProps, { hasFailed: boolean }> {
    state = { hasFailed: false }

    static getDerivedStateFromError() {
        return { hasFailed: true }
    }

    componentDidCatch(error: unknown): void {
        const { id, package: name } = this.props.step
        log.error('core.setup', error, { step: id, package: name })
        useStepAnswersStore.getState().publish(id, { isVisible: false, isDone: null })
    }

    componentWillUnmount(): void {
        useStepAnswersStore.getState().forget(this.props.step.id)
    }

    render() {
        return this.state.hasFailed ? null : this.props.children
    }
}
