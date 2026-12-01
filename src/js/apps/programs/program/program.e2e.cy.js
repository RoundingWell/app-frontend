import { find } from 'underscore';

import { testTs } from 'helpers/test-timestamp';

import { getRelationship } from 'helpers/json-api';

import { getProgram } from 'support/api/programs';
import { getProgramAction } from 'support/api//program-actions';

context('program page', function() {
  let releaseWorkflows;
  let workflowResponse;

  afterEach(function() {
    releaseWorkflows?.();
    releaseWorkflows = null;
    const pending = workflowResponse;
    workflowResponse = null;
    return pending;
  });

  specify('restores the edited action after leaving a pending workflow list and returning', function() {
    let fetchRequests;
    let outgoingFetch;
    const program = getProgram({ attributes: { name: 'Pending workflow program' } });
    const action = getProgramAction({
      attributes: { name: 'Current edited action', behavior: 'standard', allowed_uploads: [] },
      relationships: { program: getRelationship(program) },
    });
    const freshAction = getProgramAction({
      attributes: { name: 'Only returned by the fresh list', behavior: 'standard', allowed_uploads: [] },
      relationships: { program: getRelationship(program) },
    });

    cy
      .routeTags()
      .routeProgram(fx => {
        fx.data = program;
        return fx;
      })
      .routePrograms(fx => {
        fx.data = [program];
        return fx;
      })
      .routeProgramAction(fx => {
        fx.data = action;
        return fx;
      })
      .routeProgramFlows(fx => {
        fx.data = [];
        return fx;
      })
      .intercept('GET', `/api/programs/${ program.id }/actions*`, req => {
        workflowResponse = new Promise(resolve => {
          releaseWorkflows = () => {
            releaseWorkflows = null;
            req.reply({ body: { data: [action], included: [] } });
            resolve();
          };
        });
        return workflowResponse;
      })
      .visit(`/program/${ program.id }/action/${ action.id }`, {
        onBeforeLoad(win) {
          fetchRequests = cy.spy(win, 'fetch');
        },
      });

    cy
      .wrap(null)
      .should(() => expect(releaseWorkflows, 'the background workflow list is held').to.be.a('function'));

    cy
      .then(() => {
        const request = find(fetchRequests.getCalls(), call => String(call.args[0]).includes(`/api/programs/${ program.id }/actions`));
        expect(request, 'the held list uses the application fetch').to.exist;
        outgoingFetch = request.returnValue.then(() => 'fulfilled', error => error.name);
      });

    cy
      .contains('button', 'Admin Tools')
      .click();

    cy
      .get('.picklist')
      .contains('Programs')
      .click();

    cy
      .get('.card-list__item')
      .should('contain', program.attributes.name);

    cy
      .then(() => releaseWorkflows());

    cy
      .then(() => workflowResponse);

    cy
      .then(() => outgoingFetch)
      .should('equal', 'AbortError');

    cy
      .get('.sidebar')
      .should('not.exist');

    cy
      .routeProgramActions(fx => {
        fx.data = [action, freshAction];
        return fx;
      })
      .go('back');

    cy
      .get('.action-card')
      .should($cards => {
        expect($cards, 'the fresh list cannot be satisfied by the cancelled response').to.have.length(2);
        expect($cards.text()).to.contain(freshAction.attributes.name);
        const $selected = $cards.filter('.is-selected');
        expect($selected, 'the reentered list selects the current edited action').to.have.length(1);
        expect($selected.text()).to.contain(action.attributes.name);
      });
  });

  specify('context trail', function() {
    const testProgram = getProgram({
      attributes: {
        name: 'Test Program',
        updated_at: testTs(),
      },
    });

    cy
      .routeWorkspacePrograms(fx => {
        fx.data = [testProgram];

        return fx;
      })
      .routePrograms(fx => {
        fx.data = [testProgram];

        return fx;
      })
      .routeProgram(fx => {
        fx.data = testProgram;

        return fx;
      })
      .routeProgramActions()
      .routeProgramFlows()
      .visit('/programs');

    cy
      .get('.card-list__item')
      .contains('Test Program')
      .click();

    cy
      .url()
      .should('contain', `program/${ testProgram.id }`);

    cy
      .intercept('GET', '/api/program-actions/*', {
        delay: 2000,
        body: { data: getProgramAction(), included: [] },
      })
      .as('pendingAction');

    cy
      .get('.action-card')
      .first()
      .click('bottom');

    cy
      .get('@pendingAction.all')
      .should('have.length', 1);

    cy
      .get('.program-page__context-trail')
      .should('contain', 'Test Program')
      .contains('Back to List')
      .click();

    cy
      .url()
      .should('contain', 'programs');

    cy
      .intercept('GET', '/api/tags', { delay: 2000, body: { data: [] } })
      .as('pendingTags');

    cy
      .get('.card-list__item')
      .contains('Test Program')
      .click();

    cy
      .get('[data-add-region]')
      .contains('Add')
      .click();

    cy
      .get('.picklist')
      .contains('New Flow')
      .click();

    cy
      .get('@pendingTags.all')
      .should('have.length', 1);

    cy
      .get('.program-page__context-trail')
      .contains('Back to List')
      .click();

    cy
      .get('.card-list__item')
      .should('contain', 'Test Program');

    cy
      .get('.sidebar')
      .should('not.exist');
  });

  specify('read only sidebar', function() {
    const testProgram = getProgram({
      attributes: {
        name: 'Test Program',
        details: null,
        published_at: testTs(),
        created_at: testTs(),
        archived_at: null,
        updated_at: testTs(),
      },
    });

    cy
      .routeProgram(fx => {
        fx.data = testProgram;

        return fx;
      })
      .routeProgramFlows()
      .routeProgramActions()
      .visit(`/program/${ testProgram.id }`);

    cy
      .intercept('PATCH', `/api/programs/${ testProgram.id }`, {
        statusCode: 204,
        body: {},
      })
      .as('routePatchProgram');

    cy
      .get('.program-sidebar')
      .should('contain', 'Test Program')
      .should('contain', 'No details given')
      .should('contain', 'On');

    cy
      .get('.js-menu')
      .click();

    cy
      .get('.picklist')
      .should('contain', 'Update Program')
      .should('contain', 'Edit')
      .click();

    cy
      .get('.sidebar')
      .find('[data-name-region]')
      .contains('Test Program')
      .clear()
      .type('Testing');

    cy
      .get('[data-save-region]')
      .contains('Save')
      .click()
      .wait('@routePatchProgram');

    cy
      .get('.program-page__context-trail')
      .should('contain', 'Testing');
  });

  specify('new flow sidebar', function() {
    const testProgram = getProgram();

    cy
      .routeTags()
      .routeProgram(fx => {
        fx.data = testProgram;

        return fx;
      })
      .routeProgramActions(fx => [])
      .routeProgramFlows(fx => [])
      .visit(`/program/${ testProgram.id }`)
      .wait('@routeProgram')
      .wait('@routeProgramActions')
      .wait('@routeProgramFlows');

    cy
      .get('[data-add-region]')
      .contains('Add')
      .click();

    cy
      .get('.picklist')
      .contains('New Flow')
      .click();

    cy
      .get('.sidebar');
  });

  specify('action not from a flow', function() {
    const testProgram = getProgram({
      attributes: {
        name: 'Test Program',
        published_at: testTs(),
      },
    });

    const testProgramAction = getProgramAction({
      attributes: {
        name: 'Test Action',
        details: 'Details',
        published_at: null,
        archived_at: null,
        behavior: 'standard',
        allowed_uploads: [],
        days_until_due: 5,
        created_at: testTs(),
        updated_at: testTs(),
      },
      relationships: {
        'program': getRelationship(testProgram),
      },
    });

    cy
      .routeProgram(fx => {
        fx.data = testProgram;

        return fx;
      })
      .routeProgramFlows()
      .routeProgramActions(fx => {
        fx.data = [testProgramAction];

        return fx;
      })
      .routeProgramAction(fx => {
        fx.data = testProgramAction;

        return fx;
      })
      .routeTags()
      .visit(`/program/${ testProgram.id }`);

    cy
      .get('.action-card')
      .first()
      .find('[data-behavior-region] button')
      .click();

    cy
      .get('.picklist')
      .find('.js-picklist-item')
      .should('have.length', 2)
      .contains('Conditional')
      .should('not.exist');

    cy
      .get('.action-card')
      .contains('Test Action')
      .click();

    cy
      .get('.sidebar')
      .find('[data-behavior-region]')
      .click();

    cy
      .get('.picklist')
      .find('.js-picklist-item')
      .should('have.length', 2)
      .contains('Conditional')
      .should('not.exist');
  });

  specify('shows an error when program workflows cannot load', function() {
    const program = getProgram();

    cy
      .routeProgram(fx => {
        fx.data = program;

        return fx;
      })
      .routeProgramFlows()
      .intercept('GET', `/api/programs/${ program.id }/actions*`, { statusCode: 400, body: { errors: [] } })
      .as('routeProgramActionsError')
      .visit(`/program/${ program.id }`)
      .wait('@routeProgramActionsError');

    cy
      .get('.error-page')
      .should('contain', 'Error code: 400.');
  });
});
