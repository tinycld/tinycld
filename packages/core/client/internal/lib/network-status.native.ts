/**
 * The app has no module that tells the network of the device, so on native the health check of `connection-monitor.ts`
 * does the work: a device with no network then shows that the server does not answer.
 */
export function watchNetwork(_onChange: (isOnline: boolean) => void): () => void {
    return () => {}
}
