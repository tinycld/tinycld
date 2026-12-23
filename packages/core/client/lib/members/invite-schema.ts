import { z } from '@tinycld/core/client/ui/form'
import { usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { emailSchema, optionalNameSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'

/** True for a role that no person can get while each seat is in use. */
export const needsSeat = (role: string) => usesSeat({ role, disabled: false, deleted: false })

/** The values of the invite form. The role is one below the role of the manager: the form offers no other. */
export const inviteSchema = ({ isAtLimit }: { isAtLimit: boolean }) =>
    z.object({
        name: optionalNameSchema,
        email: emailSchema,
        role: z
            .enum(['admin', 'member', 'guest'], 'Choose a role')
            .refine(role => !(isAtLimit && needsSeat(role)), {
                message: 'No seat is free. You can invite a guest.',
            }),
    })

export type InviteValues = z.infer<ReturnType<typeof inviteSchema>>
