'use client'
import { createButton } from '@gluestack-ui/core/button/creator'
import { UIIcon } from '@gluestack-ui/core/icon/creator'
import {
    tva,
    useStyleContext,
    type VariantProps,
    withStyleContext,
} from '@gluestack-ui/utils/nativewind-utils'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import React from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { withUniwind } from 'uniwind'

const SCOPE = 'BUTTON'
const Root = withStyleContext(Pressable, SCOPE)
const StyledUIIcon = withUniwind(UIIcon)
const UIButton = createButton({
    Root: Root,
    Text,
    Group: View,
    Spinner: ActivityIndicator,
    Icon: StyledUIIcon,
})
const buttonStyle = tva({
    base: 'rounded-md flex-row items-center justify-center data-[focus-visible=true]:web:outline-none data-[focus-visible=true]:web:ring-2 data-[disabled=true]:opacity-40 gap-2 h-fit',
    variants: {
        variant: {
            // A darker mix and not an opacity: the surface below would lighten it, and white text would be below 4.5
            default:
                'bg-primary data-[hover=true]:bg-primary-hover data-[active=true]:bg-primary-hover',
            destructive:
                'bg-destructive data-[hover=true]:bg-destructive/90 data-[active=true]:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60',
            outline:
                'border border-border bg-background shadow-xs data-[hover=true]:bg-accent data-[active=true]:bg-accent dark:bg-input/[0.045] dark:border-border/90 dark:data-[hover=true]:bg-input/[0.075] dark:data-[active=true]:bg-input/[0.075]',
            secondary:
                'bg-secondary text-secondary-foreground data-[hover=true]:bg-secondary/80 data-[active=true]:bg-secondary/80',
            ghost: 'data-[hover=true]:bg-accent data-[active=true]:bg-accent dark:data-[hover=true]:bg-accent/50 dark:data-[active=true]:bg-accent/50',
            link: 'text-link underline-offset-4 data-[hover=true]:underline data-[active=true]:underline',
        },
        size: {
            default: 'px-4 py-2',
            sm: 'min-h-8 rounded-md px-3 text-xs',
            lg: 'min-h-10 rounded-md px-8',
            icon: 'min-h-9 min-w-9',
        },
    },
})
const buttonTextStyle = tva({
    base: 'web:select-none font-sans',
    parentVariants: {
        variant: {
            default: 'text-primary-foreground',
            destructive: 'text-destructive-foreground',
            outline:
                'text-foreground data-[hover=true]:text-accent-foreground data-[active=true]:text-accent-foreground',
            secondary: 'text-secondary-foreground',
            ghost: 'text-foreground ',
            link: 'text-link data-[hover=true]:underline data-[active=true]:underline',
        },
        size: {
            default: 'text-sm',
            sm: 'text-xs',
            lg: 'text-sm',
            icon: 'text-sm',
        },
    },
})

const buttonSpinnerStyle = tva({
    base: '',
    parentVariants: {
        size: {
            default: 'h-4 w-4',
            sm: 'h-3 w-3',
            lg: 'h-5 w-5',
            icon: 'h-4 w-4',
        },
    },
})

// The color of the text of each variant. A spinner takes its color as a prop, so a `text-*` class does not reach it
const buttonSpinnerColor = tva({
    base: '',
    parentVariants: {
        variant: {
            default: 'accent-primary-foreground',
            destructive: 'accent-destructive-foreground',
            outline: 'accent-foreground',
            secondary: 'accent-secondary-foreground',
            ghost: 'accent-foreground',
            link: 'accent-link',
        },
    },
})

const buttonIconStyle = tva({
    base: 'fill-none pointer-events-none shrink-0',
    parentVariants: {
        variant: {
            default: 'text-primary-foreground',
            destructive: 'text-destructive-foreground',
            outline:
                'text-foreground data-[hover=true]:text-accent-foreground data-[active=true]:text-accent-foreground',
            secondary: 'text-secondary-foreground',
            ghost: 'text-foreground data-[hover=true]:text-accent-foreground data-[active=true]:text-accent-foreground',
            link: 'text-link',
        },
        size: {
            default: 'h-4 w-4',
            sm: 'h-3 w-3',
            lg: 'h-5 w-5',
            icon: 'h-4 w-4',
        },
    },
})
const buttonGroupStyle = tva({
    base: '',
    variants: {
        space: {
            xs: 'gap-1',
            sm: 'gap-2',
            md: 'gap-3',
            lg: 'gap-4',
            xl: 'gap-5',
            '2xl': 'gap-6',
            '3xl': 'gap-7',
            '4xl': 'gap-8',
        },
        isAttached: {
            true: 'gap-0',
        },
        flexDirection: {
            row: 'flex-row',
            column: 'flex-col',
            'row-reverse': 'flex-row-reverse',
            'column-reverse': 'flex-col-reverse',
        },
    },
})
type IButtonProps = Omit<React.ComponentPropsWithoutRef<typeof UIButton>, 'context'> &
    VariantProps<typeof buttonStyle> & { className?: string }
