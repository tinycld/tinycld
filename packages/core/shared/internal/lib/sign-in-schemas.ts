import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** The server has the same rule (`auth.passwordMinLength`), and it also refuses a common password. */
export const PASSWORD_MIN_LENGTH = 12

// The server decides what the identifier is, so the form only asks for one. The password is never trimmed: a space is
// a legal password character.
export const loginSchema = z.object({
    identifier: z.string().trim().min(1, 'Enter your email'),
    password: z.string().min(1, 'Enter your password'),
})

export const emailSchema = z.string().trim().pipe(z.email('Enter a valid email address'))

export const resetRequestSchema = z.object({ email: emailSchema })

// Authenticator apps show six digits, often split "123 456": a pasted code works as typed
export const totpCodeSchema = z.object({
    code: z
        .string()
        .transform(text => text.replace(/\s+/g, ''))
        .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app')),
})

/** "N-XXXXX-XXXXX". The server ignores the case, the spaces and the dashes. */
export const recoveryCodeSchema = z.object({
    recoveryCode: z
        .string()
        .transform(text => text.replace(/[\s-]+/g, ''))
        .pipe(z.string().regex(/^[a-z0-9]{11}$/i, 'Enter one of your recovery codes')),
})

const proofFields = {
    password: z.string().min(1, 'Enter your password'),
    code: z.string(),
    recoveryCode: z.string(),
}

/** The fields that a signed-in user gives as a proof, by the second factor that goes with the password. */
export const proofSchemas = {
    none: z.object(proofFields),
    totp: z.object({ ...proofFields, code: totpCodeSchema.shape.code }),
    recovery: z.object({ ...proofFields, recoveryCode: recoveryCodeSchema.shape.recoveryCode }),
}

const PASSWORD_MAX_BYTES = 256

// The server counts the characters of the NFKC form, where a letter and its accent are one, and a ligature is two. It
// counts the bytes of the text as typed.
const newPasswordFields = {
    password: z
        .string()
        .refine(text => [...text.normalize('NFKC')].length >= PASSWORD_MIN_LENGTH, {
            message: `Use at least ${PASSWORD_MIN_LENGTH} characters`,
        })
        .refine(text => new TextEncoder().encode(text).byteLength <= PASSWORD_MAX_BYTES, {
            message: 'This password is too long. Use a shorter one.',
        }),
    confirmPassword: z.string(),
}

const isSamePassword = (values: { password: string; confirmPassword: string }) =>
    values.password === values.confirmPassword

const NOT_THE_SAME = { path: ['confirmPassword'], message: 'The passwords are not the same' }

const NAME_MAX_LENGTH = 200

// The marks with no width, and the ones that turn the direction of the letters. The server refuses the same ones.
const NOT_IN_A_NAME = /[\p{Cc}\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u

/**
 * The name of a person, or an empty text. The server has the same rules. It counts characters, and `length` counts an
 * emoji as two.
 */
export const optionalNameSchema = z
    .string()
    .trim()
    .refine(name => Array.from(name).length <= NAME_MAX_LENGTH, {
        message: `Use at most ${NAME_MAX_LENGTH} characters`,
    })
    .refine(name => !NOT_IN_A_NAME.test(name), {
        message: 'The name has a character that is not permitted',
    })

export const nameSchema = optionalNameSchema.min(1, 'Enter your name')

export const newPasswordSchema = z.object(newPasswordFields).refine(isSamePassword, NOT_THE_SAME)

export const acceptInviteSchema = z
    .object({ name: nameSchema, ...newPasswordFields })
    .refine(isSamePassword, NOT_THE_SAME)

export const firstOwnerSchema = z
    .object({
        token: z.string().trim().min(1, 'Enter the setup token'),
        name: nameSchema,
        email: emailSchema,
        ...newPasswordFields,
    })
    .refine(isSamePassword, NOT_THE_SAME)
