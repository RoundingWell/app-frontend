import trackViews from './route-view-tracking';

context('Router RUM view tracking', function() {
  let tracking;
  let href;

  beforeEach(function() {
    href = window.location.href;
  });

  afterEach(function() {
    tracking?.stop();
    window.history.replaceState(null, '', href);
  });

  function commit(path, name) {
    window.history.replaceState(null, '', path);
    tracking.onRoute({
      url: new URL(window.location.href),
      name,
    });
  }

  specify('starts immediately and uses route names only for changed pathnames', function() {
    const startView = cy.stub();
    tracking = trackViews(startView);
    expect(startView).to.have.been.calledOnceWithExactly();

    commit(window.location.href, 'worklist');
    expect(startView).to.have.been.calledOnce;

    commit('/one/schedule', 'schedule');
    expect(startView).to.have.been.calledTwice;
    expect(startView.lastCall).to.have.been.calledWithExactly({
      name: 'schedule',
    });

    commit('?filter=mine', 'schedule');
    commit('#content', 'schedule');
    commit(window.location.href, 'schedule');
    expect(startView).to.have.been.calledTwice;

    commit('/one/patient/example/workflow', 'patient:workflow');
    expect(startView.lastCall).to.have.been.calledWithExactly({
      name: 'patient:workflow',
    });
    expect(startView).to.have.been.calledThrice;
  });

  specify('renews persisted views and coalesces either restore ordering', function() {
    const startView = cy.stub();
    tracking = trackViews(startView);

    window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: false,
    }));
    expect(startView).to.have.been.calledOnce;

    window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: true,
    }));
    expect(startView).to.have.been.calledTwice;

    window.dispatchEvent(new PageTransitionEvent('pagehide', {
      persisted: true,
    }));
    commit('/one/schedule', 'schedule');
    window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: true,
    }));
    expect(startView).to.have.been.calledThrice;
    expect(startView.lastCall).to.have.been.calledWithExactly({
      name: 'schedule',
    });

    window.dispatchEvent(new PageTransitionEvent('pagehide', {
      persisted: true,
    }));
    window.history.replaceState(null, '', '/one/programs');
    window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: true,
    }));
    commit('/one/programs', 'programs:all');
    expect(startView).to.have.callCount(4);
    expect(startView.lastCall).to.have.been.calledWithExactly({
      name: undefined,
    });

    tracking.stop();
    window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: true,
    }));
    expect(startView).to.have.callCount(4);
  });
});
