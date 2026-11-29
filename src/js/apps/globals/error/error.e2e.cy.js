import { getErrors, getRelationship } from 'helpers/json-api';

import { getAction } from 'support/api/actions';
import { getPatient } from 'support/api/patients';

context('Global Error Page', function() {
  let releaseArea;
  let releaseForms;

  afterEach(function() {
    releaseArea?.();
    releaseArea = null;
    releaseForms?.();
    releaseForms = null;
  });

  beforeEach(function() {
    cy.routesForDefault();
  });

  specify('404 not found', function() {
    cy
      .visit('/route-does-not-exist');

    cy
      .get('.error-page')
      .should('contain', 'This page doesn\'t exist.')
      .and('contain', 'Please check the URL.');

    cy
      .get('.error-page')
      .contains('Back to Your Workspace')
      .click();

    cy
      .get('.error-page')
      .should('not.exist');
  });

  specify('404 not found - root routes', function() {
    cy
      .visit('/route-does-not-exist', { isRoot: true });

    cy
      .get('.error-page')
      .should('contain', 'This page doesn\'t exist.')
      .and('contain', 'Please check the URL.');

    cy
      .get('.error-page')
      .contains('Back to Your Workspace')
      .click();

    cy
      .get('.error-page')
      .should('not.exist');
  });

  specify('401 token error keeps the current workspace route', function() {
    cy
      .intercept('GET', '/api/clinicians/me', {
        statusCode: 401,
        body: {
          errors: getErrors({
            status: '401',
            code: '4400',
            title: 'Unauthorized',
            detail: 'Access token is required',
          }),
        },
      })
      .as('routeCurrentClinician')
      .visit({ noWait: true });

    cy
      .wait('@routeCurrentClinician');

    cy
      .url()
      .should('contain', '/one/');
  });

  specify('non-json bootstrap error shows startup recovery', function() {
    cy
      .intercept('GET', '/api/clinicians/me', {
        statusCode: 403,
        body: '<html><body>403 Forbidden</body></html>',
      })
      .as('routeCurrentClinician')
      .visit({ noWait: true })
      .wait('@routeCurrentClinician');

    cy
      .get('.startup__error')
      .should('be.visible')
      .and('contain', 'We couldn\'t load your workspace')
      .find('.js-retry')
      .should('be.visible')
      .and('not.be.disabled');
  });

  specify('workspace error', function() {
    const unhandled = [];
    const requests = [];
    cy.on('uncaught:exception', () => {
      return false;
    });

    cy.intercept('GET', '**/*patients-main_app-*.js', req => {
      return new Cypress.Promise(resolve => {
        releaseArea = () => {
          releaseArea = null;
          req.continue();
          resolve();
        };
      });
    }).as('heldPatientAreaForWorkspaceError');

    cy.intercept({
      method: 'GET',
      pathname: '/api/forms',
    }, req => {
      return new Cypress.Promise(resolve => {
        releaseForms = () => {
          releaseForms = null;
          req.reply({
            statusCode: 503,
            body: {
              errors: getErrors({
                status: '503',
                title: 'Later forms failure',
              }),
            },
          });
          resolve();
        };
      });
    }).as('laterWorkspaceFormsFailure');

    cy
      .intercept('GET', '/api/states', {
        statusCode: 500,
        body: {},
      })
      .as('routeStates')
      .visit({
        noWait: true,
        onBeforeLoad(win) {
          // Observe the actual service promises; do not replace app or fetch work.
          Object.defineProperty(win, 'Radio', {
            configurable: true,
            set(Radio) {
              Object.defineProperty(win, 'Radio', {
                value: Radio,
                writable: true,
                configurable: true,
              });
              const request = Radio.request;
              Radio.request = (channel, name, ...args) => {
                const promise = request(channel, name, ...args);
                if (channel === 'entities') {
                  requests.push({
                    name,
                    promise,
                  });
                }
                return promise;
              };
            },
          });
          win.addEventListener('unhandledrejection', event => unhandled.push(event.reason));
        },
      })
      .wait('@routeStates');

    cy.then(() => {
      const request = requests.find(call => call.name === 'fetch:states:collection');
      return Promise.allSettled([request.promise]).then(([outcome]) => {
        expect(outcome.status).to.equal('rejected');
        expect(outcome.reason.response.status, 'the startup request rejected with 500 first').to.equal(500);
      });
    });
    cy.wrap(null).should(() => expect(releaseForms).to.be.a('function'));
    cy.then(() => releaseForms());
    cy.wait('@laterWorkspaceFormsFailure');
    cy.then(() => {
      const request = requests.find(call => call.name === 'fetch:forms:collection');
      return Promise.allSettled([request.promise]).then(([outcome]) => {
        expect(outcome.status).to.equal('rejected');
        expect(outcome.reason.response.status, 'the later sibling rejected with 503').to.equal(503);
      });
    });

    cy.wrap(null).should(() => expect(releaseArea, 'the workspace failed before its feature chunk loads').to.be.a('function'));
    cy.then(() => releaseArea());
    cy.wait('@heldPatientAreaForWorkspaceError');

    cy
      .get('.error-page')
      .should('contain', 'Error code: 500.');

    cy.get('.startup__error').should('not.exist');
    cy.get('@routeStates.all').should('have.length', 1);
    cy.window().then(win => {
      expect(win.router.getCurrent().name).to.equal('unknownError');
      expect(unhandled, 'the primary failure and later sibling remain observed').to.deep.equal([]);
    });
  });

  specify('recovers from a workspace error and still reports a later patient startup failure', function() {
    const errorStub = cy.stub();
    const patient = getPatient();
    const action = getAction({
      relationships: {
        patient: getRelationship(patient),
      },
    });

    cy.on('uncaught:exception', error => {
      errorStub(error);

      return false;
    });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;

        return fx;
      })
      .routeActions(fx => {
        fx.data = [action];
        fx.included = [patient];

        return fx;
      })
      .intercept('GET', '/api/workspaces/**/clinicians*', {
        statusCode: 500,
        body: {},
      })
      .as('routeWorkspaceClinicians')
      .visit();

    cy
      .get('.error-page')
      .should('contain', 'Error code: 500.');

    cy
      .routeStates()
      .routeWorkspaceClinicians();

    cy
      .get('.error-page')
      .contains('Back to Your Workspace')
      .click();

    cy
      .get('.error-page')
      .should('not.exist')
      .then(() => {
        expect(errorStub).to.be.calledOnce;
      });

    cy
      .get('.worklist-list-page')
      .should('be.visible');

    cy
      .get('.js-patient')
      .first()
      .click()
      .wait('@routePatient');

    cy
      .intercept('GET', '/api/patients/*?*', {
        statusCode: 422,
        body: {
          errors: getErrors({
            status: '422',
            title: 'Patient unavailable',
          }),
        },
      })
      .as('failedPatientStartup');

    cy
      .get('.patient-sidebar__name')
      .click()
      .wait('@failedPatientStartup');

    cy.wrap(errorStub).should('have.callCount', 2);

    cy.then(() => {
      expect(errorStub.lastCall.args[0].message).to.contain('Error Status: 422');
    });

    cy
      .get('.patient__context-trail')
      .should('not.exist');

    cy
      .get('[data-worklists-region]')
      .find('.app-nav__link[aria-label="Owned By"]')
      .click()
      .wait('@routeActions');

    cy
      .get('.worklist-list-page')
      .should('be.visible');
  });
});
