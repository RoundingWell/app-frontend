import { map, invoke, compact, filter } from 'underscore';
import { Radio } from 'marionette';

import App from 'js/base/app';

export default App.extend({
  channelName: 'widgets',
  radioRequests: {
    'build': 'buildWidgets',
    'find': 'findWidget',
  },
  initialize({ widgets }) {
    this.widgets = widgets;
  },
  findWidget(slug) {
    return this.widgets.find({ slug });
  },
  buildWidgets(widgetSlugs) {
    const widgets = map(widgetSlugs, this.findWidget, this);
    const availableWidgets = filter(compact(widgets), this.isAvailable, this);

    // NOTE: omit IDs so that widgets can be duplicated in a single list
    const deIDdWidgets = invoke(availableWidgets, 'omit', 'id');

    return Radio.request('entities', 'widgets:collection', deIDdWidgets);
  },
  // Dropping the widget here also hides a panel that holds only this widget.
  isAvailable(widget) {
    if (widget.get('category') !== 'messagePatient') return true;

    return this.isMessagingEnabled();
  },
  isMessagingEnabled() {
    const organizationEnabled = Radio.request('settings', 'get:organization', 'messaging_enabled');
    const workspaceEnabled = Radio.request('workspace', 'current').get('settings').messaging_enabled;

    return organizationEnabled === true && workspaceEnabled !== false;
  },
});
