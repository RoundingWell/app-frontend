import { Radio } from 'marionette';
import App from 'js/base/app';
import RouteApp from 'js/base/route-app';
import router, { isAppUrl } from 'js/router';
import { getPositionalArgs } from 'js/services/router-radio';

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

    const eventRouter = Radio.channel('event-router');
    let earlyError;
    const captureError = status => {
      if (!router.isRunning()) {
        earlyError = {
          status,
        };
      }
    };
    const stopCapturing = () => this.stopListening(eventRouter, 'unknownError', captureError);
    let earlyNavigation;
    const onRouterStart = () => {
      stopCapturing();
      if (earlyError) {
        earlyNavigation = Radio.request('router', 'navigate:event', 'unknownError', {}, {
          info: earlyError,
        });
      }
    };
    const stopObserving = () => {
      stopCapturing();
      this.stopListening(router, 'start', onRouterStart);
    };
    this.listenTo(eventRouter, 'unknownError', captureError);
    this.listenToOnce(router, 'start', onRouterStart);
    signal.addEventListener('abort', stopObserving, {
      once: true,
    });

    const routingReady = (async() => {
      let types;
      try {
        types = await (this.areaTypes || loadAreas());
      } catch(error) {
        workspaces.stop();
        throw error;
      }
      signal.throwIfAborted();
      this.areaTypes = types;
      this.unmountAreas ||= router.mount(areaRoutes(types), {
        parent: 'workspace',
        controller: this,
        owner: this,
      });

      // Fetch's existing error event may precede routing during parallel loads.
      // Replay only this startup handoff, before workspace failure reaches root.
      await router.start();
      await earlyNavigation;
      signal.throwIfAborted();
      return types;
    })();
    const workspace = Radio.request('workspace', 'current');
    this.initialWorkspace = workspaces.switchTo('workspace', {
      key: {
        workspace: workspace.id,
      },
      options: {
        ...this.shellOptions,
        workspace,
        routingReady,
      },
    });
    try {
      await Promise.all([this.initialWorkspace, routingReady]);
      signal.throwIfAborted();
    } finally {
      stopObserving();
      signal.removeEventListener('abort', stopObserving);
    }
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
    const workspace = Radio.request('workspace', 'current', match.params.workspace);
    if (previous !== workspace) this.getChildApp('nav').refreshWorkspace();

    const selection = {
      key: {
        workspace: workspace.id,
      },
      signal: match.signal,
      options: {
        ...this.shellOptions,
        workspace,
        areaTypes: this.areaTypes,
      },
    };
    // Initial routing shares startup's selection, including a legacy lookup
    // that completes after workspace startup has settled. Keep its raw rejection.
    const workspaceApp = await (match.initial ?
      this.initialWorkspace :
      this.getChildApp('workspaces').switchTo('workspace', selection));
    if (!workspaceApp || match.signal.aborted) return;
    if (match.meta.clearArea) return workspaceApp.clearRoute();

    Radio.request('nav', 'select', match.meta.nav, match.name, getPositionalArgs(match));
    Radio.request('sidebar', 'stop');
    workspaceApp.registerArea(match.meta.area);
    return workspaceApp.routeTo(match);
  },
});
