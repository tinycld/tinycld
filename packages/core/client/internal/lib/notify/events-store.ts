import { type SlotEntry, slot } from 'ferrobase:packages'
import { loadSlotData } from '@tinycld/core/client/internal/lib/notify/slot-loads'
import type { CoreNotificationEvents } from '@tinycld/core/client/lib/notify/events'
import type { EventConfig, PackageNotifyEvents } from '@tinycld/core/client/lib/notify/registry'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const CORE_EVENTS: Record<keyof CoreNotificationEvents, EventConfig> = {
    'mutation.error': { channels: ['toast'], variant: 'error' },
}

const variant = z.enum(['info', 'success', 'warning', 'error'])
const configSchema = z.union([
    z.object({ channels: z.array(z.literal('toast')).min(1), variant }),
    z.object({
        channels: z.array(z.enum(['toast', 'bell'])).min(1),
        variant,
        type: z.string().min(1),
    }),
])
const eventsSchema: z.ZodType<PackageNotifyEvents> = z.record(z.string(), configSchema)

// The type check of a package can be skipped. The prefix keeps a package away from the events of core and of the others
function checkedEvents(pkg: string, value: unknown): PackageNotifyEvents {
    const events = eventsSchema.parse(value)
    const foreign = Object.keys(events).filter(name => !name.startsWith(`${pkg}.`))
    if (foreign.length > 0) {
        throw new Error(`The events of ${pkg} start with '${pkg}.', and not as ${foreign.join()}`)
    }
    return events
}

/** The policy of an event, with the package that gave it. */
export type EventPolicy = EventConfig & { package: string }

const ofCore = Object.entries(CORE_EVENTS).map(
    ([name, config]) => [name, { ...config, package: 'core' }] as const
)
const policies = new Map<string, EventPolicy>(ofCore)
const loaded = new Set<SlotEntry<PackageNotifyEvents>>()

/** Undefined also for an event of a package that is not loaded yet. */
export const policyOf = (event: string): EventPolicy | undefined => policies.get(event)

async function loadEntry(entry: SlotEntry<PackageNotifyEvents>): Promise<void> {
    const events = await loadSlotData(entry, checkedEvents)
    if (events === null) return
    loaded.add(entry)
    for (const [name, config] of Object.entries(events)) {
        policies.set(name, { ...config, package: entry.package })
    }
}

async function loadMissing(): Promise<void> {
    await Promise.all(
        slot('core.notifyEvents')
            .filter(entry => !loaded.has(entry))
            .map(loadEntry)
    )
}

let running: Promise<void> | null = null

/** Loads the events of the packages. It never rejects, and a later call loads only the entries that failed. */
export function loadNotifyEvents(): Promise<void> {
    running ??= loadMissing().finally(() => {
        running = null
    })
    return running
}
