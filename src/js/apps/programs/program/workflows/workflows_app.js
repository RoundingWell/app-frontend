import Backbone from 'backbone';
import { Radio } from 'marionette';

import App from 'js/base/app';

import intl from 'js/i18n';

import { LayoutView, ListView, AddActionDroplist } from 'js/apps/programs/program/workflows/workflows_views';

import './workflow-actions.scss';

export default App.extend({
  onBeforeStart(app, { program }) {
    this.program = program;

    const view = this.setView(new LayoutView({ model: program }));

    view.render();
    view.getRegion('content').startPreloader({ variant: 'generic' });
    this.showView();
  },
  prepareStart({ program }, { signal }) {
    return Promise.all([
      Radio.request('entities', 'fetch:programActions:collection:byProgram', { programId: program.id }, { signal }),
      Radio.request('entities', 'fetch:programFlows:collection:byProgram', { programId: program.id }, { signal }),
    ]);
  },
  onStart(app, options, [actions, flows]) {
    this.collection = new Backbone.Collection([...actions.models, ...flows.models]);
    this.getView().showChildView('content', new ListView({ collection: this.collection }));

    const actionDroplistMenu = new Backbone.Collection([
      {
        onSelect: () => {
          Radio.request('router', 'navigate:event', 'program:action:new', { programId: this.program.id });
        },
        icon: {
          type: 'far',
          icon: 'file-lines',
          classes: 'workflows__add-action-icon',
        },
        text: intl.programs.program.workflows.workflowsApp.newAction,
      },
      {
        onSelect: () => {
          Radio.request('router', 'navigate:event', 'programFlow:new', { programId: this.program.id });
        },
        icon: {
          type: 'far',
          icon: 'folder',
          classes: 'workflows__add-flow-icon',
        },
        text: intl.programs.program.workflows.workflowsApp.newFlow,
      },
    ]);

    this.getView().showChildView('add', new AddActionDroplist({
      collection: actionDroplistMenu,
    }));
  },
  onEditItem(item) {
    if (item.isNew()) {
      this.collection.unshift(item);
      return;
    }
    item.trigger('editing', true);
  },
});
