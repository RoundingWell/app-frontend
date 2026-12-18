import { unmount } from '@mnjs/test/cypress';
import { Radio, View } from 'marionette';

context('Component app shell', function() {
  specify('releases the root replies and close listener on unmount', function() {
    const close = cy.stub();

    cy.mount(root => {
      expect(Radio.request('top-region', 'contains', root.appView, root.appView.el)).to.equal(true);
      Radio.request('close-request', 'register', root, close);

      return new View({ template: false });
    });

    unmount().then(() => {
      expect(Radio.request('top-region', 'contains')).to.equal(undefined);
      expect(Radio.request('close-request', 'close:top')).to.equal(undefined);

      Radio.trigger('hotkey', 'close', { preventDefault: cy.stub() });
      expect(close).not.to.have.been.called;
    });
  });
});
