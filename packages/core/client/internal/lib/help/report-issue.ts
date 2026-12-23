import type { IssueAddress } from '@tinycld/core/client/lib/help/types'
import { log } from '@tinycld/core/client/lib/logger'
import { Linking } from 'react-native'

/** For a package that gives no entry to the slot `core.issueAddress`. */
export const CORE_ISSUE_ADDRESS: IssueAddress = { url: 'https://github.com/tinycld/tinycld' }

export interface Issue {
    address: IssueAddress
    /** The name of the package. */
    name: string
    version: string
    coreVersion: string
    /** Null when the app has none, as in development. */
    build: string | null
    platform: string
}

function bodyOf({ name, version, coreVersion, build, platform }: Issue): string {
    const buildLine = build === null ? [] : [`- **Build:** ${build}`]
    return [
        '<!-- Describe the issue below. The app filled in these lines. -->',
        '',
        `- **Package:** ${name} ${version}`,
        `- **Core:** ${coreVersion}`,
        ...buildLine,
        `- **Platform:** ${platform}`,
        '',
        '---',
        '',
        '',
    ].join('\n')
}

/** The page of the repository for a new issue, with the title and the text filled in. */
export function buildIssueUrl(issue: Issue): string {
    const { url, template } = issue.address
    const params = new URLSearchParams({ title: `[${issue.name}] `, body: bodyOf(issue) })
    if (template !== undefined) params.set('template', template)
    return `${url.replace(/\/+$/, '')}/issues/new?${params}`
}

export function openIssue(issue: Issue): void {
    Linking.openURL(buildIssueUrl(issue)).catch(error =>
        log.error('core.help.open-issue', error, { package: issue.name })
    )
}
