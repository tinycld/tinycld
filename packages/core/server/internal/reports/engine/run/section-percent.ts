import { ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { roundHalfAway } from '@tinycld/core/shared/internal/lib/forms/expression'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

/** Two whole numbers. No step uses a real number, so a half is exact. */
function percentOfWhole(part: number, whole: number, scale: number): number {
    const a = BigInt(Math.abs(part)) * 100n * 10n ** BigInt(scale)
    const b = BigInt(Math.abs(whole))
    const rounded = Number(a / b + (2n * (a % b) >= b ? 1n : 0n)) / 10 ** scale
    if (rounded === 0) return 0
    return part < 0 === whole < 0 ? rounded : -rounded
}

/** `part` as a percent of the total of a section, as `percent` of `sql/numbers` gives it. A share of nothing is null. */
export function percentOfSection(part: CellValue, whole: CellValue, scale: number): number | null {
    if (typeof part !== 'number' || typeof whole !== 'number' || whole === 0) return null
    const areWhole = Number.isInteger(part) && Number.isInteger(whole)
    const share = areWhole
        ? percentOfWhole(part, whole, scale)
        : roundHalfAway((part * 100) / whole, scale)
    // A statement gives a whole number here, and one of this size is refused in each other column too
    if (scale === 0 && !Number.isSafeInteger(share)) {
        throw new ReadFailure('amount_too_large', 'a percent of a section')
    }
    return share
}
