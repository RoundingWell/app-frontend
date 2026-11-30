export default function getNavigation() {
  try {
    const navigation = window.navigation;
    // Safari 26.2 exposes Navigation, but the router needs NavigateEvent.signal.
    if (typeof navigation?.navigate !== 'function' || !('signal' in (window.NavigateEvent?.prototype || {}))) return undefined;

    return navigation;
  } catch {
    return undefined;
  }
}
