context('startup browser requirements', function() {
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

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');

    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');

    cy.go('forward');
    cy.get('.schedule-list-page').should('be.visible');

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
    cy.wait('@historyDriver');
  });

  specify('loads a URLPattern polyfill before starting in the History driver', function() {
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
    cy.window().its('URLPattern').should('be.a', 'function');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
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

    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');

    cy.go('back');
    cy.get('.worklist-list-page').should('be.visible');
  });
});
