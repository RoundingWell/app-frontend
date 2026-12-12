import { Radio, View } from 'marionette';

import App from 'js/base/app';

import { LayoutView } from 'js/services/sidebar/sidebar_views';

import {
  SidebarView,
  headingText,
  MenuView,
  TimestampsView,
  getDeleteModal,
} from 'js/apps/programs/sidebar/flow/flow-sidebar_views';

export default App.extend({
  viewEvents: {
    'close': 'stop',
  },
  onBeforeStart(app, { flow }) {
    this.setView(new LayoutView());
    this.flow = flow;
    this.flow.trigger('editing', true);

    this.showHeading();
    this.showMenu();
    this.showTimestamps();
  },
  prepareStart(options, { signal }) {
    return Radio.request('entities', 'fetch:tags:collection', { signal });
  },
  onStart(app, options, tags) {
    const contentView = new SidebarView({
      flow: this.flow,
      tags,
    });

    this.listenTo(contentView, {
      'save': this.onSave,
      'close': this.stop,
    });

    this.getView().showChildView('content', contentView);
    this.showView();
  },
  showHeading() {
    this.getView().showChildView('heading', new View({ template: () => headingText }));
  },
  showMenu() {
    const menuView = new MenuView();

    this.listenTo(menuView, 'delete', this.onDelete);

    this.getView().showChildView('menu', menuView);
  },
  showTimestamps() {
    if (this.flow.isNew()) return;
    this.getView().showChildView('footer', new TimestampsView({ model: this.flow }));
  },
  onSave({ model }) {
    if (model.isNew()) {
      this.flow.saveAll(model.attributes).then(() => {
        Radio.request('router', 'navigate:event', 'programFlow', { flowId: this.flow.id });
      });
      return;
    }

    this.flow.save(model.pick('name', 'details'));
  },
  onDelete() {
    const modal = Radio.request('modal', 'show:small', getDeleteModal({
      onSubmit: () => {
        this.flow.destroy({ wait: true })
          .then(() => {
            Radio.request('router', 'navigate:event', 'program:details', { programId: this.flow.getProgram().id });
          })
          .catch(({ responseData }) => {
            Radio.request('alert', 'show:apiError', responseData);
          });

        modal.destroy();
      },
    }));
  },
  onStop() {
    if (this.flow && this.flow.isNew()) this.flow.destroy();
    this.flow.trigger('editing', false);
  },
});
