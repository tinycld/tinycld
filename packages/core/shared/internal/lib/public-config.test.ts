import {
    httpsAddressSchema,
    publicConfigSchema,
} from '@tinycld/core/shared/internal/lib/public-config'
import { describe, expect, test } from 'vitest'

const isAccepted = (text: string) => httpsAddressSchema.safeParse(text).success

describe('httpsAddressSchema', () => {
    test('takes an https address', () => {
        const addresses = [
            'https://tinycld.org/privacy',
            'HTTPS://legal.example.com',
            'https://code.example.com:8443/a?b=c#d',
            'https://192.0.2.7/privacy',
        ]
        expect(addresses.filter(address => !isAccepted(address))).toEqual([])
    })

    test('refuses each other text', () => {
        const others = [
            '',
            'http://legal.example.com',
            'legal.example.com/privacy',
            'javascript:alert(1)//https://a.example',
            ' https://legal.example.com',
            'https://legal.example.com/a b',
            'https://',
            'https:///privacy',
            // The name before the `@` looks like the host
            'https://tinycld.org@other.example/privacy',
            'https://[2001:db8::1]/privacy',
            'https://bücher.example/privacy',
            'tinycld://a/connect',
        ]
        expect(others.filter(isAccepted)).toEqual([])
    })
})

test('a wrong address of a server does not take the other values of its answer away', () => {
    const org = { name: 'Harbor Dental', logoUrl: null, logoCrop: null }
    const answer = { product: 'tinycld', sentryDsn: null, environment: 'production', org }
    const wrong = { ...answer, privacyUrl: 'tel:112', sourceUrl: 'https://code.example.com' }
    expect(publicConfigSchema.parse(wrong)).toEqual({ ...wrong, privacyUrl: null })
})
