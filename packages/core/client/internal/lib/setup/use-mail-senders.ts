import { slot } from 'ferrobase:packages'
import { useQuery } from '@tanstack/react-query'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { loadSlotData } from '@tinycld/core/client/internal/lib/slot-loads'
import type { MailSender } from '@tinycld/core/client/lib/setup/types'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

// The type check of a package can be skipped
const senderSchema = z.object({ usesServerMail: z.boolean() })

const parsed = (_package: string, value: unknown) => senderSchema.parse(value)

async function loadSenders(): Promise<Map<string, MailSender>> {
    const loads = slot('core.mailSenders').map(async entry => {
        const data = await loadSlotData(entry, parsed)
        return data === null ? [] : [[entry.package, data] as const]
    })
    return new Map((await Promise.all(loads)).flat())
}

/** The apps that send mail, of those that show for this user, by their names in the rail. */
export function useMailSenders() {
    const { data } = useQuery({
        queryKey: ['core', 'mail-senders'],
        queryFn: loadSenders,
        networkMode: 'always',
        refetchOnReconnect: true,
    })
    return useOpenApps().flatMap(app => {
        const sender = data?.get(app.package)
        return sender ? [{ ...app, usesServerMail: sender.usesServerMail }] : []
    })
}
