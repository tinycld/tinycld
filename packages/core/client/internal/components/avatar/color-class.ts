import type { AvatarColor } from '@tinycld/core/shared/lib/avatar'

/** The background of a circle. Whole class names: Tailwind finds a name only as one text. */
export const AVATAR_COLOR_CLASS: Record<AvatarColor, string> = {
    blue: 'bg-avatar-blue',
    green: 'bg-avatar-green',
    purple: 'bg-avatar-purple',
    orange: 'bg-avatar-orange',
    pink: 'bg-avatar-pink',
    red: 'bg-avatar-red',
    yellow: 'bg-avatar-yellow',
    teal: 'bg-avatar-teal',
}
