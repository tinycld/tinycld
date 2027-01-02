// A phone has no DOM and no `inert`: the host of the overlays keeps the screen reader in a modal layer there. So
// `inert-siblings.ts` holds nothing back here, and this file keeps its names and their types. TypeScript of the app takes
// this file before that one for `./inert-siblings`, so a type that is wider here hides a wrong call of the web.

export const inertExemptionEpoch = (): number => 0

export const exemptFromInert = (_node: HTMLElement | null | undefined) => () => {}

export const isInertExempt = (_target: Node | null): boolean => false

export const subscribeInertExemptions = (_listener: () => void) => () => {}

export function applyInertSiblings(_hosts: readonly (HTMLElement | undefined)[]): void {}

export function clearInertSiblings(): void {}
