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

const newPasswordFields = {
    password: z.string().min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`),
    confirmPassword: z.string(),
}

const isSamePassword = (values: { password: string; confirmPassword: string }) =>
    values.password === values.confirmPassword

const NOT_THE_SAME = { path: ['confirmPassword'], message: 'The passwords are not the same' }

const nameSchema = z.string().trim().min(1, 'Enter your name')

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
