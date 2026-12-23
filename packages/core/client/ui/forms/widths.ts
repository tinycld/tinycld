import type { FieldWidth } from '@tinycld/core/shared/lib/forms/definition'

/**
 * Below this measured container width a field with a `narrowWidth` uses it
 * exactly. A field without one collapses: quarter becomes half; half, third
 * and full become full; auto (its content's width) stays auto. At or above
 * it, or while the container is unmeasured (0), every field keeps `width`.
 */
export const NARROW_BELOW = 640

export function effectiveWidth(
    width: FieldWidth,
    containerWidth: number,
    narrowWidth?: FieldWidth
): FieldWidth {
    if (containerWidth === 0 || containerWidth >= NARROW_BELOW) return width
    if (narrowWidth) return narrowWidth
    if (width === 'auto') return 'auto'
    if (width === 'quarter') return 'half'
    return 'full'
}

// Widths, never basis-* classes. A cell first renders unmeasured (its wide width)
// and narrows once the container is measured, and React Native does not apply a
// changed flex-basis to a view that is already laid out: a phone kept the desktop
// rows. A changed width is applied. The cells do not grow or shrink, so on web a
// width sizes them as the basis did.
const CLASSES: Record<FieldWidth, string> = {
    full: 'w-full',
    half: 'w-1/2',
    third: 'w-1/3',
    quarter: 'w-1/4',
    // Sized by its content, never past the row: content wider than the form wraps inside the cell.
    auto: 'w-auto max-w-full',
}

export function widthClass(width: FieldWidth): string {
    return CLASSES[width]
}
