import { each } from 'underscore';
import { Radio } from 'marionette';

import RouteApp from 'js/base/route-app';

import SidebarService from 'js/services/sidebar';

export default RouteApp.extend({
  childApps: {
    sidebar: SidebarService,
  },
  prepareStart(options, { signal }) {
    return Radio.request('workspace', 'fetch', {
      workspace: options.workspace,
      signal,
    });
  },
  onStart(app, { sidebarRegion, areaTypes }) {
    this.areaTypes = areaTypes;
    this.getChildApp('sidebar').start({ region: sidebarRegion });
  },
  onStop() {
    // Area apps capture workspace-specific stores and filters at construction.
    each(this.areaTypes, (AreaApp, name) => this.removeChildApp(name));
  },
  clearRoute() {
    this.getChildApp('sidebar').stopSidebarApp();
    this.clear();
  },
  onBeforeRoute({ meta: { area } }) {
    this.getChildApp('sidebar').stopSidebarApp();
    if (!this.hasChildApp(area)) {
      const AreaApp = this.areaTypes[area];
      this.addChildApp(area, new AreaApp());
    }
  },
});
