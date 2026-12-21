import './component-hooks';

import '@roundingwell/icons/styles.css';

import { mountApplication } from '@mnjs/test/cypress';

import '@cypress/code-coverage/support';
import './api-guard';

import 'scss/provider-core.scss';
import 'scss/app-root.scss';

import 'js/base/setup';
import 'js/i18n';
import 'js/entities-service';
import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import Application from 'js/base/app';
import listenToUserActivity from 'js/utils/user-activity';

import { RootView } from 'js/apps/globals/app-frame/root_views';

const TestApplication = Application.extend({
  channelName: 'app',
  radioRequests: {
    'show:pop': 'showPop',
  },
  initialize() {
    this._eventListeners = listenToUserActivity();
  },
  showPop(view, options) {
    return this.getView().getRegion('pop').show(view, options);
  },
  onDestroy() {
    this._eventListeners.abort();
  },
});

const AppView = View.extend({
  regions: {
    region: '[data-region]',
  },
  template: hbs`<div data-region></div>`,
  contains: () => true,
});

// Component mounts can replace the root without unloading the document.
const TestRootView = RootView.extend({
  AppView,
  onBeforeDestroy() {
    this.closeRequestManager.destroy();
    Radio.channel('top-region').stopReplying(null, null, this);
  },
});

function mount(getView = () => new View({ template: false })) {
  return mountApplication(region => new TestApplication({ region }), { start: false }).then(({ app, scope }) => {
    const rootView = new TestRootView();

    app.setView(rootView);
    app.showView();

    const view = getView(rootView, scope);

    rootView.appView.showChildView('region', view);
  }).get('#root');
}

Cypress.Commands.add('mount', mount);
