import { Radio } from 'marionette';
import RouteApp from 'js/base/route-app';
import router, { isAppUrl } from 'js/router';

import NavApp from 'js/apps/globals/nav/nav_app';
import WorkspaceApp from './workspace_app';
import { areaRoutes, loadAreas } from './areas';

export default RouteApp.extend({
  childApps: {
    nav: NavApp,
    workspace: WorkspaceApp,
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
  onStart(app, { navRegion }) {
    this.getChildApp('nav').start({ region: navRegion });
  },
  async startSession(options, signal) {
    const started = await this.start(options);
    signal.throwIfAborted();
    if (!started) return;

    try {
      const workspace = Radio.request('workspace', 'current');
      this.areaTypes = await loadAreas(options.currentUser);
      signal.throwIfAborted();
      await this.startWorkspace(workspace, signal);
      signal.throwIfAborted();

      router.mount(areaRoutes(this.areaTypes), {
        parent: 'workspace',
        controller: this,
        owner: this,
      });
      await router.start();
      signal.throwIfAborted();

      // The Router leaves server-owned or unknown-root URLs unmatched.
      if (!isAppUrl(new URL(window.location.href))) Radio.request('error', 'show:notFound');
    } catch(error) {
      this.stop();
      throw error;
    }
  },
  startWorkspace(workspace, signal) {
    return this.switchTo('workspace', {
      key: {
        workspace: workspace.id,
      },
      signal,
      options: {
        region: this.shellOptions.contentRegion,
        sidebarRegion: this.shellOptions.sidebarRegion,
        workspace,
        areaTypes: this.areaTypes,
      },
    });
  },
  clearRoute() {
    this.getCurrent()?.clearRoute();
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
    return workspaceApp.routeTo(match);
  },
});
