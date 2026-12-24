import { qrPath } from '@tinycld/core/client/components/settings/security/qr-matrix'
import {
    deviceName,
    scopeLabels,
} from '@tinycld/core/client/internal/components/settings/security/security-format'
import { describe, expect, test } from 'vitest'

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)'
const BLINK = 'AppleWebKit/537.36 (KHTML, like Gecko)'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K)'

describe('deviceName', () => {
    test.each([
        [`${MAC} ${BLINK} Chrome/140.0.0.0 Safari/537.36`, 'Chrome on macOS'],
        [`${MAC} ${WEBKIT} Version/18.5 Safari/605.1.15`, 'Safari on macOS'],
        [`${WINDOWS} ${BLINK} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`, 'Edge on Windows'],
        [`${WINDOWS} ${BLINK} Chrome/140.0.0.0 Safari/537.36 OPR/120.0.0.0`, 'Opera on Windows'],
        [
            'Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0',
            'Firefox on Linux',
        ],
        [
            `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${BLINK} Chrome/140.0.0.0 Safari/537.36`,
            'Chrome on ChromeOS',
        ],
        [`${IPHONE} ${WEBKIT} Version/18.5 Mobile/15E148 Safari/604.1`, 'Safari on iPhone'],
        [`${IPHONE} ${WEBKIT} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 'Chrome on iPhone'],
        [`${IPHONE} ${WEBKIT} FxiOS/142.0 Mobile/15E148 Safari/605.1.15`, 'Firefox on iPhone'],
        [
            `${ANDROID} ${BLINK} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`,
            'Samsung Internet on Android',
        ],
        [`${ANDROID} ${BLINK} Chrome/140.0.0.0 Mobile Safari/537.36`, 'Chrome on Android'],
    ])('%s', (userAgent, name) => {
        expect(deviceName(userAgent)).toBe(name)
    })

    // The network libraries of the two platforms send these
    test('the installed app', () => {
        expect(deviceName('TinyCld/1 CFNetwork/3826.500.131 Darwin/24.5.0')).toBe('App on iOS')
        expect(deviceName('okhttp/4.12.0')).toBe('App on Android')
    })

    test('half of a name, and none', () => {
        expect(deviceName(`${WINDOWS} Something/1`)).toBe('Browser on Windows')
        expect(deviceName('Firefox/142.0')).toBe('Firefox')
        for (const text of ['', 'curl/8.7.1', 'node']) {
            expect(deviceName(text)).toBe('Unknown device')
        }
    })
})

describe('scopeLabels', () => {
    test('names what each scope opens', () => {
        expect(scopeLabels('dav mail')).toBe('Mail · Calendar, contacts and files')
        expect(scopeLabels('mail')).toBe('Mail')
        expect(scopeLabels('dav')).toBe('Calendar, contacts and files')
    })

    test('shows a scope that it does not know as it is', () => {
        expect(scopeLabels('chat mail')).toBe('Mail · chat')
        expect(scopeLabels('')).toBe('')
    })
})

describe('qrPath', () => {
    test('draws a square code with dark modules', () => {
        const { path, size } = qrPath(
            'otpauth://totp/example.com:ada@example.com?secret=JBSWY3DPEHPK3PXP'
        )
        expect(size).toBeGreaterThanOrEqual(21)
        expect(path.startsWith('M')).toBe(true)
    })
})
