import { get } from 'underscore';
import { Radio } from 'marionette';

import localStore from 'js/utils/local-store';

import App from 'js/base/app';

export default App.extend({
  channelName: 'workspace',
  radioRequests: {
    'current': 'getCurrentWorkspace',
    'find': 'findWorkspace',
    'select': 'selectWorkspace',
    'fetch': 'fetchWorkspace',
  },
  initialize({ route }) {
    const currentUser = Radio.request('bootstrap', 'currentUser');
    this.workspaces = currentUser.getWorkspaces();
    if (!this.workspaces.length) throw 'No workspaces found';

    this.listenTo(currentUser, 'change:_workspaces', (user, memberships) => this.workspaces.reset(memberships));

    if (this.selectWorkspace(route)) return;

    // Only startup needs a default for the root or for error recovery.
    const fallback = this.workspaces.get(localStore.get('currentWorkspace')) || this.workspaces.at(0);
    this.selectWorkspace(fallback.get('slug'));
  },
  findWorkspace(slug) {
    return this.workspaces.find({ slug });
  },
  selectWorkspace(slug) {
    const workspace = this.findWorkspace(slug);
    if (!workspace) return;

    if (workspace.id !== get(this.currentWorkspace, 'id')) {
      localStore.set('currentWorkspace', workspace.id);
      this.currentWorkspace = workspace;
    }

    return workspace;
  },
  getCurrentWorkspace() {
    return this.currentWorkspace;
  },
  _getSharedWorkspaces(programs) {
    const sharedWorkspaces = Radio.request('entities', 'workspaces:collection');

    programs.each(program => {
      const workspaces = program.getUserWorkspaces();

      sharedWorkspaces.add(workspaces.models);
    });

    return sharedWorkspaces;
  },
  async fetchWorkspace({ workspace, signal }) {
    const [programs] = await Promise.all([
      Radio.request(
        'entities',
        'fetch:programs:byWorkspace',
        workspace.id,
        { signal },
      ),
      Radio.request('entities', 'fetch:states:collection', { signal }),
      Radio.request('entities', 'fetch:forms:collection', { signal }),
    ]);

    signal.throwIfAborted();

    const workspaces = this._getSharedWorkspaces(programs);

    const clinicianRequests = workspaces.map(sharedWorkspace => {
      return Radio.request(
        'entities',
        'fetch:clinicians:byWorkspace',
        sharedWorkspace.id,
        { signal },
      );
    });

    await Promise.all(clinicianRequests);

    signal.throwIfAborted();

    return workspace;
  },
});
