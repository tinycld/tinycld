import type { PlaywrightTestConfig } from '@playwright/test'
// Internal: Playwright does not document `playwright/lib/util` and ships no
// types for it. We use its file matcher so that a named spec is selected by
// exactly the rules Playwright applies to testMatch and testIgnore. This file
// is the only importer, the version is pinned in core/package-versions.json,
// and tests/playwright-file-matcher.test.ts fails when an upgrade moves it.
import { createFileMatcher as playwrightCreateFileMatcher } from 'playwright/lib/util'

export type FilePatterns = NonNullable<PlaywrightTestConfig['testMatch']>

export const createFileMatcher: (patterns: FilePatterns) => (filePath: string) => boolean =
    playwrightCreateFileMatcher
