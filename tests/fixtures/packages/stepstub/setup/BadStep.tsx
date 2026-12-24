/** What goes wrong: `screen` or `hook` throws, or `silent` never answers. A spec writes it before the app loads. */
const fault = globalThis.localStorage?.getItem('stepstub')

/** With no fault the step does not show. */
export function useIsStepVisible(): boolean | undefined {
    if (fault === 'hook') throw new Error('stepstub: the hook of the step throws')
    if (fault === 'silent') {
        // A spec that measures the wait of the setup must know when the setup asked for the first time
        if (globalThis.localStorage.getItem('stepstub.asked') === null) {
            globalThis.localStorage.setItem('stepstub.asked', String(performance.now()))
        }
        return undefined
    }
    return fault === 'screen'
}

export default function BadStep(): never {
    throw new Error('stepstub: the screen of the step throws')
}
