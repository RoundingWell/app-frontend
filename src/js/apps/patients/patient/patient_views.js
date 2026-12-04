import { Radio, View } from 'marionette';

import 'scss/modules/buttons.scss';

import i18n from 'js/i18n';

import PreloadRegion from 'js/regions/preload_region';

import ContextTrailTemplate from './context-trail.hbs';
import LayoutTemplate from './layout.hbs';

import './patient.scss';

export const intl = i18n.patients.patient.patientViews;

const PATIENT_SIDEBAR_DRAWER_QUERY = '(width <= 720px)';
const PATIENT_SIDEBAR_FIXED_QUERY = '(width >= 2240px)';

const ContextTrailView = View.extend({
  tagName: 'nav',
  className: 'patient__context-trail',
  attributes: {
    'aria-label': intl.contextTrailLabel,
  },
  template: ContextTrailTemplate,
  triggers: {
    'click .js-back': 'click:back',
    'click .js-patient': 'click:patient',
    'click .js-flow': 'click:flow',
  },
  modelEvents: {
    'change:first_name change:last_name': 'render',
  },
  onClickBack() {
    Radio.request('history', 'go:latestList');
  },
  initialize({ contextTrail }) {
    this.contextTrail = contextTrail;
    this.listenTo(contextTrail, 'change:context', this.render);
  },
  onClickPatient() {
    Radio.request('router', 'navigate:event', 'patient:workflow', { patientId: this.model.id });
  },
  onClickFlow() {
    const { flowId } = this.contextTrail.get('context');
    Radio.request('router', 'navigate:event', 'patient:flow', {
      patientId: this.model.id,
      flowId,
    });
  },
  templateContext() {
    const context = this.contextTrail.get('context') || {};
    const { page, flowName, actionName, formName } = context;

    return {
      hasLatestList: Radio.request('history', 'has:latestList'),
      isInteractions: page === 'interactions',
      isPatientCurrent: page !== 'interactions' && !flowName && !actionName && !formName,
      isFlowCurrent: !!flowName && !actionName && !formName,
      ...context,
    };
  },
});

const LayoutView = View.extend({
  className() {
    const layoutState = this.getOption('layoutState');
    const isSidebarHidden = !this.isSidebarFixed()
      && (layoutState.get('sidebarHidden') || this.isSidebarDrawer());
    const stateClasses = [
      isSidebarHidden && 'patient__frame--sidebar-hidden',
    ].filter(Boolean).join(' ');

    return `patient__frame${ stateClasses ? ` ${ stateClasses }` : '' }`;
  },
  events: {
    'keydown': 'onPatientFrameKeydown',
  },
  template: LayoutTemplate,
  regions: {
    contextTrail: {
      el: '[data-context-trail-region]',
      replaceElement: true,
    },
    sidebar: '[data-sidebar-region]',
    content: {
      el: '[data-content-region]',
      regionClass: PreloadRegion,
      replaceElement: true,
    },
  },
  initialize() {
    this.layoutState = this.getOption('layoutState');
    this._isSidebarDrawer = this.isSidebarDrawer();
    this._isSidebarFixed = this.isSidebarFixed();

    if (this._isSidebarFixed) {
      this.layoutState.set('sidebarHidden', false);
    } else if (this._isSidebarDrawer) {
      this.layoutState.set('sidebarHidden', true);
    }

    this.listenTo(this.layoutState, {
      'change:formExpanded': this.renderFormExpandedState,
      'change:sidebarHidden': this.renderSidebarState,
    });
    this.listenTo(Radio.channel('user-activity'), 'window:resize', this.onPatientWindowResize);
  },
  onRender() {
    this.renderSidebarState();
    this.renderFormExpandedState();
    this.showChildView('contextTrail', new ContextTrailView({
      model: this.model,
      contextTrail: this.getOption('contextTrail'),
    }));
  },
  renderSidebarState() {
    const isHidden = this.isSidebarHidden();
    const sidebarButton = this.ui.sidebarButton[0];

    this.el.classList.toggle('patient__frame--sidebar-hidden', isHidden);
    sidebarButton.hidden = this.isSidebarFixed();
    sidebarButton.classList.toggle('is-selected', !isHidden);
    sidebarButton.setAttribute('aria-expanded', String(!isHidden));
  },
  isSidebarHidden() {
    return !this.isSidebarFixed() && this.layoutState.get('sidebarHidden');
  },
  isSidebarDrawer() {
    return window.matchMedia(PATIENT_SIDEBAR_DRAWER_QUERY).matches;
  },
  isSidebarFixed() {
    return window.matchMedia(PATIENT_SIDEBAR_FIXED_QUERY).matches;
  },
  focusSidebarToggle() {
    this.ui.sidebarButton[0].focus();
  },
  onPatientFrameKeydown(event) {
    if (event.key !== 'Escape' || !this.isSidebarDrawer() || this.isSidebarHidden()) return;

    event.preventDefault();
    this.triggerMethod('close:sidebar-drawer');
  },
  onPatientWindowResize() {
    const isSidebarDrawer = this.isSidebarDrawer();
    const isSidebarFixed = this.isSidebarFixed();

    if (isSidebarDrawer === this._isSidebarDrawer && isSidebarFixed === this._isSidebarFixed) return;

    const wasSidebarDrawer = this._isSidebarDrawer;
    this._isSidebarDrawer = isSidebarDrawer;
    this._isSidebarFixed = isSidebarFixed;
    this.triggerMethod('change:sidebar-layout', {
      isSidebarDrawer,
      isSidebarFixed,
      wasSidebarDrawer,
    });
    this.renderSidebarState();
  },
  triggers: {
    'click @ui.sidebarButton': 'click:sidebarButton',
  },
  ui: {
    sidebarButton: '.js-sidebar-button',
  },
  renderFormExpandedState() {
    this.el.classList.toggle('patient__frame--form-expanded', this.layoutState.get('formExpanded'));
  },
  templateContext() {
    const sidebarHidden = this.layoutState.get('sidebarHidden');

    return {
      sidebarExpanded: String(!sidebarHidden),
      sidebarHidden,
    };
  },
});

export {
  LayoutView,
};
