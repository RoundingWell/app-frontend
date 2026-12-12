// The SDK starts before auth. Only committed Matches advance its page view.
export default function trackViews(startView) {
  let pathname = window.location.pathname;
  let name;
  let hidden = false;
  let viewWhileHidden = false;

  const onRoute = match => {
    name = match.name;
    if (match.url.pathname === pathname) return;

    pathname = match.url.pathname;
    startView({
      name,
    });
    if (hidden) viewWhileHidden = true;
  };
  const onPageHide = () => {
    hidden = true;
    viewWhileHidden = false;
  };
  const onPageShow = ({ persisted }) => {
    const restoredPath = window.location.pathname;
    if (persisted && (!viewWhileHidden || restoredPath !== pathname)) {
      // A restored entry may precede its Match. Do not reuse another page's name.
      if (restoredPath !== pathname) name = undefined;
      pathname = restoredPath;
      startView({
        name,
      });
    }
    hidden = false;
    viewWhileHidden = false;
  };

  window.addEventListener('pagehide', onPageHide, true);
  window.addEventListener('pageshow', onPageShow, true);
  // Manual SDK tracking waits for this explicit view before starting RUM.
  startView();

  return {
    onRoute,
    stop() {
      window.removeEventListener('pagehide', onPageHide, true);
      window.removeEventListener('pageshow', onPageShow, true);
    },
  };
}
