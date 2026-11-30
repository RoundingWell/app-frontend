import { Radio } from 'marionette';
import intl from 'js/i18n';

import RouteApp from 'js/base/route-app';

import DashboardsAllApp from 'js/apps/dashboards/dashboards-all/dashboards-all_app';
import DashboardApp from 'js/apps/dashboards/dashboard/dashboard_app';

export default RouteApp.extend({
  childApps: {
    dashboardsAll: DashboardsAllApp,
    dashboard: DashboardApp,
  },
  routes: {
    'dashboards': {
      name: 'dashboards:all',
      select: 'dashboardsAll',
      meta: {
        isList: true,
      },
    },
    'dashboards/:dashboardId': {
      name: 'dashboard',
      select: 'dashboard',
    },
  },
  handleRouteError(error, match, { phase, target }) {
    if (phase !== 'start') throw error;
    if (target === 'dashboard') {
      Radio.request('alert', 'show:error', intl.dashboards.dashboardApp.notFound);
      Radio.trigger('event-router', 'dashboards:all');
      return;
    }
    Radio.trigger('event-router', 'unknownError', error?.response?.status);
  },
});
