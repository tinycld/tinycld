import { ERROR_REPORT_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/error-report-fields'
import { serverFormSchema } from '@tinycld/core/client/internal/lib/operator/server-form'
import { describe, expect, test } from 'vitest'

const issuesOf = (values: Record<string, string>) =>
    serverFormSchema(ERROR_REPORT_FIELDS, {})
        .safeParse(values)
        .error?.issues.map(({ path }) => path[0]) ?? []

describe('the inputs of error reports', () => {
    test('take no value, and a DSN with a name of an environment', () => {
        expect(issuesOf({ dsn: '', environment: '' })).toEqual([])
        const good = { dsn: 'https://abc@o1.ingest.sentry.io/42', environment: 'staging' }
        expect(issuesOf(good)).toEqual([])
    })

    test.each([
        'sentry.io/42',
        'https://o1.ingest.sentry.io/42',
        'https://abc@o1.ingest.sentry.io',
        'ftp://abc@example.org/1',
    ])('refuse the DSN %s', dsn => {
        expect(issuesOf({ dsn, environment: '' })).toEqual(['dsn'])
    })

    test('refuse a name of an environment with a space', () => {
        expect(issuesOf({ dsn: '', environment: 'my server' })).toEqual(['environment'])
    })
})
