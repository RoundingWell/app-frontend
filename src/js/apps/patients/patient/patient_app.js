import Backbone from 'backbone';
import { Radio } from 'marionette';

import handleErrors from 'js/utils/handle-errors';
import localStore from 'js/utils/local-store';
import sessionStore from 'js/utils/session-store';

import RouteApp from 'js/base/route-app';

import WorkflowPageApp from 'js/apps/patients/patient/workflow/workflow_app';
import InteractionsPageApp from 'js/apps/patients/patient/interactions/interactions_app';
import FlowPageApp from 'js/apps/patients/patient/flow/flow_app';
import ActionApp from 'js/apps/patients/patient/action/action_app';
import FormApp from 'js/apps/patients/patient/form/form_app';
import PatientSidebarApp from 'js/apps/patients/patient/sidebar/sidebar_app';
import { LoadingView } from 'js/regions/preload_region';

import { LayoutView } from 'js/apps/patients/patient/patient_views';

export default RouteApp.extend({
  routes: {
    'workflow': {
      name: 'workflow',
      handler: 'showWorkflow',
    },
    'workflow/closed': {
      name: 'workflow:closed',
      handler: 'showClosedWorkflow',
    },
    'interactions': {
      name: 'interactions',
      handler: 'showInteraction',
    },
    'interactions/:interactionId': {
      name: 'interaction',
      handler: 'showInteraction',
    },
    'action/:actionId': {
      name: 'action',
      handler: 'showAction',
    },
    'flow/:flowId': {
      name: 'flow',
      handler: 'showFlow',
    },
    'flow/:flowId/focus/:actionId': {
      name: 'flow:focus',
      handler: 'showFlowFocus',
    },
    'flow/:flowId/action/:actionId': {
      name: 'flow:action',
      handler: 'showAction',
    },
    'form/:formId': {
      name: 'form',
      handler: 'showPatientForm',
    },
  },

  childApps: {
    workflow: WorkflowPageApp,
    interactions: InteractionsPageApp,
    flow: FlowPageApp,
    action: ActionApp,
    form: FormApp,
    patientSidebar: PatientSidebarApp,
  },

  viewEvents: {
    'change:sidebar-layout': 'onChangeSidebarLayout',
    'click:sidebarButton': 'togglePatientSidebar',
    'close:sidebar-drawer': 'closePatientSidebarDrawer',
  },

  onBeforeStart() {
    this.showView(new LoadingView({ variant: 'generic' }));
  },

  onStop() {
    if (this.patient) Radio.request('ws', 'subscribe', []);
    if (this.layoutState) this.stopListening(this.layoutState);
    this.stopListening(undefined, 'context:change', this.updateContextTrail);
    Radio.request('nav', 'setMinimized', false);
  },

  prepareStart({ patientId }, { signal }) {
    return Radio.request('entities', 'fetch:patients:model', patientId, { signal });
  },

  onStart(app, options, patient) {
    this.patient = patient;
    Radio.request('ws', 'add', patient);
    this.contextTrail = new Backbone.Model();
    this.currentUser = Radio.request('bootstrap', 'currentUser');
    this.sidebarPreferenceHidden = !!localStore.get(this.getSidebarPreferenceKey());
    this.expandedSidebarPreferenceHidden = this.getExpandedSidebarPreferenceHidden();
    this.layoutState = new Backbone.Model({
      formExpanded: false,
      sidebarHidden: this.sidebarPreferenceHidden,
    });
    this.listenTo(this.layoutState, 'change:formExpanded', this.onChangeFormExpanded);

    const layout = new LayoutView({
      model: patient,
      contextTrail: this.contextTrail,
      layoutState: this.layoutState,
    });

    this.setView(layout);
    layout.render();

    this.renderFormExpandedState();
    this.showPatientSidebar();
    this.showView();
  },

  showWorkflow(match) {
    return this.startContent('workflow', {
      status: 'notDone',
    }, match.signal);
  },

  showClosedWorkflow(match) {
    return this.startContent('workflow', {
      status: 'done',
    }, match.signal);
  },

  showInteraction(match) {
    const { interactionId } = match.params;

    const interactionsApp = this.getChildApp('interactions');
    const interactionsView = interactionsApp.getView();

    if (interactionsView && this.getView().getRegion('content').currentView === interactionsView) {
      interactionsApp.navigateToInteraction(interactionId);
      return;
    }

    return this.startInteractions(interactionsApp, {
      interactionId,
    });
  },

  showAction(match) {
    const { actionId, flowId } = match.params;

    return this.startContent('action', {
      actionId,
      flowId,
      entryTarget: match.info?.entryTarget,
    }, match.signal);
  },

  showFlow(match) {
    return this.startContent('flow', {
      flowId: match.params.flowId,
    }, match.signal);
  },

  showFlowFocus(match) {
    const { flowId, actionId } = match.params;

    return this.startContent('flow', {
      flowId,
      focusActionId: actionId,
    }, match.signal);
  },

  showPatientForm(match) {
    return this.startContent('form', {
      formId: match.params.formId,
    }, match.signal);
  },

  prepareContent(appName, pageApp, options) {
    this.stopListening(undefined, 'context:change', this.updateContextTrail);

    this.setFormExpanded(false);
    this.setSidebarHidden(this.sidebarPreferenceHidden);
    this.contextTrail.set('context', this.getOptimisticContext(appName, options));

    this.listenTo(pageApp, 'context:change', this.updateContextTrail);

    const startOptions = {
      ...options,
      layoutState: this.layoutState,
      patient: this.patient,
      region: this.getView().getRegion('content'),
    };

    // Outgoing pages unsubscribe only their own resources, retaining this
    // patient baseline while the incoming page prepares its subscriptions.
    Radio.request('ws', 'subscribe', this.patient);

    return startOptions;
  },
  startContent(appName, options, signal) {
    const pageApp = this.getChildApp(appName);
    const startOptions = this.prepareContent(appName, pageApp, options);

    this.getChildApp('interactions').stop();

    return this.switchTo(appName, {
      signal,
      restart: true,
      options: startOptions,
    }).catch(error => {
      // Failure handlers receive the same shared context as application startup.
      return this.handleContentStartFailure(pageApp, startOptions, error);
    });
  },
  // The feed owns its loading/error shell and restarts itself, so the host
  // retains it through initial request supersession and recoverable failures
  // instead of selecting it with switchTo().
  startInteractions(interactionsApp, options) {
    const startOptions = this.prepareContent('interactions', interactionsApp, options);
    this.clear();

    // The shell is ready immediately; the feed owns its requests and retries.
    interactionsApp.start(startOptions).catch(error => this.handleContentStartFailure(interactionsApp, startOptions, error));
  },
  handleContentStartFailure(pageApp, options, error) {
    if (!pageApp.handleStartFailure) return handleErrors(error);

    try {
      return pageApp.handleStartFailure(options, error);
    } catch(unhandledError) {
      return handleErrors(unhandledError);
    }
  },
  setSidebarHidden(isHidden) {
    const layout = this.getView();

    const shouldHide = !layout.isSidebarFixed()
      && (layout.isSidebarDrawer() && !this._isTogglingPatientSidebar ? true : isHidden);

    this.layoutState.set('sidebarHidden', shouldHide);
  },
  setFormExpanded(isExpanded) {
    this.layoutState.set('formExpanded', isExpanded);
  },
  onChangeFormExpanded() {
    this.setSidebarHidden(this.getCurrentSidebarPreferenceHidden());
    this.renderFormExpandedState();
  },
  getCurrentSidebarPreferenceHidden() {
    return this.layoutState.get('formExpanded') ?
      this.expandedSidebarPreferenceHidden :
      this.sidebarPreferenceHidden;
  },
  renderFormExpandedState() {
    Radio.request('nav', 'setMinimized', this.layoutState.get('formExpanded'));
  },
  togglePatientSidebar() {
    const isHidden = !this.getView().isSidebarHidden();
    this.setSidebarPreferenceHidden(isHidden);
    this._isTogglingPatientSidebar = true;
    this.setCurrentPatientSidebarHidden(isHidden);
    this._isTogglingPatientSidebar = false;
  },
  getSidebarPreferenceKey() {
    return `isPatientSidebarHidden_${ this.currentUser.id }`;
  },
  getExpandedSidebarPreferenceKey() {
    return `isExpandedPatientSidebarHidden_${ this.currentUser.id }`;
  },
  getExpandedSidebarPreferenceHidden() {
    const stored = sessionStore.get(this.getExpandedSidebarPreferenceKey());

    return stored === undefined ? true : !!stored;
  },
  setSidebarPreferenceHidden(isHidden) {
    if (this.layoutState.get('formExpanded')) {
      this.expandedSidebarPreferenceHidden = isHidden;
      sessionStore.set(this.getExpandedSidebarPreferenceKey(), isHidden);
      return;
    }

    this.sidebarPreferenceHidden = isHidden;
    localStore.set(this.getSidebarPreferenceKey(), isHidden);
  },
  setCurrentPatientSidebarHidden(isHidden) {
    this.setSidebarHidden(isHidden);
  },
  onChangeSidebarLayout({ isSidebarDrawer, isSidebarFixed }) {
    if (isSidebarFixed) {
      this.layoutState.set('sidebarHidden', false);
      return;
    }

    if (isSidebarDrawer) {
      this.layoutState.set('sidebarHidden', true);
      return;
    }

    this.setCurrentPatientSidebarHidden(this.getCurrentSidebarPreferenceHidden());
  },
  closePatientSidebarDrawer() {
    this._isTogglingPatientSidebar = true;
    this.setCurrentPatientSidebarHidden(true);
    this._isTogglingPatientSidebar = false;
    this.getView().focusSidebarToggle();
  },
  getOptimisticContext(page, options) {
    const previous = this.contextTrail.get('context') || {};
    const context = { page };

    if (page === 'workflow') {
      context.status = options.status;
      return context;
    }

    this.addOptimisticResource(context, previous, 'flow', options.flowId);
    this.addOptimisticResource(context, previous, 'action', options.actionId);
    this.addOptimisticResource(context, previous, 'form', options.formId);

    return context;
  },

  addOptimisticResource(context, previous, resource, id) {
    if (!id) return;

    const idKey = `${ resource }Id`;
    const nameKey = `${ resource }Name`;

    context[idKey] = id;
    if (id === previous[idKey] && previous[nameKey]) {
      context[nameKey] = previous[nameKey];
    }
  },

  updateContextTrail(context) {
    this.contextTrail.set('context', context);
  },

  showPatientSidebar() {
    const sidebar = this.getChildApp('patientSidebar');

    sidebar.start({
      patient: this.patient,
      region: this.getView().getRegion('sidebar'),
    }).catch(error => {
      sidebar.stop();
      handleErrors(error);
    });
  },
});
