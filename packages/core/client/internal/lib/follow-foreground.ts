/** React Query itself follows the visibility of a web page, so only native has work here. */
export function followForeground(): () => void {
    return () => {}
}
