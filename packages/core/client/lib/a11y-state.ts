import type { AccessibilityProps } from 'react-native'

// The accessibility props of a control that has a state, for native and web.
//
// React Native reads `accessibilityState`, but react-native-web does not map
// it to ARIA: a `role="radio"` with only `accessibilityState={{ checked }}`
// reaches the browser with no aria-checked, so a screen reader (and a
// Playwright `getByRole(..., { checked })`) calls every option unchecked.
// Each helper sets both the native state and the ARIA attribute, so a control
// spreads one of them and has the state on every platform:
//
//     <Pressable {...choiceA11y('radio', isSelected, disabled)} … />
//
// biome-plugins/a11y-state-on-web.grit flags a radio, checkbox or switch role
// written without aria-checked, and a selected state without its ARIA twin.

export type ChoiceRole = 'radio' | 'checkbox' | 'switch'

/** A radio, checkbox or switch: role, checked state, and aria-checked. */
export function choiceA11y(
    role: ChoiceRole,
    checked: boolean | 'mixed',
    disabled?: boolean
): AccessibilityProps {
    return {
        accessibilityRole: role,
        accessibilityState: { checked, disabled },
        'aria-checked': checked,
        'aria-disabled': disabled,
    }
}

/** A tab, a row or an option that is the selected one of a set: aria-selected. */
export function selectedA11y(selected: boolean, disabled?: boolean): AccessibilityProps {
    return {
        accessibilityState: { selected, disabled },
        'aria-selected': selected,
        'aria-disabled': disabled,
    }
}

/**
 * An input that can be wrong: aria-invalid on web, and the ids of the texts that show for it now (`describedBy`), such
 * as its error. A note can show with no error. React Native has no such state, so on native only the text itself is
 * spoken, by `FieldError` or the note.
 */
export function invalidA11y(isInvalid: boolean, textIds: string | undefined) {
    return {
        ...(isInvalid ? { 'aria-invalid': true } : {}),
        ...(textIds ? { 'aria-describedby': textIds } : {}),
    }
}

/** The ids of all the texts that a screen reader says for one input, such as an error and a note. */
export function describedBy(...ids: (string | undefined)[]): string | undefined {
    return ids.filter(id => id !== undefined).join(' ') || undefined
}

/** A group of controls that is one field, such as a list of checkboxes. The rest is as in `invalidA11y`. */
export function groupA11y(
    label: string | undefined,
    isInvalid: boolean,
    textIds: string | undefined
) {
    return {
        role: 'group' as const,
        accessibilityLabel: label,
        ...invalidA11y(isInvalid, textIds),
    }
}

/**
 * A toggle button that is on or off (Bold, Watch, a filter chip): aria-pressed
 * on web. React Native has no pressed state, so native keeps `selected`.
 */
export function pressedA11y(
    pressed: boolean,
    disabled?: boolean
): AccessibilityProps & { 'aria-pressed': boolean } {
    return {
        accessibilityState: { selected: pressed, disabled },
        'aria-pressed': pressed,
        'aria-disabled': disabled,
    }
}
