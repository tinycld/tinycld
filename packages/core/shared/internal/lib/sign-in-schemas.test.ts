import {
    nameSchema,
    newPasswordSchema,
    proofSchemas,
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

describe('nameSchema', () => {
    it('drops the spaces at the ends, and refuses a name with nothing else', () => {
        expect(nameSchema.parse('  Ada Test ')).toBe('Ada Test')
        expect(nameSchema.safeParse('   ').success).toBe(false)
    })

    it('counts characters, and an emoji is one', () => {
        expect(nameSchema.safeParse('🦊'.repeat(200)).success).toBe(true)
        expect(nameSchema.safeParse('🦊'.repeat(201)).success).toBe(false)
    })

    it('refuses a mark that nobody can see', () => {
        for (const mark of ['\u0000', '\u00ad', '\u200b', '\u202e', '\u2066', '\ufeff']) {
            expect(nameSchema.safeParse(`Ada${mark}Test`).success).toBe(false)
        }
    })
})

describe('proofSchemas', () => {
    const values = { password: ' a password ', code: '', recoveryCode: '' }

    it('wants only the password without a second factor, and keeps its spaces', () => {
        expect(proofSchemas.none.parse(values)).toEqual(values)
        expect(proofSchemas.none.safeParse({ ...values, password: '' }).success).toBe(false)
    })

    it('wants the code of the given factor too', () => {
        expect(proofSchemas.totp.safeParse(values).success).toBe(false)
        expect(proofSchemas.totp.safeParse({ ...values, code: '123 456' }).data?.code).toBe(
            '123456'
        )
        expect(proofSchemas.recovery.safeParse(values).success).toBe(false)
        const recovery = { ...values, recoveryCode: '1-abcde-fghij' }
        expect(proofSchemas.recovery.safeParse(recovery).data?.recoveryCode).toBe('1abcdefghij')
    })
})

it('resetRequestSchema trims the address', () => {
    expect(resetRequestSchema.parse({ email: ' a@example.com ' })).toEqual({
        email: 'a@example.com',
    })
})
