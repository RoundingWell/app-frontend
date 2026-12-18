import { getErrors, getRelationship } from 'helpers/json-api';

import { getCurrentClinician } from 'support/api/clinicians';
import { roleEmployee } from 'support/api/roles';
import { getPatient } from 'support/api/patients';
import { getProgram } from 'support/api/programs';
import { workspaceOne, workspaceTwo } from 'support/api/workspaces';

context('named application routing', function() {
  let releaseResponse;
  let navigationReady;

  afterEach(function() {
    releaseResponse?.();
    releaseResponse = null;
    const pending = navigationReady;
    navigationReady = null;
    if (pending) cy.then(() => pending);
  });

  specify('dismisses an actionable modal at patient navigation commit before data is ready', function() {
    const patient = getPatient();
    const submitted = cy.stub();
    const changes = [];

    cy
      .routesForDefault()
      .routesForPatientWorkflow()
      .visit();

    cy.get('.worklist-list-page').should('be.visible');

    cy.getRadio(Radio => {
      Radio.channel('history').on('change:route', path => changes.push(path));
      Radio.request('modal', 'show', {
        headingText: 'Edit current worklist',
        bodyHTML: '<input class="route-edit-input" aria-label="Worklist note">',
        submitText: 'Save note',
        onSubmit: submitted,
      });
    });

    cy.get('.route-edit-input').type('Unsubmitted worklist note');
    cy.get('.modal .js-submit').should('be.enabled');

    cy.window().then(win => win.router.navigate('worklist', {
      workspace: 'one',
      worklistId: 'owned-by',
    }).finished);

    cy.get('.route-edit-input').should('have.value', 'Unsubmitted worklist note');
    cy.then(() => expect(changes, 'same-URL refresh preserves the overlay').to.deep.equal([]));

    cy.intercept({
      method: 'GET',
      pathname: `/api/patients/${ patient.id }`,
    }, req => {
      return new Cypress.Promise(resolve => {
        releaseResponse = () => {
          releaseResponse = null;
          req.reply({
            body: {
              data: patient,
              included: [],
            },
          });
          resolve();
        };
      });
    }).as('heldDestinationPatient');

    cy.window().then(win => {
      navigationReady = win.router.navigate('patient:workflow', {
        workspace: 'one',
        patientId: patient.id,
      }).finished;
    });

    cy.wrap(null).should(() => {
      expect(releaseResponse, 'destination patient data is held').to.be.a('function');
    });

    cy.location('pathname').should('equal', `/one/patient/${ patient.id }/workflow`);
    cy.get('body').then($body => {
      expect($body.find('.modal'), 'the committed handler has dismissed the outgoing modal').to.have.length(0);
    });
    cy.then(() => {
      expect(submitted, 'the outgoing action cannot submit on the destination').not.to.have.been.called;
      expect(changes, 'commit emits one route-change signal before readiness').to.deep.equal([
        `/one/patient/${ patient.id }/workflow`,
      ]);
      releaseResponse();
    });

    cy.wait('@heldDestinationPatient');
    cy.then(() => navigationReady);
    cy.get('.patient__context-trail').should('be.visible');
    cy.then(() => expect(changes, 'readiness does not emit another signal').to.have.length(1));
  });

  specify('clears a non-patient area after a handled legacy failure without selecting patients', function() {
    const program = getProgram();
    const reports = [];
    cy.on('uncaught:exception', error => {
      if (error.message.includes('Error Status: 422')) {
        reports.push(error);
        return false;
      }
    });
    cy.routeProgram(fx => {
      fx.data = program;
      return fx;
    }).routeProgramFlows().routeProgramActions().visit(`/program/${ program.id }`);
    cy.get('.program-page__context-trail').should('be.visible');
    cy.intercept('GET', '/api/flows/legacy-unavailable*', {
      statusCode: 422,
      body: {
        errors: getErrors({
          status: '422',
          title: 'Unavailable',
        }),
      },
    }).as('unavailableLegacyFlow');
    cy.window().then(win => win.router.navigate('legacy:patient:flow', {
      flowId: 'legacy-unavailable',
    }).finished);
    cy.wait('@unavailableLegacyFlow');
    cy.get('.program-page__context-trail').should('not.exist');
    cy.get('.sidebar').should('not.exist');
    cy.get('[data-worklists-region] .app-nav__link.is-selected').should('not.exist');
    cy.contains('button', 'Admin Tools').click();
    cy.get('.picklist .is-selected').should('contain', 'Programs');
    cy.then(() => expect(reports).to.have.length(1));
  });

  specify('clears the selected area for Radio and native root error navigation', function() {
    const patient = getPatient();
    cy.routesForDefault().routesForPatientWorkflow().routePatient(fx => {
      fx.data = patient;
      return fx;
    }).visit(`/patient/${ patient.id }/workflow`);

    cy.get('.patient__context-trail').should('be.visible');
    cy.window().then(win => {
      win.Radio.request('router', 'navigate:event', 'notFound', {}, { history: 'replace' });
    });
    cy.location('pathname').should('equal', '/404');
    cy.get('.error-page').should('be.visible');
    cy.get('.patient__context-trail').should('not.exist');
    cy.get('.sidebar').should('not.exist');

    cy.window().then(win => win.Radio.request('router', 'navigate', 'patient:workflow', {
      patientId: patient.id,
    }));
    cy.get('.patient__context-trail').should('be.visible');
    cy.window().then(win => win.navigation.navigate('/unknown-error').finished);
    cy.location('pathname').should('equal', '/unknown-error');
    cy.get('.error-page').should('be.visible');
    cy.get('.patient__context-trail').should('not.exist');

    cy.get('.error-page').contains('Back to Your Workspace').click();
    cy.get('.worklist-list-page').should('be.visible');
  });

  specify('clears the outgoing patient page after a handled legacy lookup failure', function() {
    const patient = getPatient();
    let completion;
    const reportedErrors = [];
    const patientChanges = [];
    cy.on('uncaught:exception', error => {
      if (error.message.includes('Error Status: 422') && error.message.includes('Unavailable')) {
        reportedErrors.push(error);
        return false;
      }
    });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy.get('.patient__context-trail').should('be.visible');
    cy.window().then(win => {
      win.Radio.channel('dialer').on('change:currentPatientId', id => patientChanges.push(id));
    });

    cy.intercept('GET', '/api/flows/missing*', {
      statusCode: 422,
      body: {
        errors: getErrors({
          status: '422',
          title: 'Unavailable',
        }),
      },
    }).as('failedLegacyFlow');

    cy.getRadio(Radio => {
      completion = Radio.request('router', 'navigate', 'legacy:patient:flow', {
        flowId: 'missing',
      });
    });

    cy.wait('@failedLegacyFlow');
    cy.then(() => completion);

    cy.location('pathname').should('equal', '/one/flow/missing');
    cy.get('.patient__context-trail').should('not.exist');
    cy.get('.sidebar').should('not.exist');
    cy.then(() => expect(reportedErrors, 'legacy errors keep their existing reporting policy').to.have.length(1));
    cy.then(() => expect(patientChanges, 'the patients area stops and releases dialer context').to.deep.equal([null]));
  });

  specify('navigation readiness waits for the selected patient page', function() {
    const patient = getPatient();
    const patientActionsPath = `/api/patients/${ patient.id }/actions`;
    const closedPath = `/one/patient/${ patient.id }/workflow/closed`;
    let readyState;
    let closedReady;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`)
      .wait('@routePatientActions');

    cy.get('.js-workflow-open.is-selected').should('exist');
    cy.get('.workflow-page__loader').should('not.exist');

    cy.intercept({ method: 'GET', pathname: patientActionsPath, times: 1 }, {
      body: { data: [], included: [] },
    }).as('closedActions');

    cy.window().then(win => {
      const fetch = win.fetch.bind(win);
      const responseGate = new Cypress.Promise(resolve => {
        releaseResponse = resolve;
      });

      // Let Cypress finish the request normally. Hold only the response the app sees.
      cy.stub(win, 'fetch').callsFake((url, options) => {
        const response = fetch(url, options);
        if (!releaseResponse || new URL(url, win.location.origin).pathname !== patientActionsPath) return response;
        return response.then(result => responseGate.then(() => result));
      });

      closedReady = new Cypress.Promise(resolve => {
        const captureReadiness = () => {
          if (win.location.pathname !== closedPath) return;
          win.navigation.removeEventListener('navigatesuccess', captureReadiness);
          readyState = {
            loading: !!win.document.querySelector('.workflow-page__loader'),
            selected: win.document.querySelector('.workflow-page__tab.is-selected')?.textContent.trim(),
          };
          resolve();
        };
        win.navigation.addEventListener('navigatesuccess', captureReadiness);
      });
    });

    cy.get('.js-workflow-closed').click();
    cy.wait('@closedActions');
    cy.get('.workflow-page__loader').should('exist');
    cy.then(() => {
      expect(readyState, 'browser navigation still waits for the closed page').to.be.undefined;
      releaseResponse();
      releaseResponse = null;
    });

    cy.then(() => closedReady);
    cy.then(() => {
      expect(readyState, 'page state when the browser completes navigation').to.deep.equal({
        loading: false,
        selected: 'Closed',
      });
    });

    cy.get('.workflow-page__tab.is-selected').should('contain', 'Closed');

    cy.go('back');
    cy.get('.workflow-page__tab.is-selected').should('contain', 'Open');

    cy.go('forward');
    cy.get('.workflow-page__tab.is-selected').should('contain', 'Closed');
  });

  specify('retains route registration through rapid workspace changes and ignores obsolete startup failure', function() {
    const readyWorkspaces = [];
    let cancelledNavigation;

    cy.routesForDefault().visit().wait('@routeActions');
    cy.get('.list-search__input').type('outgoing workspace');

    cy.intercept({
      method: 'GET',
      pathname: '/api/states',
      headers: {
        workspace: workspaceTwo.id,
      },
    }, req => {
      return new Cypress.Promise(resolve => {
        releaseResponse = () => {
          releaseResponse = null;
          req.reply({
            statusCode: 500,
            body: {
              errors: getErrors({
                status: '500',
                title: 'Obsolete workspace failure',
              }),
            },
          });
          resolve();
        };
      });
    }).as('heldWorkspaceStates');

    cy.window().then(win => {
      win.router.on('route:ready', match => readyWorkspaces.push(match.params.workspace));
    });

    cy.get('.app-nav__header').click();
    cy.get('.picklist').find('.picklist__group').first().find('.picklist__item').eq(1).click();
    cy.wrap(null).should(() => expect(releaseResponse, 'workspace B preparation is held').to.be.a('function'));

    cy.window().then(win => {
      expect(win.router.hasRoute('program:details'), 'feature registration survives outgoing UI teardown').to.equal(true);
      expect(win.router.url('program:details', {
        workspace: 'two',
        programId: 'example',
      })).to.equal('/two/program/example');
      cancelledNavigation = win.navigation.transition.finished.catch(error => error.name);
    });

    cy.get('.app-nav__header').click();
    cy.get('.picklist').find('.picklist__group').first().find('.picklist__item').eq(0).click();
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
    cy.then(() => cancelledNavigation).should('equal', 'AbortError');

    cy.then(() => releaseResponse());
    cy.wait('@heldWorkspaceStates');
    cy.window().then(win => {
      navigationReady = win.navigation.transition?.finished;
      return navigationReady;
    });

    cy.get('.worklist-list-page').should('be.visible');
    cy.get('.list-search__input').should('have.value', '');
    cy.get('.error-page').should('not.exist');
    cy.location('pathname').should('equal', '/one/worklist/owned-by');
    cy.then(() => expect(readyWorkspaces, 'only the current workspace becomes ready').to.deep.equal(['one']));

    cy.get('[data-worklists-region] .app-nav__link[aria-label="Owned By"]').click();
    cy.get('@routeActions.all').should('have.length', 3);
    cy.get('.worklist-list-page').should('be.visible');
  });

  specify('only opens a catalog workspace once the clinician is a member', function() {
    cy
      .routesForDefault()
      .routeCurrentClinician(fx => {
        fx.data.relationships.workspaces = getRelationship([workspaceOne]);
        return fx;
      })
      .visit('/two/worklist/owned-by', { isRoot: true });

    cy.get('.error-page').should('contain', 'This page doesn\'t exist.');
    cy.get('@routeActions.all').should('have.length', 0);

    cy.get('.error-page').contains('Back to Your Workspace').click();
    cy.wait('@routeActions').its('request.headers.workspace').should('equal', workspaceOne.id);
    cy.location('pathname').should('equal', '/one/worklist/owned-by');

    // Loading the clinician list refreshes the current user's memberships.
    cy
      .routeClinicians(fx => {
        fx.data = [getCurrentClinician()];
        return fx;
      })
      .navigate('/clinicians')
      .wait('@routeClinicians');

    cy.get('.card-list__item').should('contain', 'Workspace One, Workspace Two');
    cy.navigate('/worklist/owned-by', 'two');
    cy.wait('@routeActions').its('request.headers.workspace').should('equal', workspaceTwo.id);
    cy.location('pathname').should('equal', '/two/worklist/owned-by');
  });

  specify('rejects an unregistered restricted area and keeps Back usable', function() {
    cy
      .routesForDefault()
      .routeCurrentClinician(fx => {
        fx.data = getCurrentClinician({
          relationships: {
            role: getRelationship(roleEmployee),
          },
        });
        return fx;
      })
      .routePrograms()
      .visit('/programs');

    cy
      .get('.error-page')
      .should('be.visible')
      .and('contain', 'This page doesn\'t exist.');

    cy.location('pathname').should('equal', '/one/programs');
    cy.get('@routePrograms.all').should('have.length', 0);
    cy.window().then(win => {
      expect(win.router.getCurrent().name).to.equal('notFound');
      expect(win.router.hasRoute('programs:all')).to.equal(false);
      return win.Radio.request('router', 'navigate', 'worklist', {
        worklistId: 'owned-by',
      });
    });
    cy.get('.worklist-list-page').should('be.visible');
    cy.window().then(win => win.Radio.request('router', 'navigate', 'schedule'));
    cy.get('.schedule-list-page').should('be.visible');
    cy.window().then(win => win.router.navigate('/one/programs').finished);
    cy.get('.error-page').should('be.visible');
    cy.get('@routePrograms.all').should('have.length', 0);
    cy.go('back');

    cy
      .location('pathname')
      .should('equal', '/one/schedule');

    cy
      .get('.error-page')
      .should('not.exist');

    cy.go('back');

    cy
      .location('pathname')
      .should('equal', '/one/worklist/owned-by');

    cy
      .get('.worklist-list-page')
      .should('be.visible');
  });

  specify('shows Account Setup on a legacy link when workspace preparation fails', function() {
    const lookup = cy.spy();
    cy.intercept('GET', '/api/states', {
      statusCode: 403,
      body: { errors: getErrors({ status: '403', title: 'Forbidden' }) },
    }).as('failedInitialWorkspace');
    cy.intercept('GET', '/api/flows/pending-startup*', req => {
      lookup();
      req.reply({ statusCode: 410 });
    });

    cy.visit('/flow/pending-startup', { noWait: true }).wait('@failedInitialWorkspace');

    cy.get('.account-setup').should('be.visible').and('contain', 'Your account is not set up yet.');
    cy.location('pathname').should('equal', '/one/flow/pending-startup');
    cy.get('.startup__error').should('not.exist');
    cy.then(() => expect(lookup, 'no legacy request on a blocked workspace').not.to.have.been.called);
  });
});
