import {
    newPasswordSchema,
    recoveryCodeSchema,
    resetRequestSchema,
    totpCodeSchema,
} from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { describe, expect, it } from 'vitest'

describe('totpCodeSchema', () => {
    it('accepts six digits, with spaces dropped', () => {
        expect(totpCodeSchema.parse({ code: '123 456' })).toEqual({ code: '123456' })
    })

    it('refuses other lengths and letters', () => {
        expect(totpCodeSchema.safeParse({ code: '12345' }).success).toBe(false)
        expect(totpCodeSchema.safeParse({ code: '12345a' }).success).toBe(false)
    })
})

describe('recoveryCodeSchema', () => {
    it('accepts a code with or without the dashes', () => {
        expect(recoveryCodeSchema.parse({ recoveryCode: '1-abcde-fghij' })).toEqual({
            recoveryCode: '1abcdefghij',
        })
        expect(recoveryCodeSchema.parse({ recoveryCode: '1ABCDEFGHIJ' })).toEqual({
            recoveryCode: '1ABCDEFGHIJ',
        })
    })

    it('refuses a short code', () => {
        expect(recoveryCodeSchema.safeParse({ recoveryCode: 'abc' }).success).toBe(false)
    })
})

describe('newPasswordSchema', () => {
    it('refuses a short password, and keeps the spaces of a long one', () => {
        const parse = (password: string) =>
            newPasswordSchema.safeParse({ password, confirmPassword: password })
        expect(parse('elevenchars').success).toBe(false)
        expect(parse(' eleven chars ').data?.password).toBe(' eleven chars ')
    })

    it('names the second field when the passwords are not the same', () => {
        const values = { password: 'TestUser1234!', confirmPassword: 'TestUser1234' }
        const issues = newPasswordSchema.safeParse(values).error?.issues
        expect(issues?.map(({ path }) => path)).toEqual([['confirmPassword']])
    })
})

it('resetRequestSchema trims the address', () => {
    expect(resetRequestSchema.parse({ email: ' a@example.com ' })).toEqual({
        email: 'a@example.com',
    })
})
