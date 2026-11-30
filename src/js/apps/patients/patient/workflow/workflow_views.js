import { animate } from 'animejs';
import hbs from 'handlebars-inline-precompile';
import { Radio, View, CollectionView, Behavior } from 'marionette';

import 'scss/modules/buttons.scss';
import 'scss/modules/loader.scss';
import 'scss/modules/progress-bar.scss';
import 'scss/modules/card-list.scss';
import 'scss/modules/skeleton.scss';

import { alphaSort } from 'js/utils/sorting';
import stopEventPropagation from 'js/utils/stop-event-propagation';

import { StateComponent, CardOwnerComponent, CardDueView, CardTimeComponent, FormButton, DetailsTooltip } from 'js/apps/patients/shared/actions_views';
import { ReadOnlyStateView, ReadOnlyOwnerView, ReadOnlyDueDateView, ReadOnlyDueTimeView } from 'js/apps/patients/shared/read-only_views';

import ActionItemTemplate from './action-item.hbs';
import ClosedLayoutTemplate from './closed-layout.hbs';
import FlowItemTemplate from './flow-item.hbs';
import LayoutTemplate from './layout.hbs';
import LoadingTemplate from './loading.hbs';

import 'js/apps/patients/shared/action-state.scss';
import 'scss/domain/work-card.scss';
import 'scss/domain/action-card.scss';
import 'scss/domain/flow-card.scss';
import 'scss/domain/patient-list.scss';
import '../patient.scss';
import 'js/apps/patients/shared/patient-pages.scss';

import './workflow-page.scss';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const OpenEmptyView = View.extend({
  className: 'card-list__empty',
  attributes: {
    role: 'listitem',
  },
  template: hbs`<h2>{{ @intl.patients.patient.workflow.workflowViews.openEmptyView }}</h2>`,
});

const ClosedEmptyView = View.extend({
  className: 'card-list__empty',
  attributes: {
    role: 'listitem',
  },
  template: hbs`<h2>{{ @intl.patients.patient.workflow.workflowViews.closedEmptyView }}</h2>`,
});

const WorkflowLoadingView = View.extend({
  className: 'loader workflow-page__loader',
  attributes: {
    'aria-busy': 'true',
    'role': 'status',
  },
  template: LoadingTemplate,
  templateContext() {
    return { items: new Array(2).fill(null) };
  },
});

const RowBehavior = Behavior.extend({
  modelEvents: {
    'change': 'onChange',
  },
  onChange() {
    this.view.render();
  },
});

const StatusBehavior = Behavior.extend({
  modelEvents: {
    'change:_state': 'onChangeState',
  },
  onChangeState() {
    const isVisible = this.view.getOption('status') === 'done' ?
      this.view.model.isDone() :
      !this.view.model.isDone();

    if (!isVisible) {
      animate(this.el, {
        delay: 300,
        opacity: { to: 0, duration: 500 },
        ease: 'outQuad',
        onComplete: () => {
          this.view.triggerMethod('change:visible');
        },
      });

      return;
    }

    this.el.style.opacity = 1;

    this.view.triggerMethod('change:visible');
  },
});

