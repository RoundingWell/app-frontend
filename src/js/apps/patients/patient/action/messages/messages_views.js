import Backbone from 'backbone';
import dayjs from 'dayjs';
import { each, filter, groupBy, map, some } from 'underscore';
import hbs from 'handlebars-inline-precompile';
import { View, CollectionView } from 'marionette';

import 'scss/modules/buttons.scss';

import { prefersReducedMotion } from 'js/utils/accessibility/reduced-motion';

import InteractionDateControlView from 'js/apps/patients/shared/interactions/date-control_view';
import ComposerView from 'js/apps/patients/shared/messaging/composer_view';
import MessageCardView from 'js/apps/patients/shared/messaging/message-card_view';
import { updateCardGroups } from 'js/apps/patients/shared/messaging/card-groups';
import { canGroupMessages, isScheduled } from 'js/apps/patients/shared/messaging/message-display';

import LayoutTemplate from './layout.hbs';

import './messages.scss';

const DayMessagesView = CollectionView.extend({
  tagName: 'ol',
  className: 'messaging-history__messages',
  childView: MessageCardView,
  collectionEvents: {
    change: 'updateGrouping',
  },
  onRenderChildren() {
    this.updateGrouping();
  },
  updateGrouping() {
    const patient = this.getOption('patient');

    updateCardGroups(this, (left, right) => canGroupMessages(left, right, patient), group => {
      const isSelected = some(group, card => card.model === this.selectedMessage);
      each(group, card => card.setSelected(isSelected));
    });
  },
  selectMessage(message) {
    this.selectedMessage = message;
    this.updateGrouping();
  },
});

const DayView = View.extend({
  tagName: 'li',
  className: 'messaging-history__day',
  template: hbs`
    <div class="messaging-history__date{{#if isToday}} messaging-history__date--today{{/if}}" data-date-region></div>
    <ol class="messaging-history__messages" data-messages-region></ol>
  `,
  regions: {
    date: '[data-date-region]',
    messages: {
      el: '[data-messages-region]',
      replaceElement: true,
    },
  },
  childViewTriggers: {
    'select:date': 'select:date',
  },
  templateContext() {
    return { isToday: dayjs(this.model.id).isSame(dayjs(), 'day') };
  },
  onRender() {
    this.showChildView('date', new InteractionDateControlView({ model: this.model }));
    this.showChildView('messages', new DayMessagesView({
      collection: this.model.get('messages'),
      patient: this.getOption('patient'),
      childViewOptions: {
        patient: this.getOption('patient'),
        currentActionId: this.getOption('currentActionId'),
      },
    }));
  },
});

const DayListView = CollectionView.extend({
  tagName: 'ol',
  className: 'messaging-history__days',
  childView: DayView,
  childViewTriggers: {
    'select:date': 'select:date',
  },
  getCurrentDate(top) {
    let date = this.collection.first()?.id;

    this.children.each(view => {
      if (Math.round(view.el.getBoundingClientRect().top) <= Math.round(top)) date = view.model.id;
    });

    return date;
  },
  childViewOptions() {
    return {
      patient: this.getOption('patient'),
      currentActionId: this.getOption('currentActionId'),
    };
  },
});

const MessagesPagingView = View.extend({
  template: hbs`
    {{#if hasOlder}}<button class="button button--text messaging-history__older js-older" type="button"{{#if isLoading}} disabled{{/if}}>{{ @intl.patients.patient.action.messages.messagesViews.older }}</button>{{/if}}
    {{#if isBeginning}}<p class="messaging-history__beginning js-beginning">{{formatMessage (intlGet "patients.patient.action.messages.messagesViews.beginning") name=patientName}}</p>{{/if}}
    <p class="messaging-history__status" role="status">{{#if hasError}}{{ @intl.patients.patient.action.messages.messagesViews.olderError }}{{else if isEmpty}}{{ @intl.patients.patient.action.messages.messagesViews.empty }}{{/if}}</p>
  `,
  ui: {
    older: '.js-older',
  },
  triggers: {
    'click @ui.older': 'click:older',
  },
  createState() {
    return new Backbone.Model({ hasOlder: false, isEmpty: false, isLoading: false, hasError: false });
  },
  stateEvents: {
    change: 'render',
  },
  templateContext() {
    const { hasOlder, isEmpty, isLoading, hasError } = this.getState().attributes;
    const patient = this.getOption('patient');

    return {
      hasOlder,
      isEmpty,
      isLoading,
      hasError,
      isBeginning: !hasOlder && !isEmpty,
      patientName: `${ patient.get('first_name') } ${ patient.get('last_name') }`,
    };
  },
});

