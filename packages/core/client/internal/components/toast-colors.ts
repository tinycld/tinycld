/** The color of the icon of a message, on `surface-secondary`. */
export const TOAST_ICON_COLORS = {
    // Not `accent`, which is a fill: in light mode it is almost the color of the card
    info: 'accent-foreground',
    // Darker than `success` and `warning` in light mode, which have too little contrast there
    success: 'success-soft-foreground',
    warning: 'warning-soft-foreground',
    error: 'danger',
} as const

/** The same for each kind: some colors of the icons have too little contrast for text. */
export const TOAST_ACTION_COLOR = 'link'
