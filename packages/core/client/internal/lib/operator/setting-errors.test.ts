import { SETTING_ERRORS } from '@ferrobase/client/operator'
import {
    isStateRefusal,
    settingErrorText,
} from '@tinycld/core/client/internal/lib/operator/setting-errors'
import { describe, expect, test } from 'vitest'

const SERVER = 'the server says a thing'
const textOf = (code: string, message = SERVER) => settingErrorText({ code, message })

test.each([...SETTING_ERRORS])('the code %s has a text of the app', code => {
    expect(textOf(code)).toMatch(/\.$/)
    expect(textOf(code)).not.toContain(SERVER)
})

test('a value that needs another setting has its own text', () => {
    const message = 'the setting backup.schedule does not pass its check: x needs_other_key'
    expect(textOf('invalid_value', message)).toBe(
        'This value needs another setting first. Set that one, then save again.'
    )
    expect(textOf('invalid_value')).toBe('The server does not accept this value.')
})

test('another code has no text here', () => {
    expect(textOf('offline')).toBeUndefined()
})

describe('a refusal that the state of the setting tells', () => {
    const DEPLOYMENT = 'The configuration of the server sets this value. Change it there.'
    const FIXED = 'This setting cannot be changed in the app.'

    test.each([
        ['set_by_deployment', DEPLOYMENT],
        ['settings_supervised', FIXED],
        ['setting_not_writable', FIXED],
        ['shard_level_key', FIXED],
    ])('%s has the text of the state, and the settings are read again', (code, text) => {
        expect(textOf(code)).toBe(text)
        expect(isStateRefusal(code)).toBe(true)
    })

    test('another refusal does not read them again', () => {
        expect(isStateRefusal('invalid_value')).toBe(false)
    })
})