const MessagesErrorView = View.extend({
  className: 'messaging-history',
  template: hbs`<p class="messaging-history__status messaging-history__status--error">{{ @intl.patients.patient.action.messages.messagesViews.error }}</p>`,
});

const MessagesView = View.extend({
  className: 'messaging-history',
  template: LayoutTemplate,
  regions: {
    days: {
      el: '[data-days-region]',
      replaceElement: true,
    },
    composer: '[data-composer-region]',
    currentDate: '[data-current-date-region]',
    paging: '[data-paging-region]',
  },
  ui: {
    header: '.js-header',
    interactions: '.js-interactions',
  },
  triggers: {
    'click @ui.interactions': 'click:interactions',
  },
  childViewTriggers: {
    'click:older': 'click:older',
    'send:message': 'send:message',
    'select:date': 'select:date',
  },
  initialize() {
    this.days = new Backbone.Collection();
    this.currentDate = new Backbone.Model();
    this.onViewportScroll = this.updateCurrentDate.bind(this);
    this.listenTo(this.getOption('action'), 'change:_state', this.showComposer);
  },
  onAttach() {
    this.getOption('viewport').addEventListener('scroll', this.onViewportScroll, { passive: true });
    this.updateCurrentDate();
  },
  onBeforeDetach() {
    this.getOption('viewport').removeEventListener('scroll', this.onViewportScroll);
  },
  updateCurrentDate() {
    if (!this.isAttached()) return;

    const date = this.getChildView('days').getCurrentDate(this.getUI('header')[0].getBoundingClientRect().bottom + 16);
    this.getChildView('currentDate').getState().set('isVisible', !!date);
    if (date) this.currentDate.set('id', date);
  },
  scrollToDate(date) {
    const day = this.days.find(model => model.id >= date) || this.days.last();
    if (!day) return;

    const viewport = this.getOption('viewport');
    const header = this.getUI('header')[0];
    const headerBottom = parseFloat(getComputedStyle(header).top) + header.offsetHeight;
    const dayTop = this.getChildView('days').children.findByModel(day).el.getBoundingClientRect().top;
    viewport.scrollTop += dayTop - viewport.getBoundingClientRect().top - headerBottom;
  },
  scrollToNewest() {
    if (!this.days.length) return;

    const viewport = this.getOption('viewport');
    // The extra 24px keeps the end of the history off the bottom edge of the viewport.
    viewport.scrollBy({
      top: this.el.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom + 24,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  },
  scrollToMessage(message) {
    const day = this.days.find(model => model.get('messages').includes(message));
    const list = this.getChildView('days').children.findByModel(day).getChildView('messages');
    list.selectMessage(message);
    list.children.findByModel(message).focusCard();
  },
  templateContext() {
    const patient = this.getOption('patient');

    return { patientName: `${ patient.get('first_name') } ${ patient.get('last_name') }` };
  },
  onRender() {
    this.showChildView('currentDate', new InteractionDateControlView({
      model: this.currentDate,
      stateOptions: { isVisible: false },
    }));

    this.showChildView('paging', new MessagesPagingView({
      patient: this.getOption('patient'),
    }));

    this.showChildView('days', new DayListView({
      collection: this.days,
      patient: this.getOption('patient'),
      currentActionId: this.getOption('currentActionId'),
    }));

    this.showWindow(this.getOption('window'));

    this.showComposer();
  },
  showComposer() {
    const draft = this.getOption('draft');
    if (!draft) return;

    if (this.getOption('action').isDone()) {
      this.getRegion('composer').empty();
      return;
    }

    if (this.getRegion('composer').hasView()) return;

    this.showChildView('composer', new ComposerView({
      model: draft,
      patient: this.getOption('patient'),
      state: this.getOption('texting'),
    }));
  },
  showWindow({ models, hasOlder }) {
    const currentActionId = this.getOption('currentActionId');
    const shown = filter(models, model => {
      return !isScheduled(model) || !!model.getActions().get(currentActionId);
    });

    this.days.set(map(groupBy(shown, model => dayjs(model.getTimestamp()).format('YYYY-MM-DD')), (dayModels, id) => {
      const messages = this.days.get(id)?.get('messages') || new Backbone.Collection();
      messages.set(dayModels);

      return { id, messages };
    }));

    this.updateCurrentDate();

    this.getChildView('paging').getState().set({ hasOlder, isEmpty: !shown.length, isLoading: false, hasError: false });
  },
  showOlderError() {
    this.getChildView('paging').getState().set({ isLoading: false, hasError: true });
  },
  showOlderLoading() {
    this.getChildView('paging').getState().set({ isLoading: true, hasError: false });
  },
});

export {
  MessagesErrorView,
  MessagesView,
};
