context('startup browser requirements', function() {
  specify('keeps routing in the same document through Back and Forward', function() {
    let appDocument;

    cy
      .routesForDefault()
      .visit();

    cy.get('.worklist-list-page').should('be.visible');
    cy.document().then(document => {
      appDocument = document;
    });

    cy
      .get('[data-worklists-region]')
      .contains('button', 'Schedule')
      .click();

    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');
    cy.document().should(document => {
      expect(document, 'the route changed without reloading').to.equal(appDocument);
    });

    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy.go('forward');
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');
    cy.document().should(document => {
      expect(document, 'Back and Forward use the same app').to.equal(appDocument);
    });
  });

  specify('uses the History driver when Navigation API is unavailable', function() {
    cy
      .routesForDefault()
      .intercept('GET', '**/*-router-history-*.js')
      .as('historyDriver')
      .visit({
        noWait: true,
        onBeforeLoad(win) {
          Object.defineProperty(win, 'navigation', {
            value: undefined,
            configurable: true,
          });
        },
      });

    cy.wait('@historyDriver');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');

    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy.go('forward');
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');

    cy.visit({
      noWait: true,
      onBeforeLoad(win) {
        Object.defineProperty(win, 'navigation', {
          get() {
            throw new win.DOMException('Navigation access is blocked', 'SecurityError');
          },
          configurable: true,
        });
      },
    });
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
    cy.wait('@historyDriver');
  });

  specify('uses the URLPattern polyfill with working History navigation', function() {
    cy
      .routesForDefault()
      .intercept('GET', '**/*-router-history-*.js')
      .as('historyDriver')
      .intercept('GET', '**/*-urlpattern-polyfill-*.js')
      .as('urlPatternPolyfill')
      .visit({
        noWait: true,
        onBeforeLoad(win) {
          win.URLPattern = undefined;
          Object.defineProperty(win, 'navigation', {
            value: undefined,
            configurable: true,
          });
        },
      });

    cy.wait('@urlPatternPolyfill');
    cy.wait('@historyDriver');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
    cy.window().its('URLPattern').should('be.a', 'function');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');
    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
  });

  specify('uses the History driver when Navigation lacks its abort signal', function() {
    cy
      .routesForDefault()
      .intercept('GET', '**/*-router-history-*.js')
      .as('historyDriver')
      .visit({
        noWait: true,
        onBeforeLoad(win) {
          expect(win.navigation.navigate).to.be.a('function');
          Object.defineProperty(win, 'NavigateEvent', {
            value: class extends win.Event {},
            configurable: true,
          });
        },
      });

    cy.wait('@historyDriver');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');

    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy
      .intercept('GET', '**/*-router-history-*.js')
      .as('historyWithoutNavigateEvent')
      .visit({
        noWait: true,
        onBeforeLoad(win) {
          expect(win.navigation.navigate).to.be.a('function');
          Object.defineProperty(win, 'NavigateEvent', {
            value: undefined,
            configurable: true,
          });
        },
      });

    cy.get('.worklist-list-page').should('be.visible');
    cy.get('@historyWithoutNavigateEvent.all').should('have.length', 1);
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/schedule');
    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
  });
});
