// Amounts are integer cents. JavaScript holds a number as float64, exact only up
// to 2^53-1, so a larger amount cannot be shown truthfully.
export const MAX_STORED_AMOUNT = Number.MAX_SAFE_INTEGER

export function groupDigits(whole: number | string): string {
    return String(whole).replace(/\B(?=(\d{3})+$)/g, ',')
}

/** A number with every digit of its shortest text and no exponent. */
export function plainNumber(value: number): string {
    if (value === 0) return '0'
    const text = String(value)
    const exponent = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text)
    if (!exponent) return text
    const [, sign = '', first = '', rest = '', power = ''] = exponent
    const digits = first + rest
    const point = 1 + Number(power)
    if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
    return `${sign}${digits}${'0'.repeat(Math.max(0, point - digits.length))}`
}

function addOne(digits: string): string {
    const last = digits.length - 1
    if (last < 0) return '1'
    const head = digits.slice(0, last)
    return digits[last] === '9' ? `${addOne(head)}0` : `${head}${Number(digits[last]) + 1}`
}

/**
 * A number that is not negative at `places` (1 or more) decimals, half up on the digits of its shortest text. That is
 * how Intl rounds (1.005 gives 1.01, `toFixed` gives 1.00), and the server has no Intl.
 */
export function roundedDecimal(
    magnitude: number,
    places: number
): [whole: string, fraction: string] {
    const [whole = '', fraction = ''] = plainNumber(magnitude).split('.')
    const kept = whole + fraction.slice(0, places).padEnd(places, '0')
    const digits = (fraction[places] ?? '0') >= '5' ? addOne(kept) : kept
    return [digits.slice(0, -places), digits.slice(-places)]
}

const SAMPLE_DIGITS = '1.00'

/**
 * Whole cents through an en-US format with exactly 2 fraction digits.
 * cents / 100 as a float loses the last cent near 2^53, so the digits are written
 * here; Intl supplies only the layout (symbol, sign) of 1 or -1, whose "1.00" is
 * replaced. It does not use formatToParts: Hermes on iOS does not have it.
 */
export function formatCents(format: Pick<Intl.NumberFormat, 'format'>, cents: number): string {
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

// What en-US Intl writes before the digits of a currency, where that is not the code and a no-break space.
const CURRENCY_PREFIXES: ReadonlyMap<string, string> = new Map(
    Object.entries({
        AUD: 'A$',
        BRL: 'R$',
        CAD: 'CA$',
        CNY: 'CN¥',
        EUR: '€',
        GBP: '£',
        HKD: 'HK$',
        ILS: '₪',
        INR: '₹',
        JPY: '¥',
        KRW: '₩',
        MXN: 'MX$',
        NZD: 'NZ$',
        PHP: '₱',
        TWD: 'NT$',
        USD: '$',
        VND: '₫',
        XAF: 'FCFA\u00a0',
        XCD: 'EC$',
        XCG: 'Cg.\u00a0',
        XOF: 'F\u202fCFA\u00a0',
        XPF: 'CFPF\u00a0',
    })
)

// The same layout as en-US Intl, for the server, which has no Intl.
function ownFormat(currency: string): Pick<Intl.NumberFormat, 'format'> {
    if (currency !== '' && !/^[A-Za-z]{3}$/.test(currency))
        throw new RangeError(`no currency code: ${currency}`)
    const code = currency.toUpperCase()
    const prefix = code === '' ? '' : (CURRENCY_PREFIXES.get(code) ?? `${code}\u00a0`)
    return {
        format: value => {
            const amount = Number(value)
            const [whole, fraction] = roundedDecimal(Math.abs(amount), 2)
            return `${amount < 0 ? '-' : ''}${prefix}${groupDigits(whole)}.${fraction}`
        },
    }
}

const formats = new Map<string, Pick<Intl.NumberFormat, 'format'>>()

function intlFormat(currency: string): Intl.NumberFormat {
    const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    return currency === ''
        ? new Intl.NumberFormat('en-US', digits)
        : new Intl.NumberFormat('en-US', { style: 'currency', currency, ...digits })
}

// One formatter per currency: building one per cell is slow on a large report. It holds no value of a user.
function numberFormat(currency: string): Pick<Intl.NumberFormat, 'format'> {
    const cached = formats.get(currency)
    if (cached) return cached
    const format = typeof Intl === 'undefined' ? ownFormat(currency) : intlFormat(currency)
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
