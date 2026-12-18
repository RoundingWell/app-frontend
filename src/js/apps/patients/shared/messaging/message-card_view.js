import { Radio, View } from 'marionette';

import { getMessageFailure, getMessageSender, getSendStatus, isAutoReply, isScheduled } from './message-display';

import MessageCardTemplate from './message-card.hbs';

import './message-card.scss';

const MessageCardView = View.extend({
  tagName: 'li',
  className() {
    const newClass = this.model.get('send_status') === 'sending' ? ' messaging-card--new' : '';

    return `messaging-card messaging-card--${ this.model.get('direction') }${ newClass }`;
  },
  template: MessageCardTemplate,
  modelEvents: { change: 'render' },
  ui: { work: '.js-work', body: '.js-body', showMore: '.js-show-more' },
  triggers: { 'click @ui.work': 'click:work', 'click @ui.showMore': 'click:show:more', 'animationend': 'animation:end' },
  templateContext() {
    const body = this.model.get('body');

    return {
      senderName: getMessageSender(this.model, this.getOption('patient')),
      isScheduled: isScheduled(this.model),
      isAutoReply: isAutoReply(this.model),
      sendStatus: getSendStatus(this.model),
      deliveryFailure: this.getOption('deliveryFailure') || getMessageFailure(this.model),
      timestamp: this.model.getTimestamp(),
      // Same rule as long call notes on the Interactions page (FE-241).
      collapsible: body?.length > 900,
      expanded: this.isExpanded,
      bodyId: `message-body-${ this.cid }`,
      workName: this.getWorkName(),
    };
  },
  // On Interactions the interaction's action is given; the text's actions are not loaded there.
  // On an action page, a text on several actions links to none on the current action, else to its oldest action.
  getWorkAction() {
    const currentActionId = this.getOption('currentActionId');
    if (!currentActionId) return this.getOption('action');

    const actions = this.model.getActions();

    return actions.get(currentActionId) || actions.first();
  },
  getWorkName() {
    const action = this.getWorkAction();
    if (!action) return this.getOption('flow')?.get('name');
    if (action.id === this.getOption('currentActionId')) return;

    return action.get('name');
  },
  setDeliveryFailure(deliveryFailure) {
    this.options.deliveryFailure = deliveryFailure;
    this.render();
  },
  setSelected(selected) {
    this.el.classList.toggle('messaging-card--selected', selected);
  },
  // Same as the Interactions page's selected item (`InteractionMessageView.focusInteraction`).
  focusCard() {
    this.el.tabIndex = -1;
    this.el.scrollIntoView({ block: 'center' });
    this.el.focus({ preventScroll: true });
  },
  setGrouping(continuation, continues) {
    this.el.classList.toggle('messaging-card--continuation', continuation);
    this.el.classList.toggle('messaging-card--continues', continues);
  },
  onRender() {
    this.el.classList.toggle('messaging-card--scheduled', isScheduled(this.model));
    this.el.classList.toggle('messaging-card--auto-reply', isAutoReply(this.model));
  },
  // The fade-in runs once; later renders must not replay it.
  onAnimationEnd() {
    this.el.classList.remove('messaging-card--new');
  },
  onClickShowMore() {
    this.isExpanded = true;
    this.render();
    this.getUI('body')[0].focus({ preventScroll: true });
  },
  onClickWork() {
    const patientId = this.getOption('patient').id;
    const action = this.getWorkAction();

    if (!action) {
      Radio.request('router', 'navigate:event', 'patient:flow', {
        patientId,
        flowId: this.getOption('flow').id,
      });
      return;
    }

    const flow = action.getFlow();
    const actionId = action.id;
    const entryTarget = { section: 'messages', messageId: this.model.id };

    if (!flow) {
      Radio.request('router', 'navigate:event', 'patient:action', { patientId, actionId }, {
        info: { entryTarget },
      });
      return;
    }

    Radio.request('router', 'navigate:event', 'patient:flow:action', {
      patientId,
      flowId: flow.id,
      actionId,
    }, {
      info: { entryTarget },
    });
  },
});

export default MessageCardView;
