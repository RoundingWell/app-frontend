import Backbone from 'backbone';
import { Radio } from 'marionette';
import { testScope } from '@mnjs/test/cypress';

import localStore from 'js/utils/local-store';

import WorkspaceService from './workspace';

context('WorkspaceService', function() {
  specify('reads the current workspace without selecting and persists only a change', function() {
    const scope = testScope();
    const workspaces = new Backbone.Collection([
      { id: 'first', slug: 'one' },
      { id: 'second', slug: 'two' },
    ]);
    scope.reply(Radio, 'bootstrap', 'currentUser', {
      getWorkspaces: () => workspaces,
    });
    const persist = cy.stub(localStore, 'set');
    scope.own(new WorkspaceService({ route: 'one' }));
    persist.resetHistory();

    expect(Radio.request('workspace', 'current', 'two')).to.equal(workspaces.get('first'));
    expect(persist).not.to.have.been.called;

    expect(Radio.request('workspace', 'select', 'two')).to.equal(workspaces.get('second'));
    expect(Radio.request('workspace', 'current')).to.equal(workspaces.get('second'));
    expect(Radio.request('workspace', 'select', 'two')).to.equal(workspaces.get('second'));
    expect(persist).to.have.been.calledOnceWithExactly('currentWorkspace', 'second');
  });
});
