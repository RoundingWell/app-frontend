import { contains, has, object, without } from 'underscore';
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

  initialize() {
    this.listenTo(Radio.channel('event-router'), 'all', this.navigateFromEvent);
  },

  // Keep existing callers working until the named-parameter migration.
  navigateFromEvent(event, ...args) {
    if (event === 'unknownError') return Radio.request('app', 'show:unknownError', args[0]);
    if (event.startsWith('workspace:')) {
      return this.navigateEvent('workspace', { workspace: event.slice('workspace:'.length) });
    }

    const name = event === 'default' ? 'root' : event;
    if (!router.hasRoute(name)) return;

    const paramNames = without(router.getParamNames(name), 'workspace');
    const extra = args[paramNames.length];
    return this.navigateEvent(name, object(paramNames, args), {
      ...(name === 'notFound' ? { history: 'replace' } : {}),
      info: name === 'worklist' ? { worklist: extra } : { entryTarget: extra },
    });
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
