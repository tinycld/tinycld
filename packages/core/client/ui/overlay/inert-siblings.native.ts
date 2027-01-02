// A phone has no DOM and no `inert`: the host of the overlays keeps the screen reader in a modal layer there. So
// `inert-siblings.ts` holds nothing back here, and this file keeps its names.

export const inertExemptionEpoch = () => 0

export const exemptFromInert = (_node: unknown) => () => {}

export const isInertExempt = (_target: unknown) => false

export const subscribeInertExemptions = (_listener: () => void) => () => {}

export function applyInertSiblings(_hosts: readonly unknown[]) {}

export function clearInertSiblings() {}
