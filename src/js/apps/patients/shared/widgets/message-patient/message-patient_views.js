import dayjs from 'dayjs';
import hbs from 'handlebars-inline-precompile';
import { Radio, View, CollectionView } from 'marionette';

import 'scss/modules/loader.scss';
import 'scss/modules/skeleton.scss';

import { alphaSort } from 'js/utils/sorting';

import '../widgets.scss';
import './message-patient.scss';

const MessagePatientActionView = View.extend({
  tagName: 'li',
  className: 'message-patient__action',
  template: hbs`
    <button class="message-patient__action-link js-action" type="button">
      <span class="message-patient__action-name">{{ name }}</span>
      <span class="message-patient__action-details">{{ stateName }}{{#if due_date}} · {{#if isDueToday}}{{formatDateTime due_time "TIME" inputFormat="HH:mm:ss"}}{{else}}{{formatDateTime due_date "SHORT" inputFormat="YYYY-MM-DD"}}{{/if}}{{/if}}</span>
    </button>
  `,
  ui: { action: '.js-action' },
  triggers: { 'click @ui.action': 'click:action' },
  modelEvents: { change: 'render' },
  onClickAction() {
    Radio.request('router', 'navigate:event', 'patient:action', {
      patientId: this.getOption('patientId'),
      actionId: this.model.id,
    });
  },
  templateContext() {
    const dueTime = this.model.get('due_time');

    return {
      stateName: this.model.getState().get('name'),
      isDueToday: dueTime && dayjs(this.model.get('due_date')).isSame(dayjs(), 'day'),
    };
  },
});

const MessagePatientActionsView = CollectionView.extend({
  className: 'message-patient__actions',
  template: hbs`
    <div class="widgets__heading">{{ @intl.patients.shared.widgets.messagePatientViews.openMessageActions }}</div>
    <ul class="message-patient__action-list" data-actions-region></ul>
  `,
  childViewContainer: '[data-actions-region]',
  childView: MessagePatientActionView,
  collectionEvents: { 'change:due_date change:due_time': 'sort' },
  viewComparator(viewA, viewB) {
    const dueA = viewA.model.get('due_date');
    const dueB = viewB.model.get('due_date');

    if (dueA === dueB) return alphaSort('asc', viewA.model.get('due_time'), viewB.model.get('due_time'), '24');

    return alphaSort('asc', dueA, dueB, '9999');
  },
  childViewOptions() {
    return { patientId: this.getOption('patientId') };
  },
});

const MessagePatientView = View.extend({
  className: 'message-patient',
  template: hbs`
    <div class="widgets__heading">{{ @intl.patients.shared.widgets.messagePatientViews.texting }}</div>
    <div class="message-patient__opt-in">
      {{~#if status}}
        {{#if isOptedOut}}<span class="message-patient__opted-out">{{ @intl.patients.shared.widgets.messagePatientViews.optedOut }}</span>{{else if isTextsOn}}<span>{{ @intl.patients.shared.widgets.messagePatientViews.textsOn }}</span>{{else}}<span>{{ @intl.patients.shared.widgets.messagePatientViews.textsOff }}</span>{{/if}}
        {{#if phone}}<span class="message-patient__phone">{{formatPhoneNumber phone}}</span>{{/if}}
      {{else}}{{ @intl.patients.shared.widgets.messagePatientViews.noTextingNumber }}{{/if~}}
    </div>
    <div data-actions-region></div>
    {{#if canMessagePatient}}<button class="button button--primary message-patient__button js-message-patient" type="button" {{#unless isTextsOn}}disabled{{/unless}}>{{far "paper-plane-top"}}<span>{{ @intl.patients.shared.widgets.messagePatientViews.messagePatient }}</span></button>{{/if}}
  `,
  regions: { actions: '[data-actions-region]' },
  ui: { messagePatient: '.js-message-patient' },
  triggers: { 'click @ui.messagePatient': 'click:messagePatient' },
  collectionEvents: {
    'change:_state': 'onChangeActionState',
    'update': 'showActions',
  },
  templateContext() {
    const { phone, status } = this.getOption('messaging');

    return {
      phone,
      status,
      isOptedOut: status === 'opted_out',
      isTextsOn: status === 'texts_on',
      canMessagePatient: this.getOption('canMessagePatient'),
    };
  },
  setMessagePatientDisabled(isDisabled) {
    this.getUI('messagePatient')[0].disabled = isDisabled;
  },
  onChangeActionState(action) {
    if (action.isDone()) this.collection.remove(action);
  },
  showActions() {
    if (!this.collection.length) {
      this.getRegion('actions').empty();
      return;
    }

    if (this.getRegion('actions').hasView()) return;

    this.showChildView('actions', new MessagePatientActionsView({
      collection: this.collection,
      patientId: this.getOption('patientId'),
    }));
  },
  onRender() {
    this.showActions();
  },
});

const MessagePatientLoadingView = View.extend({
  className: 'loader message-patient__loading',
  attributes: { 'role': 'status', 'aria-busy': 'true' },
  template: hbs`
    <span class="loader__text">{{ @intl.patients.shared.widgets.messagePatientViews.loading }}</span>
    <div aria-hidden="true">
      <span class="skeleton-loading__shape message-patient__loading-line"></span>
      <span class="skeleton-loading__shape message-patient__loading-line"></span>
    </div>
  `,
});

const MessagePatientErrorView = View.extend({
  className: 'message-patient__error',
  attributes: { role: 'alert' },
  template: hbs`{{ @intl.patients.shared.widgets.messagePatientViews.loadError }}`,
});

export { MessagePatientView, MessagePatientLoadingView, MessagePatientErrorView };
