import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import 'scss/modules/buttons.scss';
import 'scss/modules/card-list.scss';

import intl from 'js/i18n';
import stopEventPropagation from 'js/utils/stop-event-propagation';

import { CheckView, StateComponent, CardOwnerComponent, CardDueView, CardTimeComponent, FormButton, DetailsTooltip } from 'js/apps/patients/shared/actions_views';
import { ReadOnlyStateView, ReadOnlyOwnerView, ReadOnlyDueDateView, ReadOnlyDueTimeView } from 'js/apps/patients/shared/read-only_views';
import ActionItemTemplate from './action-item.hbs';

import 'scss/domain/work-card.scss';
import 'scss/domain/action-card.scss';
import './worklist-list.scss';

const ActionEmptyView = View.extend({
  className: 'card-list__empty',
  attributes: {
    role: 'listitem',
  },
  template: hbs`<h2>{{ @intl.patients.worklist.actionViews.actionEmptyView }}</h2>`,
});

const ActionItemView = View.extend({
  className: 'work-card action-card worklist-list__item worklist-list__action-item',
  attributes: {
    role: 'listitem',
  },
  template: ActionItemTemplate,
  regions: {
    check: '[data-check-region]',
    state: '[data-state-region]',
    owner: '[data-owner-region]',
    dueDate: '[data-due-date-region]',
    dueTime: '[data-due-time-region]',
    form: '[data-form-region]',
    details: '[data-details-region]',
  },
  templateContext() {
    const state = this.model.getState();

    return {
      isOverdue: this.model.isOverdue(),
      state: state.get('name'),
      stateOptions: state.get('options'),
      flowName: this.flow && this.flow.get('name'),
      patient: this.model.getPatient().attributes,
      owner: this.model.getOwner().get('name'),
      attachmentCount: this.model.getFiles().length,
      commentCount: this.model.commentCount(),
      hasMessages: this.model.canHaveMessages(),
      messageCount: this.model.messageCount(),
    };
  },
  initialize({ state, selectedPatientId }) {
    this.state = state;
    this.flow = this.model.getFlow();
    this.selectedPatientId = selectedPatientId;

    this.listenTo(state, {
      'select:multiple': this.showCheck,
      'select:none': this.showCheck,
    });
  },
  modelEvents: {
    'change': 'render',
  },
  events: {
    'click .js-patient': 'onClickPatient',
    'click .js-flow': 'onClickFlow',
    'click .js-primary': 'onClickPrimary',
    'click .js-attachments': 'onClickAttachments',
    'click .js-comments': 'onClickComments',
    'click .js-messages': 'onClickMessages',
    'click .js-no-click': stopEventPropagation,
    'click .js-action-surface': 'onClickSurface',
  },
  ui: {
    patient: '.js-patient',
  },
  navigateToAction(entryTarget) {
    if (this.flow) {
      Radio.request('router', 'navigate:event', 'patient:flow:action', {
        patientId: this.model.getPatient().id,
        flowId: this.flow.id,
        actionId: this.model.id,
      }, {
        info: { entryTarget },
      });
      return;
    }

    Radio.request('router', 'navigate:event', 'patient:action', {
      patientId: this.model.getPatient().id,
      actionId: this.model.id,
    }, {
      info: { entryTarget },
    });
  },
  onClickSurface() {
    this.navigateToAction();
  },
  onClickPatient(event) {
    event.stopImmediatePropagation();
    this.trigger('click:patient', this.model.getPatient(), this);
  },
  onClickFlow(event) {
    event.stopImmediatePropagation();
    Radio.request('router', 'navigate:event', 'patient:flow:focus', {
      patientId: this.model.getPatient().id,
      flowId: this.flow.id,
      actionId: this.model.id,
    });
  },
  onClickPrimary(event) {
    event.stopImmediatePropagation();
    this.navigateToAction();
  },
  onClickAttachments(event) {
    event.stopImmediatePropagation();
    this.navigateToActionSection('attachments');
  },
  onClickComments(event) {
    event.stopImmediatePropagation();
    this.navigateToActionSection('comments');
  },
  onClickMessages(event) {
    event.stopImmediatePropagation();
    this.navigateToActionSection('messages');
  },
  navigateToActionSection(section) {
    this.navigateToAction({ section });
  },
  onRender() {
    this.setPatientSelected(this.selectedPatientId);
    this.showForm();
    this.showDetailsTooltip();

    const canEdit = this.canEdit;
    this.canEdit = !this.model.isFlowDone() && this.model.canEdit();

    this.showCheck();
    this.showState();
    this.showOwner();
    this.showDueDate();
    this.showDueTime();

    if (canEdit !== this.canEdit) {
      if (!this.canEdit) this.toggleSelected(false);
      this.triggerMethod('change:canEdit');
    }
  },
  toggleSelected(isSelected) {
    this.el.classList.toggle('is-selected', isSelected);
  },
  setPatientSelected(patientId) {
    this.selectedPatientId = patientId;
    const isSelected = this.model.getPatient().id === patientId;
    const [patient] = this.getUI('patient');
    patient.classList.toggle('patient-list__patient--selected', isSelected);
    patient.setAttribute('aria-expanded', String(isSelected));
  },
  focusPatient() {
    this.getUI('patient')[0].focus();
  },
  showCheck() {
    if (!this.canEdit) return;
    const isSelected = this.state.isSelected(this.model);
    this.toggleSelected(isSelected);
    const checkView = new CheckView({
      deselectLabel: intl.patients.shared.actionsViews.deselectAction,
      selectLabel: intl.patients.shared.actionsViews.selectAction,
      isSelected,
    });

    this.listenTo(checkView, {
      'select'(domEvent) {
        this.triggerMethod('select', this, !!domEvent.shiftKey);
      },
      'change:isSelected': this.toggleSelected,
    });

    this.showChildView('check', checkView);
  },
  showState() {
    if (!this.canEdit) {
      const readOnlyStateView = new ReadOnlyStateView({ model: this.model });
      this.showChildView('state', readOnlyStateView);
      return;
    }

    this.stateComponent = new StateComponent({ stateId: this.model.getState().id });

    this.listenTo(this.stateComponent, 'change:state', state => {
      this.model.saveState(state);
    });

    this.showChildView('state', this.stateComponent);
  },
  showOwner() {
    if (!this.canEdit) {
      const readOnlyOwnerView = new ReadOnlyOwnerView({ model: this.model });
      this.showChildView('owner', readOnlyOwnerView);
      return;
    }

    const isDisabled = this.model.isDone();
    const program = this.model.getProgram();
    this.ownerComponent = new CardOwnerComponent({
      owner: this.model.getOwner(),
      workspaces: program.getUserWorkspaces(),

      stateOptions: { isDisabled },
    });

    this.listenTo(this.ownerComponent, 'change:owner', owner => {
      this.model.saveOwner(owner);
    });

    this.showChildView('owner', this.ownerComponent);
  },
  showDueDate() {
    if (!this.canEdit) {
      const readOnlyOwnerView = new ReadOnlyDueDateView({ model: this.model });
      this.showChildView('dueDate', readOnlyOwnerView);
      return;
    }

    const isDisabled = this.model.isDone();
    const dueDateView = new CardDueView({
      date: this.model.get('due_date'),

      isDisabled,
      isOverdue: this.model.isOverdue(),
    });

    this.listenTo(dueDateView, 'change:due', date => {
      this.model.saveDueDate(date);
    });

    this.showChildView('dueDate', dueDateView);
  },
  showDueTime() {
    if (!this.canEdit) {
      const readOnlyOwnerView = new ReadOnlyDueTimeView({ model: this.model });
      this.showChildView('dueTime', readOnlyOwnerView);
      return;
    }

    const isDisabled = this.model.isDone() || !this.model.get('due_date');
    this.dueTimeComponent = new CardTimeComponent({
      time: this.model.get('due_time'),

      stateOptions: { isDisabled },
      isOverdue: this.model.isOverdue(),
    });

    this.listenTo(this.dueTimeComponent, 'change:time', time => {
      this.model.saveDueTime(time);
    });

    this.showChildView('dueTime', this.dueTimeComponent);
  },
  showForm() {
    if (!this.model.getForm()) return;

    this.showChildView('form', new FormButton({ model: this.model }));
  },
  showDetailsTooltip() {
    if (!this.model.get('details')) return;

    this.showChildView('details', new DetailsTooltip({ model: this.model }));
  },
});

export {
  ActionEmptyView,
  ActionItemView,
};
