import { each } from 'underscore';
import { Radio } from 'marionette';

import RouteApp from 'js/base/route-app';

import SidebarService from 'js/services/sidebar';

export default RouteApp.extend({
  childApps: {
    sidebar: SidebarService,
  },
  onBeforeStart(app, options) {
    this.shellOptions = options;
  },
  async prepareStart(options, { signal }) {
    // These apps capture workspace-specific stores and filters at construction.
    each(this.areaTypes, (AreaApp, name) => this.removeChildApp(name));
    const workspaceReady = Radio.request('workspace', 'fetch', {
      workspace: options.workspace,
      signal,
    });
    // Fetch immediately while permitted area chunks load. Observe an early
    // failure until startup can present its narrow global error handoff.
    workspaceReady.catch(() => {});
    const areaTypes = await (options.routingReady ?? options.areaTypes);
    signal.throwIfAborted();
    await workspaceReady;
    signal.throwIfAborted();
    await this.getChildApp('sidebar').start({
      region: options.sidebarRegion,
    });
    signal.throwIfAborted();
    return areaTypes;
  },
  onStart(app, options, areaTypes) {
    this.areaTypes = areaTypes;
  },
  getMountRegion() {
    return this.shellOptions.contentRegion;
  },
  clearRoute() {
    Radio.request('sidebar', 'stop');
    this.clear();
  },
  registerArea(name) {
    const AreaApp = this.areaTypes[name];
    if (!this.hasChildApp(name)) this.addChildApp(name, new AreaApp());
  },
});
