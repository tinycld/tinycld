// Amounts are integer cents. JavaScript holds a number as float64, exact only up
// to 2^53-1, so a larger amount cannot be shown truthfully.
export const MAX_STORED_AMOUNT = Number.MAX_SAFE_INTEGER

export function groupDigits(magnitude: number): string {
    return String(magnitude).replace(/\B(?=(\d{3})+$)/g, ',')
}

const SAMPLE_DIGITS = '1.00'

/**
 * Whole cents through an en-US format with exactly 2 fraction digits.
 * cents / 100 as a float loses the last cent near 2^53, so the digits are written
 * here; Intl supplies only the layout (symbol, sign) of 1 or -1, whose "1.00" is
 * replaced. It does not use formatToParts: Hermes on iOS does not have it.
 */
export function formatCents(format: Intl.NumberFormat, cents: number): string {
    if (!Number.isSafeInteger(cents)) return format.format(cents / 100)
    const magnitude = Math.abs(cents)
    const whole = groupDigits(Math.floor(magnitude / 100))
    const fraction = String(magnitude % 100).padStart(2, '0')
    const sample = format.format(cents < 0 ? -1 : 1)
    // An engine that writes 1 another way cannot be filled in; its own text is
    // exact to the cent except near 2^53.
    if (!sample.includes(SAMPLE_DIGITS)) return format.format(cents / 100)
    return sample.replace(SAMPLE_DIGITS, `${whole}.${fraction}`)
}

const formats = new Map<string, Intl.NumberFormat>()

// One formatter per currency: building one per cell is slow on a large report. It holds no value of a user.
function numberFormat(currency: string): Intl.NumberFormat {
    const cached = formats.get(currency)
    if (cached) return cached
    const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    const format =
        currency === ''
            ? new Intl.NumberFormat('en-US', digits)
            : new Intl.NumberFormat('en-US', { style: 'currency', currency, ...digits })
    formats.set(currency, format)
    return format
}

/** Whole cents from an amount typed as "1234.5" or "-0.07"; null for anything else. */
export function centsFromText(text: string): number | null {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
    if (!match) return null
    const cents = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))
    return match[1] ? -cents : cents
}

/** Whole cents as an amount to type: "1234.50", with no grouping. */
export function textFromCents(cents: number): string {
    const magnitude = Math.abs(cents)
    const text = `${Math.floor(magnitude / 100)}.${String(magnitude % 100).padStart(2, '0')}`
    return cents < 0 ? `-${text}` : text
}

export function formatMoney(cents: number, currency: string): string {
    if (!Number.isFinite(cents)) return '—'
    // A value that rounds to zero would otherwise read "-$0.00".
    const amount = Math.abs(cents) < 0.5 ? 0 : cents
    if (currency !== '') {
        try {
            return formatCents(numberFormat(currency), amount)
        } catch {
            // Not a currency code: the text after the amount shows it to the reader
        }
    }
    const plain = formatCents(numberFormat(''), amount)
    return currency === '' ? plain : `${plain} ${currency}`
}
