import type { ToastVariant } from '@tinycld/core/client/lib/stores/toast-store'

/** `toast` is a message at the edge of the page, and `bell` a row in the list of notifications. */
export type ChannelName = 'toast' | 'bell'

/** What the app does with an event. */
export type EventConfig =
    | { channels: 'toast'[]; variant: ToastVariant }
    | {
          channels: ChannelName[]
          variant: ToastVariant
          /**
           * The kind of the row. The server code of the package gives it with `provideNotificationKinds`, with the access
           * `self` or `administrators`. An event has no record, so the server refuses a kind with the access `record`: no row
           * comes, and the log has the error.
           */
          type: string
      }

/**
 * The events of a package: the default export of a small module, which the manifest gives to the slot
 * `core.notifyEvents`. Each name starts with the name of the package and a dot.
 */
export type PackageNotifyEvents = Record<string, EventConfig>
