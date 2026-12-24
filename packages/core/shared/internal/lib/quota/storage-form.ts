// The form of the storage limit has GB, and the server has bytes.
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const GB = 2 ** 30

/** From here on, a number of GB is not an exact number of bytes. */
const TOO_LARGE = 2 ** 53 / GB

const roundTo2 = (value: number) => Math.round(value * 100) / 100

export const gbToBytes = (gb: number): number => Math.round(gb * GB)

/** With two decimals, for a person to read. At least 0.01: a limit that shows as 0 would look like no limit. */
export const bytesToGb = (bytes: number): number => Math.max(0.01, roundTo2(bytes / GB))

const NO_NUMBER = 'Enter a number, or leave the field empty'

export const storageLimitSchema = z.object({
    // The name of the field in `core/settings`: the refusal of the server names it, and so finds the input
    value: z
        .union(
            [
                // The resolver of the form shows the error of the first member, and not the one of the union
                z.literal('', NO_NUMBER),
                z
                    .number()
                    .min(0, 'Enter 0 or more')
                    .lt(TOO_LARGE, `Enter less than ${TOO_LARGE.toLocaleString('en-US')}`)
                    .refine(gb => roundTo2(gb) === gb, 'Use at most 2 decimals'),
            ],
            // An input holds a text that is no number, such as "-"
            NO_NUMBER
        )
        // The two say "no limit", and the form must not take the one for a change of the other
        .transform(value => (value === 0 ? '' : value)),
})

export type StorageLimitValues = z.infer<typeof storageLimitSchema>

/** `limit` is in bytes, and 0 is "no limit". */
export const limitToValues = (limit: number): StorageLimitValues => ({
    value: limit === 0 ? '' : bytesToGb(limit),
})

export const valuesToLimit = ({ value }: StorageLimitValues): number =>
    value === '' ? 0 : gbToBytes(value)
