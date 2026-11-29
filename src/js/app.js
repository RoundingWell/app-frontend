import 'js/base/setup';
import 'js/i18n';

import { get } from 'underscore';
import { addError, trackRouteView } from 'js/datadog';

import 'scss/provider-core.scss';
import 'scss/app-root.scss';

import initPlatform from 'js/utils/platform';
import handleErrors from 'js/utils/handle-errors';

import App from 'js/base/app';
import router from 'js/router';
import listenToUserActivity from 'js/utils/user-activity';

import Datepicker from 'js/components/datepicker';
import Droplist from 'js/components/droplist';
import Optionlist from 'js/components/optionlist';
import Tooltip from 'js/components/tooltip';

import 'js/entities-service';

import AlertService from 'js/services/alert';
import BootstrapService from 'js/services/bootstrap';
import HistoryService from 'js/services/history';
import RouterRadioService, { reportRouteError } from 'js/services/router-radio';
import LastestListService from 'js/services/latest-list';
import ModalService from 'js/services/modal';
import PatientModalService from 'js/services/patient-modal';
import WSService from 'js/services/ws';
import DialerService from 'js/services/dialer';

import ErrorApp from 'js/apps/globals/error/error_app';

import { RootView } from 'js/apps/globals/app-frame/root_views';
import { StartupView } from 'js/apps/globals/app-frame/startup_views';
import NotSetupView from 'js/auth/prelogin/not-setup_views';

const Application = App.extend({
  channelName: 'app',
  childApps: {
    bootstrap: BootstrapService,
    dialer: DialerService,
    ws: WSService,
  },
  radioRequests: {
    'show:pop': 'showPop',
  },

  initialize() {
    initPlatform();
  },

  // Before the application starts make sure:
  // - A root layout is shown
  // - Global services are started
  onBeforeStart() {
    const rootView = new RootView();
    // Adopt the entrypoint visual before replacing its HTML root.
    rootView.getRegion('preloader').show(new StartupView());
    this.showView(rootView);
    this.configComponents();
    this.startServices();
    this.setListeners();
  },

  configComponents() {
    const rootView = this.getView();
    Tooltip.setRegion(rootView.getRegion('tooltip'));
    const popRegion = rootView.getRegion('pop');
    Datepicker.setRegion(popRegion);
    Droplist.setPopRegion(popRegion);
    Optionlist.setRegion(popRegion);
  },

  showPop(view, opts) {
    const popRegion = this.getView().getRegion('pop');
    return popRegion.show(view, opts);
  },

  startServices() {
    const rootView = this.getView();
    new AlertService({ region: rootView.getRegion('alert') });
    new LastestListService();
    new ModalService({
      modalRegion: rootView.getRegion('modal'),
      modalSmallRegion: rootView.getRegion('modalSmall'),
    });
    new PatientModalService();
  },

  setListeners() {
    listenToUserActivity();
    window.addEventListener('beforeunload', /* istanbul ignore next: Unloading the window loses coverage reports */ () => {
      this.stop();
    });
  },

  async prepareStart(options, { signal }) {
    const bootstrapService = this.getChildApp('bootstrap');

    const [, { default: AppFrameApp }] = await Promise.all([
      bootstrapService.start(),
      import('js/apps/globals/app-frame/app-frame_app'),
    ]);

    signal.throwIfAborted();

    // Bootstrap failures belong to the startup screen; routing starts after bootstrap.
    this.addChildApp('error', new ErrorApp({ region: this.getView().getRegion('error') }));

    return this.startAppFrame(bootstrapService, AppFrameApp);
  },

  async startAppFrame(bootstrapService, AppFrameApp) {
    const currentUser = bootstrapService.getCurrentUser();

    if (!currentUser.hasTeam() || !currentUser.isEnabled()) return { currentUser };

    const appFrameApp = this.addChildApp('appFrame', new AppFrameApp());
    this.listenToOnce(appFrameApp, 'before:start', this.startHistory);

    const appView = this.getView().appView;
    await this.getChildApp('appFrame').start({
      contentRegion: appView.getRegion('content'),
      navRegion: appView.getRegion('nav'),
      setNavMinimized: appView.setNavMinimized.bind(appView),
      sidebarRegion: appView.getRegion('sidebar'),
    });

    return { currentUser };
  },

  startDialer() {
    return this.getChildApp('dialer').start({
      region: this.getView().getRegion('overlay'),
    });
  },

  showStartFailure(error) {
    const isNotSetup = error === 'No workspaces found' || get(error, ['response', 'status']) === 403;

    if (!isNotSetup && this.getChildApp('error')?.isRunning()) {
      // Prefer the rejected startup request over a later sibling's global event.
      const status = get(error, ['response', 'status']);
      if (status >= 500) this.getChildApp('error').showError(status);
      this.getView().getRegion('preloader').currentView.dismiss();
      return handleErrors(error).catch(reportedError => window.reportError(reportedError));
    }

    addError(get(error, 'responseData', error));

    if (isNotSetup) {
      this.getView().getRegion('preloader').show(new NotSetupView());
      this.showView();
      return;
    }

    this.getView().getRegion('preloader').currentView.showError();
    this.showView();
  },

  onStart(app, options, { currentUser }) {
    this.showView();
    this.startDialer().catch(addError);

    if (!currentUser.hasTeam() || !currentUser.isEnabled()) {
      this.getView().getRegion('preloader').show(new NotSetupView());
      return;
    }

    this.getView().getRegion('preloader').currentView.dismiss();
  },

  startHistory() {
    this.listenTo(router, 'route', this.onRoute);
    this.listenTo(router, 'route:error', this.onRouteError);
    this.addChildApp('history', new HistoryService());
    this.addChildApp('routerRadio', new RouterRadioService());
  },

  onRoute(match) {
    trackRouteView(match);
    if (this.getChildApp('error').routeTo(match)) {
      this.getChildApp('appFrame').clearRoute();
    }
  },

  onRouteError(error, match, context) {
    const initialWorkspace = match?.initial && this.getChildApp('appFrame')?.initialWorkspace;
    if (!initialWorkspace) {
      reportRouteError(error, match, context);
      return;
    }
    // Preserve the Router's rejection. Only the exact shared startup failure
    // belongs to Root's startup reporter; independent route failures still report.
    initialWorkspace.then(() => reportRouteError(error, match, context), startupError => {
      if (!Object.is(startupError, error)) reportRouteError(error, match, context);
    }).catch(reportingError => {
      addError(error);
      addError(reportingError);
    });
  },
});

function startApp() {
  const app = new Application({
    region: {
      el: '#root',
      replaceElement: true,
    },
  });

  return app.start().catch(error => app.showStartFailure(error));
}

export {
  startApp,
};
