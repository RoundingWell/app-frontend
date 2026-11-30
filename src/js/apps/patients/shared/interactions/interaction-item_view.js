import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import { Radio, View } from 'marionette';

import i18n from 'js/i18n';

import { isScheduled } from 'js/apps/patients/shared/messaging/message-display';

import { getDeliveryFailure, getInteractionIcon, getInteractionChannelLabel, hasInteractionChannelHeading, getInteractionSummary, getInteractionDescription, getInteractionViaLabel, hasInteractionCardContent } from './display';
import InteractionItemTemplate from './interaction-item.hbs';

import './interaction-item.scss';

dayjs.extend(timezonePlugin);

const intl = i18n.patients.shared.interactions.interactionItemView;
const VISIT_CLASSES = { E: intl.emergency, I: intl.inpatient, O: intl.outpatient, V: intl.observation, Obs: intl.observation, OBS: intl.observation };

function getWorkName(model) {
  const action = model.getAction();
  const flow = action?.getFlow() || model.getFlow();
  const actionName = action?.get('name');
  const flowName = flow?.get('name');
  return actionName && flowName ? `${ flowName }: ${ actionName }` : actionName || flowName;
}

const InteractionItemView = View.extend({
  tagName: 'li',
  className() {
    return `patient-interactions__item patient-interactions__item--${ this.model.get('channel') }`;
  },
  template: InteractionItemTemplate,
  ui: { action: '.js-action', interaction: '.js-interaction', noteText: '.js-note-text', showMore: '.js-show-more' },
  triggers: {
    'click @ui.action': 'click:action',
    'click @ui.interaction': 'click:interaction',
    'click @ui.showMore': 'click:show:more',
  },
  modelEvents: { change: 'render' },
  onClickShowMore() {
    this.noteExpanded = true;
    this.render();
    this.getUI('noteText')[0].focus({ preventScroll: true });
  },
  setGrouping(continuation, continues) {
    this.el.classList.toggle('patient-interactions__item--continuation', continuation);
    this.el.classList.toggle('patient-interactions__item--continues', continues);
  },
  onClickInteraction() {
    Radio.request('router', 'navigate:event', 'patient:interaction', {
      patientId: this.getOption('patientId'),
      interactionId: this.model.id,
    });
  },
  onClickAction() {
    const action = this.model.getAction();
    const flow = action?.getFlow() || this.model.getFlow();
    const patientId = this.getOption('patientId');

    if (!action?.get('name')) {
      Radio.request('router', 'navigate:event', 'patient:flow', {
        patientId,
        flowId: flow.id,
      });
      return;
    }
    if (!flow) {
      Radio.request('router', 'navigate:event', 'patient:action', {
        patientId,
        actionId: action.id,
      });
      return;
    }
    Radio.request('router', 'navigate:event', 'patient:flow:action', {
      patientId,
      flowId: flow.id,
      actionId: action.id,
    });
  },
  // Only Activity shows a text here; the Interactions page shows texts as message cards.
  isScheduledText() {
    const message = this.model.getMessage();
    return !!this.getOption('activity') && !!message && isScheduled(message);
  },
  hasCollapsibleNote(summary) {
    return this.model.getChannelGroup() === 'calls' && !this.getOption('activity') && summary?.length > 900;
  },
  templateContext() {
    const metadata = this.model.get('metadata') || {};
    const timestamp = this.model.getTimestamp();
    const group = this.model.getChannelGroup();
    const appointmentDate = group === 'appointments' ? this.getAppointmentDate(timestamp, metadata.timezone) : undefined;
    const viaLabel = getInteractionViaLabel(this.model);
    const summary = getInteractionSummary(this.model);
    return {
      timestamp,
      group,
      icon: getInteractionIcon(this.model),
      channelLabel: getInteractionChannelLabel(this.model),
      hasChannelHeading: hasInteractionChannelHeading(this.model),
      description: getInteractionDescription(this.model),
      summary,
      hasCardContent: hasInteractionCardContent(this.model),
      viaLabel,
      timeSeparator: viaLabel || group === 'appointments',
      timeDate: appointmentDate || timestamp,
      appointmentDate,
      appointmentStatus: this.model.getAppointmentStatus(),
      appointmentTimezone: this.getAppointmentTimezone(appointmentDate, metadata.timezone),
      hasDuration: this.model.hasDuration(),
      patientClass: VISIT_CLASSES[metadata.patient_class] || metadata.patient_class,
      hasVisitHeading: metadata.patient_class || metadata.facility,
      dateOnlyDischarge: /^\d{4}-\d{2}-\d{2}$/.test(metadata.discharged_at),
      activity: this.getOption('activity'),
      collapsibleNote: this.hasCollapsibleNote(summary),
      noteExpanded: this.noteExpanded,
      noteId: `interaction-note-${ this.cid }`,
      timeFormat: this.getOption('activity') ? 'AT_TIME' : 'TIME',
      workName: this.getWorkLink(),
      deliveryFailure: getDeliveryFailure(this.model),
      isScheduled: this.isScheduledText(),
    };
  },
  getAppointmentDate(timestamp, timezone) {
    if (!timestamp) return;
    return timezone ? dayjs(timestamp).tz(timezone) : dayjs(timestamp);
  },
  getAppointmentTimezone(date, timezone) {
    if (!date || !timezone || timezone === dayjs.tz.guess()) return;
    return date.offsetName('short');
  },
  getWorkLink() {
    if (this.getOption('activity')) return;
    return getWorkName(this.model);
  },
  stateEvents() {
    if (!this.getOption('state')) return;
    return { 'change:interactionId': 'updateSelection' };
  },
  isSelectedInteraction() {
    if (!this.getOption('state')) return false;
    return this.model.id === this.getState().get('interactionId');
  },
  onRender() {
    this.el.classList.toggle('patient-interactions__item--scheduled', this.isScheduledText());
    this.updateSelection();
  },
  updateSelection() {
    const selected = this.isSelectedInteraction();
    this.el.classList.toggle('is-selected', selected);
    if (!selected) {
      this.el.removeAttribute('tabindex');
      return;
    }
    this.el.tabIndex = -1;
  },
  onAttach() {
    if (this.didFocusInteraction || !this.isSelectedInteraction()) return;
    this.focusInteraction();
  },
  focusInteraction() {
    this.didFocusInteraction = true;
    this.el.scrollIntoView({ block: 'center' });
    this.el.focus({ preventScroll: true });
  },
});

export default InteractionItemView;
