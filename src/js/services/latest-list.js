import { map, without } from 'underscore';
import { Radio } from 'marionette';

import App from 'js/base/app';

import router from 'js/router';

export default App.extend({
  channelName: 'history',

  radioRequests: {
    'set:latestList': 'setLatestList',
    'has:latestList': 'hasLatestList',
    'go:latestList': 'goLatestList',
  },

  initialize() {
    this.listenTo(router, 'route', this.onRoute);
  },

  onRoute({ name, params, info, meta }) {
    if (!meta.isList) return;

    const paramNames = without(router.getParamNames(name), 'workspace');
    this._setLatestList(name, [...map(paramNames, param => params[param]), info?.worklist]);
  },

  setLatestList(routeContext) {
    const { event, eventArgs, definition: { meta } } = routeContext;

    if (meta.isList) {
      this._setLatestList(event, eventArgs);
    }
  },

  _setLatestList(
    event,
    /* istanbul ignore next */
    eventArgs = [],
  ) {
    this._latestList = event;
    this._latestListArgs = eventArgs;
  },

  hasLatestList() {
    return !!this._latestList;
  },

  goLatestList() {
    /* istanbul ignore if */
    if (!this.hasLatestList()) return;
    Radio.trigger('event-router', this._latestList, ...this._latestListArgs);
  },
});
