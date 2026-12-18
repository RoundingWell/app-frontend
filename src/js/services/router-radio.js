import { contains, has } from 'underscore';
import { Radio } from 'marionette';

import { addError } from 'js/datadog';

import App from 'js/base/app';

import router from 'js/router';

// Transient reporting ownership for one fire-and-forget Radio navigation.
const eventNavigationReport = Symbol('event navigation report');

export function reportRouteError(error, match, { info }) {
  const report = info?.[eventNavigationReport];
  if (report) {
    report(error, true);
    return;
  }
  window.reportError(error);
}

export default App.extend({
  channelName: 'router',

  radioRequests: {
    'navigate': 'navigate',
    'navigate:event': 'navigateEvent',
  },

  navigate(name, params = {}, options) {
    if (router.hasRoute(name) && contains(router.getParamNames(name), 'workspace') && !has(params, 'workspace')) {
      params = {
        ...params,
        workspace: Radio.request('workspace', 'current').get('slug'),
      };
    }
    return router.navigate(name, params, {
      focusReset: 'manual',
      scroll: 'manual',
      ...options,
    }).finished;
  },

  navigateEvent(name, params, options) {
    if (!router.hasRoute(name)) return;

    let reported = false;
    const report = (error, routed) => {
      if (reported) return;
      if (routed) window.reportError(error);
      else addError(error);
      reported = true;
    };
    const info = {
      ...options?.info,
      [eventNavigationReport]: report,
    };
    let finished;
    try {
      finished = this.navigate(name, params, {
        ...options,
        info,
      });
    } catch(error) {
      delete info[eventNavigationReport];
      throw error;
    }
    return finished.catch(error => report(error, false))
      .finally(() => delete info[eventNavigationReport]);
  },
});
