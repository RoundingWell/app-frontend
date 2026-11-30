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
      restart: true,
      meta: {
        isList: true,
      },
    },
    'dashboards/:dashboardId': {
      name: 'dashboard',
      select: 'dashboard',
      restart: true,
    },
  },
  handleRouteError(error, match, { phase, select }) {
    if (phase !== 'start') throw error;
    if (select === 'dashboard') {
      Radio.request('alert', 'show:error', intl.dashboards.dashboardApp.notFound);
      Radio.request('router', 'navigate:event', 'dashboards:all');
      return;
    }
    Radio.request('app', 'show:unknownError', error?.response?.status);
  },
});
