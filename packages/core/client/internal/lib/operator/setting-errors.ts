// The texts for a refused write of a setting of the server. The message of the server names keys and codes, so a user
// sees none of it.
import {
    DEPLOYMENT_TEXT,
    FIXED_TEXT,
} from '@tinycld/core/client/internal/lib/operator/setting-state'

export const NECESSARY_TEXT = 'This value is necessary for another setting.'

/** Refusals that the state of the setting tells: the screen shows the same text, and reads the settings again. */
const STATE_TEXTS: Readonly<Record<string, string>> = {
    set_by_deployment: DEPLOYMENT_TEXT,
    settings_supervised: FIXED_TEXT,
    setting_not_writable: FIXED_TEXT,
    shard_level_key: FIXED_TEXT,
}

/** A text for each code of `SETTING_ERRORS`, and for a user who lost the right. */
export const SETTING_TEXTS: Readonly<Record<string, string>> = {
    ...STATE_TEXTS,
    unknown_setting: 'This server does not have this setting.',
    package_ops_supervised: 'Apps cannot be changed in the app.',
    invalid_value: 'The server does not accept this value.',
    forbidden: 'You are not allowed to change this.',
}

export const isStateRefusal = (code: string): boolean => Object.hasOwn(STATE_TEXTS, code)

/** Undefined for another error, which the caller shows as each other one. */
export function settingErrorText({
    code,
    message,
}: {
    code: string
    message: string
}): string | undefined {
    // The server has no field for this reason: it is the last word of its message. The key that
    // the message names is the one that is absent
    if (code === 'invalid_value' && message.endsWith(' needs_other_key')) return NECESSARY_TEXT
    return SETTING_TEXTS[code]
}
