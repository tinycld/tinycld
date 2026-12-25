import type { PackageTerms } from '@tinycld/core/shared/lib/terms'

export default {
    version: '1',
    body: [
        '# Terms Stub terms and conditions',
        'You agree to feed the stub once a day.',
        '1. The stub is a test fixture.\n2. It does nothing else.',
    ].join('\n\n'),
} satisfies PackageTerms
