import { Radio } from 'marionette';
import App from 'js/base/app';
import RouteApp from 'js/base/route-app';
import router, { isAppUrl } from 'js/router';

import NavApp from 'js/apps/globals/nav/nav_app';
import WorkspaceApp from './workspace_app';
import { areaRoutes, loadAreas } from './areas';

const Workspaces = RouteApp.extend({
  childApps: {
    workspace: WorkspaceApp,
  },
});

export default App.extend({
  childApps: {
    nav: NavApp,
    workspaces: Workspaces,
  },
  initialize() {
    const navState = this.getChildApp('nav').getState();
    this.listenTo(navState, 'change:isMinimized', this.onChangeNavMinimized);
    this.addChildApp('router', router);
  },
  onBeforeStart(app, options) {
    this.shellOptions = options;
    const navState = this.getChildApp('nav').getState();
    this.onChangeNavMinimized(navState, navState.get('isMinimized'));
  },
  onChangeNavMinimized(state, isMinimized) {
    this.shellOptions.setNavMinimized(isMinimized);
  },
  async prepareStart(options, { signal }) {
    await this.getChildApp('nav').start({
      region: options.navRegion,
    });
    signal.throwIfAborted();
    const workspaces = this.getChildApp('workspaces');
    await workspaces.start();
    signal.throwIfAborted();

    const workspace = Radio.request('workspace', 'current');
    const areaTypes = this.areaTypes || loadAreas();
    try {
      const [types] = await Promise.all([areaTypes, this.startWorkspace(workspace, signal, areaTypes)]);
      signal.throwIfAborted();
      this.areaTypes = types;
    } catch(error) {
      workspaces.stop();
      throw error;
    }

    this.unmountAreas ||= router.mount(areaRoutes(this.areaTypes), {
      parent: 'workspace',
      controller: this,
      owner: this,
    });
    await router.start();
    signal.throwIfAborted();
  },
  startWorkspace(workspace, signal, areaTypes = this.areaTypes) {
    return this.getChildApp('workspaces').switchTo('workspace', {
      key: {
        workspace: workspace.id,
      },
      signal,
      options: {
        region: this.shellOptions.contentRegion,
        sidebarRegion: this.shellOptions.sidebarRegion,
        workspace,
        areaTypes,
      },
    });
  },
  onStart() {
    // Workspace prerequisites are ready even when the engine leaves an initial
    // server-owned or unknown-root URL unmatched.
    if (!isAppUrl(new URL(window.location.href))) Radio.request('error', 'show:notFound');
  },
  clearRoute() {
    this.getChildApp('workspaces').getCurrent()?.clearRoute();
  },
  async routeTo(match) {
    const previous = Radio.request('workspace', 'current');
    const workspace = Radio.request('workspace', 'select', match.params.workspace);
    const nav = this.getChildApp('nav');
    if (previous !== workspace) nav.refreshWorkspace();

    const workspaceApp = await this.startWorkspace(workspace, match.signal);
    if (!workspaceApp || match.signal.aborted) return;
    if (match.meta.clearArea) return workspaceApp.clearRoute();

    nav.selectRoute(match);
    return workspaceApp.showArea(match);
  },
});
