import { defineManifest } from '@ferrobase/client/manifest'

// The reports of core need sources, and only a package gives one.
export default defineManifest({
    name: 'salesstub',
    version: '1.0.0',
    description: 'The sources and the shipped reports of the specs of the reports',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    // After each other fixture, so their places in the rail do not change
    client: {
        nav: { label: 'Sales Stub', icon: 'flask-conical', order: 1010 },
        slots: { 'core.reportHost': 'report-host', 'core.reportPanels': 'report-panels' },
    },
})
