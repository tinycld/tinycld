import { useOnLeave } from '@tinycld/core/client/internal/lib/use-on-leave'

/**
 * Runs `run` when the content of a dialog is off the screen: a sheet keeps its content while it slides out. Put it in the
 * content of a dialog with a secret, and forget the secret in `run`.
 */
export function WhenGone({ run }: { run: () => void }) {
    useOnLeave(run)
    return null
}
