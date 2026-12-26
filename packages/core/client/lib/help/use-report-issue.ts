import { versionText } from '@tinycld/core/client/internal/lib/build-text'
import { openIssue } from '@tinycld/core/client/internal/lib/help/report-issue'
import { useIssueAddress } from '@tinycld/core/client/internal/lib/help/use-issue-address'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { Platform } from 'react-native'

/**
 * A handler that opens the page for a new issue of the package `name`, with the versions filled in. It is null for a
 * package that `usePackages` does not give: one that is not installed, or one that has only slots or entries of slots.
 * The package gives the address of its repository in the slot `core.issueAddress`.
 */
export function useReportIssue(name: string): (() => void) | null {
    const packages = usePackages()
    // Before the press: a browser can block a window that opens after a wait
    const address = useIssueAddress(name)
    if (!packages.some(entry => entry.name === name)) return null
    return () =>
        openIssue({
            address,
            name,
            version: versionText(name),
            coreVersion: versionText('core'),
            build: runningBuild,
            platform: Platform.OS,
        })
}
