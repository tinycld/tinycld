import { Redirect, useLocalSearchParams } from 'expo-router'

// A demo link that opens one package: /demo/boards, /demo/books. On native
// +native-intent rewrites it to /p/demo?to=<slug>; on web the browser loads it
// itself, so send it to the same place. The landing ignores a slug that is not
// an installed package.
export default function DemoPackageLink() {
    const { slug } = useLocalSearchParams<{ slug: string }>()
    return <Redirect href={{ pathname: '/p/demo', params: { to: slug } }} />
}
