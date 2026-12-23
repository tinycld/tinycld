import { openIssue } from '@tinycld/core/client/internal/lib/help/report-issue'
import { useIssueAddress } from '@tinycld/core/client/internal/lib/help/use-issue-address'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { Platform } from 'react-native'

/**
 * A handler that opens the page for a new issue of the package `name`, with the versions filled in, or null when the
 * package is not installed. The package gives the address of its repository in the slot `core.issueAddress`.
 */
export function useReportIssue(name: string): (() => void) | null {
    const packages = usePackages()
    // Before the press: a browser can block a window that opens after a wait
    const address = useIssueAddress(name)
    const version = packages.find(entry => entry.name === name)?.version
    if (version === undefined) return null
    const coreVersion = packages.find(entry => entry.name === 'core')?.version ?? 'unknown'
    const platform = Platform.OS
    return () => openIssue({ address, name, version, coreVersion, build: runningBuild, platform })
}
