import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** `https://<key>@<host>/<project>`. */
const DSN = /^https?:\/\/[^\s/@]+@[^\s/@]+\/(?:[^\s?#]*\/)?\d+$/
const ENVIRONMENT = /^[^\s/]{1,64}$/

const optional = (rule: RegExp, message: string) =>
    z.string().refine(value => value.trim() === '' || rule.test(value.trim()), message)

export const ERROR_REPORT_FIELDS: readonly ServerField[] = [
    {
        name: 'dsn',
        key: 'pkg.core.sentryDsn',
        label: 'Sentry DSN',
        hint: 'With no value, the app sends no error reports.',
        kind: 'text',
        rule: optional(DSN, 'Write the DSN as Sentry shows it, such as https://key@host/1.'),
    },
    {
        name: 'environment',
        key: 'pkg.core.environment',
        label: 'Environment',
        hint: 'The name that each report has. With no value: production',
        kind: 'text',
        rule: optional(ENVIRONMENT, 'Write a name of 64 characters or less, with no space or “/”.'),
    },
]
