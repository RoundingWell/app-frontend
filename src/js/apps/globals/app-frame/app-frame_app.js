import { Radio } from 'marionette';
import App from 'js/base/app';
import RouteApp from 'js/base/route-app';
import router, { eventNavigationReport, getPositionalArgs, isAppUrl } from 'js/router';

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
    this.listenTo(router, 'route', this.onRoute);
    const navState = this.getChildApp('nav').getState();
    this.listenTo(navState, 'change:isMinimized', this.onChangeNavMinimized);
    this.listenTo(router, 'route:error', this.onRouteError);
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
  onRouteError(error, match, { info }) {
    // Root startup owns its exact shared workspace failure. Every other route
    // failure keeps the browser reporting path, including pre-Match failures.
    const rootOwnsFailure = this.workspaceStartupFailure && Object.is(this.workspaceStartupFailure.error, error);
    if (!rootOwnsFailure) window.reportError(error);
    const report = info?.[eventNavigationReport];
    if (report) {
      report.handled = {
        error,
      };
    }
  },
  async prepareStart(options, { signal }) {
    this.workspaceStartupFailure = null;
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
        types = this.areaTypes || await loadAreas();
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
    const initialWorkspace = workspaces.switchTo('workspace', {
      key: {
        workspace: workspace.id,
      },
      options: {
        ...this.shellOptions,
        workspace,
        routingReady,
      },
    }).catch(error => {
      this.workspaceStartupFailure = {
        error,
      };
      throw error;
    });
    try {
      await Promise.all([initialWorkspace, routingReady]);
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
  onRoute(match) {
    // Error UI is owned by ErrorApp and must remain usable when workspace
    // prerequisites themselves failed. Avoid reloading those prerequisites here.
    if (match.name === 'notFound' || match.name === 'unknownError') {
      this.getChildApp('workspaces').getCurrent()?.clearRoute();
    }
  },
  async routeTo(match) {
    const previous = Radio.request('workspace', 'current');
    const workspace = Radio.request('workspace', 'current', match.params.workspace);
    if (previous !== workspace) this.getChildApp('nav').refreshWorkspace();

    const workspaceApp = await this.getChildApp('workspaces').switchTo('workspace', {
      key: {
        workspace: workspace.id,
      },
      signal: match.signal,
      options: {
        ...this.shellOptions,
        workspace,
        areaTypes: this.areaTypes,
      },
    });
    if (!workspaceApp || match.signal.aborted) return;
    if (match.meta.clearArea) return workspaceApp.clearRoute();

    Radio.request('nav', 'select', match.meta.nav, match.name, getPositionalArgs(match));
    Radio.request('sidebar', 'stop');
    workspaceApp.registerArea(match.meta.area);
    return workspaceApp.routeTo(match);
  },
});