const Button = React.forwardRef<React.ElementRef<typeof UIButton>, IButtonProps>(
    ({ className, variant = 'default', size = 'default', ...props }, ref) => {
        // After the size of the variant, so that it wins for a finger
        const touchTarget = useTouchTarget()
        return (
            <UIButton
                ref={ref}
                {...props}
                className={buttonStyle({ variant, size, class: [touchTarget, className] })}
                context={{ variant, size }}
            />
        )
    }
)
/**
 * The button for an action that sends a change to the server: Save, Send,
 * Create, Delete, Invite. While a change cannot reach the server (offline,
 * or the server is unreachable — useWritesAvailable) it is disabled and its
 * accessibilityHint says why; the connection notice at the top of the app
 * says the same on screen. Same props as Button.
 *
 * Use plain Button for anything that stays on the device: open a dialog,
 * cancel, navigate, toggle local state.
 */
const ServerActionButton = React.forwardRef<React.ElementRef<typeof UIButton>, IButtonProps>(
    ({ isDisabled, accessibilityHint, ...props }, ref) => {
        const writes = useWritesAvailable()
        return (
            <Button
                ref={ref}
                {...props}
                isDisabled={isDisabled || !writes.available}
                accessibilityHint={writes.available ? accessibilityHint : writes.reason}
            />
        )
    }
)
type IButtonTextProps = React.ComponentPropsWithoutRef<typeof UIButton.Text> &
    VariantProps<typeof buttonTextStyle> & { className?: string }
const ButtonText = React.forwardRef<React.ElementRef<typeof UIButton.Text>, IButtonTextProps>(
    ({ className, size, ...props }, ref) => {
        const { size: parentSize, variant: parentVariant } = useStyleContext(SCOPE)
        return (
            <UIButton.Text
                ref={ref}
                {...props}
                className={buttonTextStyle({
                    parentVariants: {
                        size: parentSize,
                        variant: parentVariant,
                    },
                    size,
                    class: className,
                })}
            />
        )
    }
)
const ButtonSpinner = React.forwardRef<
    React.ElementRef<typeof UIButton.Spinner>,
    React.ComponentPropsWithoutRef<typeof UIButton.Spinner>
>(({ className, size: _size, ...props }, ref) => {
    const { size: parentSize, variant: parentVariant } = useStyleContext(SCOPE)
    return (
        <UIButton.Spinner
            ref={ref}
            colorClassName={buttonSpinnerColor({ parentVariants: { variant: parentVariant } })}
            {...props}
            className={buttonSpinnerStyle({
                parentVariants: { size: parentSize },
                class: className,
            })}
        />
    )
})
type IButtonIcon = React.ComponentPropsWithoutRef<typeof UIButton.Icon> &
    VariantProps<typeof buttonIconStyle> & {
        className?: string | undefined
        as?: React.ElementType
        height?: number
        width?: number
    }
const ButtonIcon = React.forwardRef<React.ElementRef<typeof UIButton.Icon>, IButtonIcon>(
    ({ className, size, ...props }, ref) => {
        const { size: parentSize, variant: parentVariant } = useStyleContext(SCOPE)
        if (typeof size === 'number') {
            return (
                <UIButton.Icon
                    ref={ref}
                    {...props}
                    className={buttonIconStyle({ class: className })}
                    size={size}
                />
            )
        } else if (
            (props.height !== undefined || props.width !== undefined) &&
            size === undefined
        ) {
            return (
                <UIButton.Icon
                    ref={ref}
                    {...props}
                    className={buttonIconStyle({ class: className })}
                />
            )
        }
        return (
            <UIButton.Icon
                {...props}
                className={buttonIconStyle({
                    parentVariants: {
                        size: parentSize,
                        variant: parentVariant,
                    },
                    size,
                    class: className,
                })}
                ref={ref}
            />
        )
    }
)
type IButtonGroupProps = React.ComponentPropsWithoutRef<typeof UIButton.Group> &
    VariantProps<typeof buttonGroupStyle>
const ButtonGroup = React.forwardRef<React.ElementRef<typeof UIButton.Group>, IButtonGroupProps>(
    ({ className, space = 'md', isAttached = false, flexDirection = 'column', ...props }, ref) => {
        return (
            <UIButton.Group
                className={buttonGroupStyle({
                    class: className,
                    space,
                    isAttached,
                    flexDirection,
                })}
                {...props}
                ref={ref}
            />
        )
    }
)
Button.displayName = 'Button'
ServerActionButton.displayName = 'ServerActionButton'
ButtonText.displayName = 'ButtonText'
ButtonSpinner.displayName = 'ButtonSpinner'
ButtonIcon.displayName = 'ButtonIcon'
ButtonGroup.displayName = 'ButtonGroup'

export { Button, ButtonGroup, ButtonIcon, ButtonSpinner, ButtonText, ServerActionButton }
