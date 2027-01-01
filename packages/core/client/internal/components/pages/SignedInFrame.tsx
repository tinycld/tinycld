import { SetupLayout } from '@tinycld/core/client/internal/components/setup/SetupLayout'
import { ThemeSync } from '@tinycld/core/client/internal/components/ThemeSync'
import { AuthGate } from '@tinycld/core/client/internal/components/workspace/AuthGate'
import { WorkspaceLayout } from '@tinycld/core/client/internal/components/workspace/WorkspaceLayout'
import { DataProvider } from '@tinycld/core/client/lib/data-context'
import type { ReactNode } from 'react'

interface Props {
    isSetupStep: boolean
    children: ReactNode
}

/** What is around a page that needs a user: the sign-in, the records and the frame. */
export function SignedInFrame({ isSetupStep, children }: Props) {
    const Frame = isSetupStep ? SetupLayout : WorkspaceLayout
    return (
        <AuthGate>
            <DataProvider>
                <ThemeSync />
                <Frame>{children}</Frame>
            </DataProvider>
        </AuthGate>
    )
}
