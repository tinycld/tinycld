// Reads the result of `ferrobase build --json`. With RUST_LOG=warn, stderr then holds only warnings and errors.

// The app needs vite.config.ts for the native projects, so this one warning is expected in each build
const EXPECTED = 'vite_config_ignored'

export function buildOutcome({ status, stdout, stderr }) {
    const { warnings = [] } = parse(stdout) ?? {}
    const expected = warnings.filter(warning => warning.code === EXPECTED)
    const others = warnings.filter(warning => warning.code !== EXPECTED)
    // Stderr has the same warnings as text
    const rest = expected
        .reduce((text, { message }) => text.replace(`warning: ${message}\n`, ''), stderr)
        .trim()

    if (status !== 0) return { status: 'failed', output: rest || stdout }
    if (others.length === 0 && rest === '') return { status: 'ok' }
    const codes = others.map(({ code, message }) => `${code}: ${message}`)
    return { status: 'failed', output: [...codes, rest].filter(Boolean).join('\n') }
}

// A build that a signal or a crash stopped has no complete JSON
function parse(text) {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}
