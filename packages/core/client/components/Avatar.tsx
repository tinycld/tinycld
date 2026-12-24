import { Image } from '@tinycld/core/client/components/Image'
import { AVATAR_COLOR_CLASS } from '@tinycld/core/client/internal/components/avatar/color-class'
import {
    type AvatarFile,
    type AvatarPicture,
    useAvatarUrl,
} from '@tinycld/core/client/lib/use-avatar-url'
import {
    type AvatarColor,
    avatarColor,
    cropToTransform,
    DEFAULT_CROP,
    readableForegroundFor,
    resolveInitials,
} from '@tinycld/core/shared/lib/avatar'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

/** A row of `users`, or what is known of a person who has no account. */
export interface AvatarUser extends AvatarFile {
    /** The color comes from it. Without an id, it comes from the email or the name. */
    id?: string
    name: string
    email?: string | null
    avatar_color?: string | null
    avatar_emoji?: string | null
}

export interface AvatarProps {
    user: AvatarUser
    size?: number
    /** `soft` is dark text on a pale color, for a list of members. */
    palette?: 'solid' | 'soft'
    /** A background of any color, in place of the color of the person: someone who only looks at a page is no assignee. */
    color?: string
    shape?: 'circle' | 'squircle'
    ring?: 'none' | 'background' | 'card'
    dimmed?: boolean
    /** What a screen reader says in place of the name. */
    accessibilityLabel?: string
    testID?: string
}

export interface AvatarCircleProps extends AvatarProps {
    picture?: AvatarPicture
    /** What is behind the picture. `neutral` is for a logo, which can be transparent: the color stays behind its initials. */
    ground?: 'color' | 'neutral'
}

/**
 * The circle of a person: the picture, or else the emoji, or else the initials.
 *
 *     const { record: author } = useRecord(useUsers(), comment.author)
 *     return author ? <Avatar user={author} size={24} /> : null
 */
export function Avatar(props: AvatarProps) {
    // Only a picture needs the server. So a person with none also shows on a public page, which has no user.
    return props.user.avatar ? <AvatarWithPicture {...props} /> : <AvatarCircle {...props} />
}

function AvatarWithPicture(props: AvatarProps) {
    const picture = useAvatarUrl(props.user)
    return <AvatarCircle {...props} picture={picture} />
}

// Whole class names: Tailwind finds a name only as one text
const SOFT: Record<AvatarColor, string> = {
    blue: 'bg-avatar-blue-soft',
    green: 'bg-avatar-green-soft',
    purple: 'bg-avatar-purple-soft',
    orange: 'bg-avatar-orange-soft',
    pink: 'bg-avatar-pink-soft',
    red: 'bg-avatar-red-soft',
    yellow: 'bg-avatar-yellow-soft',
    teal: 'bg-avatar-teal-soft',
}

const SOFT_TEXT: Record<AvatarColor, string> = {
    blue: 'text-avatar-blue-soft-foreground',
    green: 'text-avatar-green-soft-foreground',
    purple: 'text-avatar-purple-soft-foreground',
    orange: 'text-avatar-orange-soft-foreground',
    pink: 'text-avatar-pink-soft-foreground',
    red: 'text-avatar-red-soft-foreground',
    yellow: 'text-avatar-yellow-soft-foreground',
    teal: 'text-avatar-teal-soft-foreground',
}

const RINGS = {
    none: { width: 0, className: '' },
    background: { width: 1, className: 'border border-background' },
    card: { width: 2, className: 'border-2 border-card' },
} as const

interface Fill {
    className: string
    style: { backgroundColor: string } | null
}

/** The surface of the frame in `CropEditor`, so that a logo looks the same there. */
const NEUTRAL_FILL: Fill = { className: 'bg-surface-secondary', style: null }
const NO_FILL: Fill = { className: '', style: null }

/** The circle for a picture that the caller has, such as a logo or a file that is not saved yet. It reads no data. */
export function AvatarCircle({
    user,
    picture,
    ground = 'color',
    size = 40,
    palette = 'solid',
    color,
    shape = 'circle',
    ring = 'none',
    dimmed = false,
    accessibilityLabel,
    testID,
}: AvatarCircleProps) {
    const { id, name, email, avatar_color, avatar_emoji } = user
    const isSoft = palette === 'soft'
    const colorName = avatarColor(id || email || name, avatar_color)
    const colorFill = {
        className: color ? '' : (isSoft ? SOFT : AVATAR_COLOR_CLASS)[colorName],
        style: color ? { backgroundColor: color } : null,
    }
    const isNeutral = ground === 'neutral' && picture !== undefined
    const fill = isNeutral ? NEUTRAL_FILL : colorFill
    const isSoftText = isSoft && !color
    const textColor = isSoft && color ? readableForegroundFor(color) : undefined

    return (
        <View
            testID={testID}
            // One element for a screen reader on a device, and not the letters in it
            accessible
            accessibilityRole="image"
            accessibilityLabel={accessibilityLabel || name || email || 'Avatar'}
            className={`items-center justify-center overflow-hidden ${fill.className} ${RINGS[ring].className}`}
            style={{
                width: size,
                height: size,
                borderRadius: shape === 'circle' ? size / 2 : size * 0.32,
                opacity: dimmed ? 0.55 : 1,
                ...fill.style,
            }}
        >
            <Picture
                picture={picture}
                size={size}
                ringWidth={RINGS[ring].width}
                fallbackFill={isNeutral ? colorFill : NO_FILL}
                testID={testID}
            >
                <Letters
                    emoji={avatar_emoji}
                    initials={resolveInitials(name, email)}
                    size={size}
                    className={isSoftText ? SOFT_TEXT[colorName] : 'text-avatar-foreground'}
                    color={textColor}
                />
            </Picture>
        </View>
    )
}

interface PictureProps {
    picture: AvatarPicture | undefined
    size: number
    ringWidth: number
    /** Behind the children when the picture does not load. */
    fallbackFill: Fill
    testID: string | undefined
    /** What shows when there is no picture. */
    children: ReactNode
}

function Picture({ picture, size, ringWidth, fallbackFill, testID, children }: PictureProps) {
    if (picture === undefined) return children
    const { width, height, translateX, translateY } = cropToTransform(
        picture.crop ?? DEFAULT_CROP,
        size
    )
    // The box can be larger than the circle, and the letters must be in the part that shows
    const fallback = (
        <View
            className={`absolute items-center justify-center ${fallbackFill.className}`}
            style={{
                left: -translateX,
                top: -translateY,
                width: size,
                height: size,
                ...fallbackFill.style,
            }}
        >
            {children}
        </View>
    )
    return (
        <Image
            testID={testID && `${testID}-image`}
            url={picture.url}
            cacheKey={picture.cacheKey}
            onError={picture.onError}
            fallback={fallback}
            className="absolute"
            // A place inside a border starts after the border
            style={{ left: translateX - ringWidth, top: translateY - ringWidth, width, height }}
        />
    )
}

interface LettersProps {
    emoji: string | null | undefined
    initials: string
    size: number
    className: string
    color: string | undefined
}

function Letters({ emoji, initials, size, className, color }: LettersProps) {
    if (emoji) return <Text style={{ fontSize: size * 0.52, lineHeight: size }}>{emoji}</Text>
    return (
        <Text
            className={`font-semibold ${className}`}
            style={{ fontSize: size * 0.42, ...(color ? { color } : null) }}
        >
            {initials}
        </Text>
    )
}
