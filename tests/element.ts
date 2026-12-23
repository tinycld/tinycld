import { type ComponentType, createElement, type ReactElement, type ReactNode } from 'react'

type ElementProps<P> = (Omit<P, 'children'> & { key?: string; children?: ReactNode }) | null

/**
 * `createElement` for a unit test, which has no JSX. The type of React refuses a component that needs `children` when they
 * come as arguments, as here, and not in the props.
 */
export function h(tag: string, props?: object | null, ...children: ReactNode[]): ReactElement
export function h<P extends object>(
    type: ComponentType<P>,
    props?: ElementProps<P>,
    ...children: ReactNode[]
): ReactElement
export function h(
    type: string | ComponentType<object>,
    props?: object | null,
    ...children: ReactNode[]
) {
    return createElement(type, props, ...children)
}
