import { Redirect } from 'expo-router';

/** Live Data moved into Garage in v0.4.0. Kept so older links still arrive somewhere useful. */
export default function LiveRedirect() {
  return <Redirect href="/diagnostics" />;
}
