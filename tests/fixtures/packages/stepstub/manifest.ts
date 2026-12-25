import { defineManifest } from '@ferrobase/client/manifest'

// A step of the setup that fails in the way that a spec chooses, and a part of the Team step. No page and no icon: only the
// specs of the setup see it.
export default defineManifest({
    name: 'stepstub',
    version: '1.0.0',
    description: 'The package with a bad setup step for the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: { slots: { 'core.setupSteps': 'setup/step', 'core.setupTeam': 'setup/TeamPart' } },
})
