import { defineManifest } from '@ferrobase/client/manifest'

// The pages for the parts of core that work with files: core has no page for them. With no `nav`, the rail and the tab bar
// of the other specs stay as they are.
export default defineManifest({
    name: 'filestub',
    version: '1.0.0',
    description: 'The package with files for the specs of core',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
    client: {
        slots: {
            'core.previews': 'client/previews',
            'core.memberDrawer': 'client/MemberPart',
            'core.groupDrawer': 'client/GroupPart',
            'core.groupMemberRemoval': 'client/RemovalPart',
        },
    },
})