const ActionItemView = View.extend({
  className: 'work-card action-card',
  attributes: {
    role: 'listitem',
  },
  behaviors: [RowBehavior, StatusBehavior],
  regions: {
    details: '[data-details-region]',
    state: '[data-state-region]',
    owner: '[data-owner-region]',
    dueDate: '[data-due-date-region]',
    dueTime: '[data-due-time-region]',
    form: '[data-form-region]',
  },
  template: ActionItemTemplate,
  templateContext() {
    return {
      attachmentCount: this.model.getFiles().length,
      commentCount: this.model.commentCount(),
      hasMessages: this.model.canHaveMessages(),
      messageCount: this.model.messageCount(),
    };
  },
  triggers: {
    'click': 'click',
  },
  events: {
    'click .js-no-click': stopEventPropagation,
    'click .js-primary': 'onClickPrimary',
    'click .js-messages': 'onClickMessages',
  },
  onClick() {
    this.navigateToAction();
  },
  navigateToAction(entryTarget) {
    Radio.request('router', 'navigate:event', 'patient:action', {
      patientId: this.model.getPatient().id,
      actionId: this.model.id,
    }, {
      info: { entryTarget },
    });
  },
  onClickPrimary(event) {
    event.stopPropagation();
    this.navigateToAction();
  },
  onClickMessages(event) {
    event.stopImmediatePropagation();
    this.navigateToAction({ section: 'messages' });
  },
  onRender() {
    this.canEdit = this.model.canEdit();

    this.showDetailsTooltip();
    this.showState();
    this.showOwner();
    this.showDueDate();
    this.showDueTime();
    this.showForm();
  },
  showDetailsTooltip() {
    if (!this.model.get('details')) return;

    this.showChildView('details', new DetailsTooltip({ model: this.model }));
  },
  showState() {
    if (!this.canEdit) {
      this.showChildView('state', new ReadOnlyStateView({ model: this.model }));
      return;
    }

    const stateComponent = new StateComponent({ stateId: this.model.getState().id });

    this.listenTo(stateComponent, 'change:state', state => {
      this.model.saveState(state);
    });

    this.showChildView('state', stateComponent);
  },
  showOwner() {
    if (!this.canEdit) {
      this.showChildView('owner', new ReadOnlyOwnerView({ model: this.model }));
      return;
    }

    const program = this.model.getProgram();
    const isDisabled = this.getOption('status') === 'done';
    const ownerComponent = new CardOwnerComponent({
      owner: this.model.getOwner(),
      workspaces: program.getUserWorkspaces(),

      stateOptions: { isDisabled },
    });

    if (!isDisabled) {
      this.listenTo(ownerComponent, 'change:owner', owner => {
        this.model.saveOwner(owner);
      });
    }

    this.showChildView('owner', ownerComponent);
  },
  showDueDate() {
    if (!this.canEdit) {
      this.showChildView('dueDate', new ReadOnlyDueDateView({ model: this.model }));
      return;
    }

    const isDisabled = this.getOption('status') === 'done';
    const dueDateView = new CardDueView({
      date: this.model.get('due_date'),

      isDisabled,
      isOverdue: this.model.isOverdue(),
    });

    if (!isDisabled) {
      this.listenTo(dueDateView, 'change:due', date => {
        this.model.saveDueDate(date);
      });
    }

    this.showChildView('dueDate', dueDateView);
  },
  showDueTime() {
    if (!this.canEdit) {
      this.showChildView('dueTime', new ReadOnlyDueTimeView({ model: this.model }));
      return;
    }

    const isDisabled = this.getOption('status') === 'done' || !this.model.get('due_date');
    const dueTimeComponent = new CardTimeComponent({
      time: this.model.get('due_time'),

      stateOptions: { isDisabled },
      isOverdue: this.model.isOverdue(),
    });

    if (!isDisabled) {
      this.listenTo(dueTimeComponent, 'change:time', time => {
        this.model.saveDueTime(time);
      });
    }

    this.showChildView('dueTime', dueTimeComponent);
  },
  showForm() {
    if (!this.model.getForm()) return;

    this.showChildView('form', new FormButton({ model: this.model }));
  },
});

