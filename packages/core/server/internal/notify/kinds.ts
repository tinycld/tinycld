import type { ReadDb } from 'ferrobase:server'

export interface RecordRef {
    collection: string
    id: string
}

export interface Reader {
    id: string
    role: string
    disabled: boolean
}

interface KindBase {
    /** It starts with `<package>_`, or it is the shared type `comment_mention`. */
    type: string
    package: string
    /** False for a message that no user may switch off. */
    isMutable: boolean
}

export type NotificationKind =
    | (KindBase & { access: 'self' | 'administrators' })
    | (KindBase & {
          access: 'record'
          /**
           * The owner of the collection answers, with the stored record. False when the record is gone.
           *
           * Core asks in a transaction. So read with `can` or with `db`, which has full authority: the imported `db` and
           * `fetch` throw there.
           */
          canRead(reader: Reader, record: RecordRef, db: ReadDb): Promise<boolean>
      })

/** Each package can give a kind of this type, so that one switch of the user is for the mentions of all packages. */
export const SHARED_TYPE = 'comment_mention'

/** Tells the administrators that users did not get a notification. */
export const LOST_TYPE = 'core.notification.delivery_failed'

/** Tells the administrators that a job that starts again and again does not come to its end. */
export const NO_END_TYPE = 'core.repeated_work.no_end'

export const CORE_KINDS: readonly NotificationKind[] = [
    { type: LOST_TYPE, package: 'core', access: 'administrators', isMutable: false },
    { type: NO_END_TYPE, package: 'core', access: 'administrators', isMutable: false },
    { type: 'automation', package: 'core', access: 'self', isMutable: true },
    { type: 'automation_disabled', package: 'core', access: 'self', isMutable: true },
    {
        type: 'core.web_form.retention_failed',
        package: 'core',
        access: 'administrators',
        isMutable: true,
    },
    { type: 'core.upgrade_result', package: 'core', access: 'administrators', isMutable: true },
    {
        type: 'core.web_form.delivery_failed',
        package: 'core',
        access: 'administrators',
        isMutable: true,
    },
]
