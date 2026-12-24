/** The color of the icon and of the action of a message, on `surface-secondary`. */
export const TOAST_COLORS = {
    // Not `accent`, which is a fill: in light mode it is almost the color of the card
    info: 'accent-foreground',
    success: 'primary',
    warning: 'warning',
    error: 'danger',
} as const
