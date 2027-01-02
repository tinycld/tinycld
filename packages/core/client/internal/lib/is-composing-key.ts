/**
 * What the `nativeEvent` of the key event of a `TextInput` tells. A phone gives only `key`. The other values are those of
 * a browser, so each read gives `undefined` on a phone.
 */
export interface PressedKey {
    key: string
    metaKey?: boolean
    ctrlKey?: boolean
    shiftKey?: boolean
    isComposing?: boolean
    keyCode?: number
}

/**
 * A key of an input method, such as the Enter that takes a word or the Escape that drops it, belongs to that method. Safari
 * ends the composition before it sends the key, and marks the key only with the code 229.
 */
export const isComposingKey = ({
    isComposing,
    keyCode,
}: {
    isComposing?: boolean
    keyCode?: number
}) => isComposing === true || keyCode === 229
