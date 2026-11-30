import { Redirect } from 'expo-router'

// The public demo link is /demo (the marketing site's button, the universal
// link). On native +native-intent rewrites it to /p/demo before routing; on web
// the browser loads /demo itself, so send it to the same screen.
export default function DemoLink() {
    return <Redirect href="/p/demo" />
}
