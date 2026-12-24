import { PageStack } from '@tinycld/core/client/components/PageStack'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A navigator below the one of the package: the editor in it leaves for a page of the navigator above. */
export default function ShortcutStubGuardLayout() {
    return <PageStack />
}
