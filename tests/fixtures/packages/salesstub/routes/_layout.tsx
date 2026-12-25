import { PageStack } from '@tinycld/core/client/components/PageStack'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A stack, so a record that a report opens leaves the screens below it mounted, with their typed text. */
export default function SalesStubLayout() {
    return <PageStack />
}
