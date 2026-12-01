import { get, isUndefined } from 'underscore';
import { Radio } from 'marionette';

import App from 'js/base/app';

export default App.extend({
  channelName: 'settings',
  radioRequests: {
    'get': 'getSetting',
    'messaging:enabled': 'isMessagingEnabled',
  },
  initialize({ settings }) {
    this.settings = settings;
  },
  getSetting(settingName) {
    const currentUser = Radio.request('bootstrap', 'currentUser');
    const clinicianSettings = currentUser.get('settings');
    const clinicianSetting = get(clinicianSettings, settingName);

    if (!isUndefined(clinicianSetting)) return clinicianSetting;

    const currentWorkspace = Radio.request('workspace', 'current');
    const workspaceSettings = currentWorkspace.get('settings');
    const workspaceSetting = get(workspaceSettings, settingName);

    if (!isUndefined(workspaceSetting)) return workspaceSetting;

    const setting = this.settings.get(settingName);

    /* istanbul ignore next */
    if (!setting) return;

    return setting.get('value');
  },
  isMessagingEnabled() {
    const organizationEnabled = this.settings.get('messaging_enabled')?.get('value');
    const workspaceEnabled = Radio.request('workspace', 'current').get('settings').messaging_enabled;

    return organizationEnabled === true && workspaceEnabled !== false;
  },
});