const FlowItemView = View.extend({
  className: 'work-card flow-card',
  attributes: {
    role: 'listitem',
  },
  behaviors: [RowBehavior, StatusBehavior],
  regions: {
    state: '[data-state-region]',
    owner: '[data-owner-region]',
  },
  template: FlowItemTemplate,
  triggers: {
    'click': 'click',
  },
  events: {
    'click .js-no-click': stopEventPropagation,
    'click .js-primary': 'onClickPrimary',
  },
  onClick() {
    this.navigateToFlow();
  },
  navigateToFlow() {
    Radio.request('router', 'navigate:event', 'patient:flow', {
      patientId: this.model.getPatient().id,
      flowId: this.model.id,
    });
  },
  onClickPrimary(event) {
    event.stopPropagation();
    this.navigateToFlow();
  },
  onRender() {
    this.canEdit = this.model.canEdit();

    this.showState();
    this.showOwner();
  },
  showState() {
    if (this.getOption('status') !== 'done' || !this.canEdit) {
      this.showChildView('state', new ReadOnlyStateView({ model: this.model }));
      return;
    }

    const stateComponent = new StateComponent({ stateId: this.model.getState().id });

    this.listenTo(stateComponent, 'change:state', state => {
      this.model.saveState(state);
    });

    this.showChildView('state', stateComponent);
  },
  showOwner() {
    if (!this.canEdit) {
      this.showChildView('owner', new ReadOnlyOwnerView({ model: this.model }));
      return;
    }

    const program = this.model.getProgram();
    const isDisabled = this.getOption('status') === 'done';
    const ownerComponent = new CardOwnerComponent({
      owner: this.model.getOwner(),
      workspaces: program.getUserWorkspaces(),

      stateOptions: { isDisabled },
    });

    if (!isDisabled) {
      this.listenTo(ownerComponent, 'change:owner', owner => {
        this.model.saveOwner(owner);
      });
    }

    this.showChildView('owner', ownerComponent);
  },
});

const ListView = CollectionView.extend({
  childViewEvents: {
    'change:visible': 'filter',
  },
  className: 'card-list workflow-page__list',
  attributes: {
    role: 'list',
  },
  initialize({ status }) {
    this.status = status;
    this.emptyView = status === 'done' ? ClosedEmptyView : OpenEmptyView;
  },
  childView(item) {
    if (item.type === 'flows') return FlowItemView;

    return ActionItemView;
  },
  childViewOptions() {
    return { status: this.status };
  },
  viewComparator({ model: modelA }, { model: modelB }) {
    return alphaSort('desc', modelA.get('updated_at'), modelB.get('updated_at'));
  },
  viewFilter({ model }) {
    if (this.status === 'done') return model.isDone();

    return !model.isDone();
  },
});

const LayoutView = View.extend({
  className: 'patient__content patient__content--scroll flex-region',
  regions() {
    const regions = {
      content: {
        el: '[data-content-region]',
        replaceElement: true,
      },
    };

    if (this.getOption('status') === 'notDone') {
      regions.addWorkflow = '[data-add-workflow-region]';
    }

    return regions;
  },
  ui: {
    loading: '.js-loading',
  },
  getTemplate() {
    if (this.getOption('status') === 'done') return ClosedLayoutTemplate;

    return LayoutTemplate;
  },
  triggers: {
    'click .js-interactions': 'click:interactions',
    'click .js-workflow-closed': 'click:closed',
    'click .js-workflow-open': 'click:open',
  },
  onClickInteractions() {
    Radio.request('router', 'navigate:event', 'patient:interactions', { patientId: this.model.id });
  },
  onClickClosed() {
    Radio.request('router', 'navigate:event', 'patient:workflow:closed', { patientId: this.model.id });
  },
  onClickOpen() {
    Radio.request('router', 'navigate:event', 'patient:workflow', { patientId: this.model.id });
  },
  onRender() {
    if (this.getOption('status') === 'done' || window.matchMedia(REDUCED_MOTION_QUERY).matches) return;

    this.listenToOnce(this.getRegion('content'), 'before:empty', this.stopLoadingAnimation);
    this.loadingAnimation = animate(this.ui.loading[0], {
      opacity: { from: 0.5, duration: 400 },
      loop: Infinity,
      ease: 'inOutSine',
      alternate: true,
    });
  },
  onBeforeRender() {
    this.stopLoadingAnimation();
  },
  onBeforeDestroy() {
    this.stopLoadingAnimation();
  },
  stopLoadingAnimation() {
    if (!this.loadingAnimation) return;

    this.loadingAnimation.cancel();
    this.loadingAnimation = null;
  },
});

export {
  ListView,
  LayoutView,
  WorkflowLoadingView,
};
