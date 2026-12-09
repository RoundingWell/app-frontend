import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import { getDeliveryFailure } from 'js/apps/patients/shared/interactions/display';
import MessageCardView from 'js/apps/patients/shared/messaging/message-card_view';

import './interaction-message.scss';

export function getCardMessage(model) {
  if (model.get('channel') !== 'message') return;

  const message = model.getMessage();
  if (!message?.has('direction')) return;

  return message;
}

const InteractionMessageView = View.extend({
  tagName: 'li',
  className: 'patient-interactions__message',
  template: hbs`<div data-card-region></div>`,
  regions: {
    card: {
      el: '[data-card-region]',
      replaceElement: true,
    },
  },
  // Only the failure can change; updating it in place keeps "Show more" expanded.
  modelEvents: {
    'change:metadata': 'updateDeliveryFailure',
  },
  stateEvents: {
    'change:interactionId': 'updateSelection',
  },
  initialize() {
    // The day list regroups when a text's status changes, e.g. it fails or a scheduled text goes out.
    this.listenTo(getCardMessage(this.model), 'change', () => this.triggerMethod('change:message'));
  },
  onRender() {
    const message = getCardMessage(this.model);

    this.showChildView('card', new MessageCardView({
      tagName: 'div',
      model: message,
      patient: Radio.request('entities', 'patients:model', this.getOption('patientId')),
      action: this.model.getAction(),
      flow: this.model.getFlow(),
      // A failure can arrive on the interaction (metadata.failed_at) instead of the text.
      deliveryFailure: getDeliveryFailure(this.model),
    }));

    this.updateSelection();
  },
  updateDeliveryFailure() {
    this.getChildView('card').setDeliveryFailure(getDeliveryFailure(this.model));
  },
  setGrouping(continuation, continues) {
    this.getChildView('card').setGrouping(continuation, continues);
  },
  setCardSelected(selected) {
    this.getChildView('card').setSelected(selected);
  },
  isSelectedInteraction() {
    return this.model.id === this.getState().get('interactionId');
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

export default InteractionMessageView;
