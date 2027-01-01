import { AppPages } from '@tinycld/core/client/internal/components/pages/AppPages'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** The pages of the app and of each package. The root navigator has the sign-in, the records and the frame around them. */
export default function AppLayout() {
    return <AppPages />
}
