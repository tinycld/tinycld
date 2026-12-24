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
