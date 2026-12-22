import { PageStack } from '@tinycld/core/components/PageStack'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/components/AppErrorBoundary'

/** The pages of the app itself. The root layout has the sign-in, the records and the frame around them. */
export default function AppLayout() {
    return <PageStack />
}
