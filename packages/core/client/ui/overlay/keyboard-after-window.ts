/** A browser has one window for the page and its layers, so a field there needs no second request. */
export function askForKeyboardAfterWindow(): () => void {
    return () => {}
}
