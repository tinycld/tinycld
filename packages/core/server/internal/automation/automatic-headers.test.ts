import { automaticHeaders } from '@tinycld/core/server/internal/automation/automatic-headers'
import { expect, test } from 'vitest'

test('a mail of a rule says that no person wrote it, and which server sent it', () => {
    expect(automaticHeaders('cloud.example.test')).toEqual({
        'Auto-Submitted': 'auto-generated',
        'X-TinyCld-Loop': 'cloud.example.test',
    })
})
