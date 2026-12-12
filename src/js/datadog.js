import { initLogs, initRum, setUser, startRum, addError, addAction } from '@roundingwell/care-ops-datadog';

import { getDatadogLogsOptions, getDatadogRumOptions } from '@roundingwell/care-ops-config';

import trackViews from 'js/utils/route-view-tracking';

let initialized = false;
let viewTracking;

function initDataDog() {
  // NOTE: Remove when developing and testing Datadog
  if (!_PRODUCTION_ || _TEST_ || initialized) return;

  const service = 'app-frontend';
  initLogs(getDatadogLogsOptions({ service }));
  // The main Router owns views for both drivers. Other consumers, such as
  // shared forms, retain the SDK's default automatic tracking.
  const startView = initRum({
    ...getDatadogRumOptions({
      service,
    }),
    trackViewsManually: true,
  });
  // Older shared bundles return nothing and track views automatically.
  if (startView) viewTracking = trackViews(startView);
  initialized = true;
}

function trackRouteView(match) {
  viewTracking?.onRoute(match);
}

export {
  initDataDog,
  trackRouteView,
  setUser,
  startRum,
  addAction,
  addError,
};
