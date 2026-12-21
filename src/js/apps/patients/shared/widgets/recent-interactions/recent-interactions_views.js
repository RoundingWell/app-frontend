import hbs from 'handlebars-inline-precompile';
import { Radio, View, CollectionView } from 'marionette';

import 'scss/modules/buttons.scss';

import i18n from 'js/i18n';

import { getInboundFrom, getInteractionChannelLabel, getInteractionIcon, getAppointmentStatusLabel, getMessageDisposition, getSenderName } from 'js/apps/patients/shared/interactions/display';
import { InteractionsLoadingView, InteractionsErrorView } from 'js/apps/patients/shared/interactions/interactions-status_views';

import '../widgets.scss';
import './recent-interactions.scss';

const intl = i18n.patients.shared.widgets.recentInteractionsViews;

function appendDetail(title, detail, separator = ' • ') {
  return detail ? `${ title }${ separator }${ detail }` : title;
}

const RecentInteractionsItemView = View.extend({
  tagName: 'li',
  className() {
    return `patient-interactions-preview__item patient-interactions-preview__item--${ this.model.get('channel') }`;
  },
  template: hbs`
    <button class="patient-interactions-preview__link js-interaction" type="button">
      <span class="patient-interactions-preview__symbol" aria-hidden="true">{{far icon}}</span>
      <span class="patient-interactions-preview__details">
        <strong class="patient-interactions-preview__title">{{ title }}</strong>
        <span class="patient-interactions-preview__sender">{{ sender }}</span>
        {{#if timestamp}}<time class="patient-interactions-preview__time" datetime="{{ timestamp }}">{{formatDateTime timestamp "AT_TIME"}}</time>{{/if}}
      </span>
    </button>
  `,
  ui: { interaction: '.js-interaction' },
  triggers: { 'click @ui.interaction': 'click:interaction' },
  onClickInteraction() {
    Radio.request('router', 'navigate:event', 'patient:interaction', {
      patientId: this.getOption('patientId'),
      interactionId: this.model.id,
    });
  },
  getTitle() {
    const group = this.model.getChannelGroup();
    const metadata = this.model.get('metadata') || {};
    const direction = this.model.get('direction') === 'inbound' ? intl.inbound : intl.outbound;
    if (group === 'messages') {
      const title = `${ direction } ${ intl.message }`;
      return appendDetail(title, getMessageDisposition(this.model));
    }
    if (group === 'calls') {
      const title = `${ direction } ${ getInteractionChannelLabel(this.model) }`;
      return appendDetail(title, metadata.disposition);
    }
    if (group === 'appointments') {
      return appendDetail(intl.appointment, getAppointmentStatusLabel(this.model), ' ');
    }
    const title = metadata.discharged_at ? intl.discharged : intl.admitted;
    return appendDetail(title, metadata.facility);
  },
  templateContext() {
    const metadata = this.model.get('metadata') || {};
    return {
      title: this.getTitle(),
      icon: getInteractionIcon(this.model),
      timestamp: this.model.getTimestamp(),
      sender: this.model.get('direction') === 'inbound' ? getInboundFrom(this.model, metadata) : getSenderName(this.model, metadata),
    };
  },
});

const RecentInteractionsListView = CollectionView.extend({
  tagName: 'ul',
  className: 'patient-interactions-preview__list',
  childView: RecentInteractionsItemView,
  viewComparator({ model }) {
    return -this.collection.indexOf(model);
  },
  childViewOptions() {
    return {
      patientId: this.getOption('patientId'),
    };
  },
  emptyView: View.extend({
    tagName: 'li',
    template: hbs`{{ @intl.patients.shared.widgets.recentInteractionsViews.empty }}`,
  }),
});

const RecentInteractionsView = View.extend({
  className: 'patient-interactions-preview',
  template: hbs`
    <div data-content-region></div>
    <button class="button button--outline widgets__form-widget patient-interactions-preview__all-button js-all" type="button">{{far "right-left-large"}}<span>{{ @intl.patients.shared.widgets.recentInteractionsViews.interactionsTab }}</span></button>
  `,
  regions: { content: '[data-content-region]' },
  ui: { all: '.js-all' },
  triggers: { 'click @ui.all': 'click:all' },
  onClickAll() {
    Radio.request('router', 'navigate:event', 'patient:interactions', { patientId: this.model.id });
  },
  showLoading() {
    this.showChildView('content', new InteractionsLoadingView({ compact: true }));
  },
  showInteractions(collection) {
    this.showChildView('content', new RecentInteractionsListView({
      collection,
      patientId: this.model.id,
    }));
  },
  showError() {
    this.showChildView('content', new InteractionsErrorView());
  },
});

export { RecentInteractionsView };
