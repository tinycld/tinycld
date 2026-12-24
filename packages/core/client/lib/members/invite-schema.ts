import { z } from '@tinycld/core/client/ui/form'
import { usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { emailSchema, optionalNameSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'

/** True for a role that no person can get while each seat is in use. */
export const needsSeat = (role: string) => usesSeat({ role, disabled: false, deleted: false })

/** The roles that an invite can give. */
export const INVITE_ROLES = ['admin', 'member', 'guest'] as const

export type InviteRole = (typeof INVITE_ROLES)[number]

interface InviteSchemaOptions {
    isAtLimit: boolean
    /** The roles that the form offers. */
    roles?: readonly InviteRole[]
}

/** The values of the invite form. The role is one below the role of the manager: the form offers no other. */
export const inviteSchema = ({ isAtLimit, roles = INVITE_ROLES }: InviteSchemaOptions) =>
    z.object({
        name: optionalNameSchema,
        email: emailSchema,
        role: z.enum(roles, 'Choose a role').refine(role => !(isAtLimit && needsSeat(role)), {
            message: roles.includes('guest')
                ? 'No seat is free. You can invite a guest.'
                : 'No seat is free.',
        }),
    })

export type InviteValues = z.infer<ReturnType<typeof inviteSchema>>
