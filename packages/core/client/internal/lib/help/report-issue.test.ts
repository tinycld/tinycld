import { buildIssueUrl, type Issue } from '@tinycld/core/client/internal/lib/help/report-issue'
import { describe, expect, it } from 'vitest'

const ISSUE: Issue = {
    address: { url: 'https://example.com/shop' },
    name: 'shop',
    version: '0.1.0',
    coreVersion: '1.2.0',
    build: 'abc1234',
    platform: 'web',
}

function partsOf(issue: Issue) {
    const { origin, pathname, searchParams } = new URL(buildIssueUrl(issue))
    return { page: origin + pathname, params: searchParams }
}

describe('buildIssueUrl', () => {
    it('opens a new issue with the name of the package in its title', () => {
        const { page, params } = partsOf(ISSUE)
        expect(page).toBe('https://example.com/shop/issues/new')
        expect(params.get('title')).toBe('[shop] ')
        expect(params.get('template')).toBeNull()
    })

    it('tells the versions, the build and the platform', () => {
        const lines = partsOf(ISSUE).params.get('body')?.split('\n')
        expect(lines).toEqual(
            expect.arrayContaining([
                '- **Package:** shop 0.1.0',
                '- **Core:** 1.2.0',
                '- **Build:** abc1234',
                '- **Platform:** web',
            ])
        )
    })

    it('has no line for the build when the app has none', () => {
        expect(partsOf({ ...ISSUE, build: null }).params.get('body')).not.toContain('Build')
    })

    it('takes an address that ends with slashes', () => {
        const address = { url: 'https://example.com/shop//' }
        expect(partsOf({ ...ISSUE, address }).page).toBe('https://example.com/shop/issues/new')
    })

    it('names the template of the repository', () => {
        const address = { ...ISSUE.address, template: 'bug.yml' }
        expect(partsOf({ ...ISSUE, address }).params.get('template')).toBe('bug.yml')
    })
})
