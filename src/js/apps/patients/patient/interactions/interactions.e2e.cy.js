import { contains, filter, find, map, range, some } from 'underscore';
import { createTestScope } from '@mnjs/test/scope';

import { getRelationship, getResource } from 'helpers/json-api';
import fxTestSettings from 'fixtures/test/settings';
import formatDate from 'helpers/format-date';

import { getAction } from 'support/api/actions';
import { getInteraction, getPage } from 'support/api/interactions';
import { getMessage } from 'support/api/messages';
import { getFlow } from 'support/api/flows';
import { getPatientField } from 'support/api/patient-fields';
import { getPatient } from 'support/api/patients';
import { getActivity } from 'support/api/events';
import { getComment } from 'support/api/comments';
import { getClinician, getCurrentClinician } from 'support/api/clinicians';
import { stateTodo } from 'support/api/states';
import { teamCoordinator } from 'support/api/teams';

function assertFeedEnd($item) {
  const container = $item.closest('.patient-interactions')[0];
  const list = $item.closest('.patient-interactions__list')[0];
  const padding = parseFloat(getComputedStyle(container).paddingBottom) + parseFloat(getComputedStyle(list).paddingBottom);
  expect(container.getAttribute('aria-busy'), 'feed request completed').to.equal('false');
  expect(container.scrollHeight - container.clientHeight - container.scrollTop, 'physical feed end').to.be.lessThan(2);
  expect(container.getBoundingClientRect().bottom - $item[0].getBoundingClientRect().bottom, 'only normal bottom spacing').to.be.at.most(padding + 1);
}

function createResponseGate(scope) {
  const drains = [];
  let release;
  // Teardown must still release gates when Cypress cancels a timed-out waiter.
  const response = new Promise(resolve => {
    release = resolve;
  });
  const gate = {
    started: false,
    release,
    get drain() {
      return Promise.all(drains);
    },
    reply(request, body, statusCode = 200) {
      this.started = true;
      const drain = response.then(() => request.reply({ body, statusCode }));
      drains.push(drain);
      return drain;
    },
  };
  scope.defer(() => {
    gate.release();
    return gate.drain;
  });
  return gate;
}

function trackInteractionRequests(win, completions, scope) {
  const originalFetch = win.fetch;
  scope.defer(() => {
    win.fetch = originalFetch;
  });
  win.fetch = (...args) => {
    if (!String(args[0]).includes('/interactions')) return originalFetch.apply(win, args);
    let complete;
    // Native promises survive cancellation of a Cypress wait and remain drainable.
    const completion = new Promise(resolve => {
      complete = resolve;
    });
    completion.requestUrl = String(args[0]);
    completions.push(completion);
    // Use the runner's task queue (unaffected by AUT clocks or later visits).
    // After JSON decoding, application Promise continuations drain before this task.
    const signal = args[1]?.signal;
    completion.requestSignal = signal;
    const settled = () => {
      signal?.removeEventListener('abort', settled);
      setTimeout(complete, 0);
    };
    // An aborted response may never reach clone()/json(), even after headers arrive.
    signal?.addEventListener('abort', settled, { once: true });
    const trackResponse = response => {
      const originalClone = response.clone.bind(response);
      const originalJson = response.json.bind(response);
      response.clone = () => trackResponse(originalClone());
      response.json = () => {
        const body = originalJson();
        body.then(settled, settled);
        return body;
      };
      if (response.status === 204) settled();
      return response;
    };
    return originalFetch.apply(win, args).then(trackResponse, error => {
      settled();
      throw error;
    });
  };
}

function drainInteractionRequests(completions) {
  const count = completions.length;
  return Promise.all(completions).then(() => {
    if (completions.length !== count) return drainInteractionRequests(completions);
  });
}

function observeInteractionMessage(win, id, scope) {
  return new Promise(resolve => {
    const channel = win.Radio.channel('ws');
    const received = message => {
      if (message.resource.id !== id) return;
      channel.off('message:interactions', received);
      // Observe delivery after the feature handlers and their fetch microtasks.
      setTimeout(resolve, 0);
    };
    channel.on('message:interactions', received);
    scope.defer(() => channel.off('message:interactions', received));
  });
}

function routeMessaging(enabled, messaging) {
  const settings = getResource(fxTestSettings, 'settings');
  settings.push({ id: 'messaging_enabled', type: 'settings', attributes: { value: enabled } });

  cy
    .intercept('GET', '/api/settings', { body: { data: settings, included: [] } })
    .routePatientField(fx => {
      fx.data = getPatientField({ attributes: { name: 'messaging', value: messaging } });

      return fx;
    }, 'messaging');
}

const testMessaging = { status: 'opted_in', phone: '+16155550190', source: 'form' };

context('patient interactions', function() {
  let responses;
  let requestCompletions;
  let fixtures;

  beforeEach(function() {
    responses = createTestScope();
    requestCompletions = [];
    fixtures = createTestScope();
    cy.on('window:before:load', win => trackInteractionRequests(win, requestCompletions, fixtures));

    cy
      .intercept({ method: 'GET', url: '/api/patients/*/interactions*', middleware: true }, req => {
        const query = new URL(req.url).searchParams;
        if (query.get('page[limit]') === '3') req.alias = 'previewInteractions';
        else if (query.has('filter[action]') || query.has('filter[flow]')) req.alias = 'activityInteractions';
        else if (query.has('page[at]')) req.alias = 'anchoredPatientInteractions';
      });
  });

  afterEach(function() {
    return responses.cleanup()
      .finally(() => drainInteractionRequests(requestCompletions))
      .finally(() => fixtures.cleanup());
  });

  specify('shows SMS dispositions with their content and keeps genuinely empty cards hidden', function() {
    const patient = getPatient();
    const cases = [
      ['outbound', { disposition: '4th of July Text Blast' }],
      ['inbound', { disposition: 'Scheduling' }],
      ['outbound', { disposition: 'Text Sent', message: 'Your appointment is confirmed.', note: 'Message fallback' }, 'Your appointment is confirmed.'],
      ['inbound', { disposition: 'NP Visit Scheduled', body: 'Tuesday works for me.', message: 'Wrong direction', note: 'Reply fallback' }, 'Tuesday works for me.'],
      ['outbound', { disposition: 'Scheduling', note: 'Sent the scheduling link.' }, 'Sent the scheduling link.'],
      ['inbound', { disposition: 'Scheduling', note: 'Patient asked to reschedule.' }, 'Patient asked to reschedule.'],
      ['outbound', { message: 'Ordinary outbound message.' }, 'Ordinary outbound message.'],
      ['inbound', { body: 'Ordinary patient reply.' }, 'Ordinary patient reply.'],
      ['outbound', {}],
      ['inbound', null],
      ['outbound', { note: null, disposition: '' }],
    ];
    const messages = map(cases, ([direction, metadata], index) => getInteraction({
      attributes: { channel: 'message', direction, metadata, occurred_at: `2026-09-24T10:${ String(index).padStart(2, '0') }:00Z` },
    }));
    const voicemail = getInteraction({
      attributes: { channel: 'voicemail', direction: 'outbound', occurred_at: '2026-09-24T11:00:00Z', metadata: { disposition: 'Left VM', note: 'Requested a callback.' } },
    });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [...messages, voicemail];
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-10-06T12:00:00Z', functionNames: ['Date'] });

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item')
      .should('have.length', messages.length + 1);

    for (const [index, message] of messages.entries()) {
      const [direction, metadata, summary] = cases[index];
      cy
        .get(`.patient-interactions__item time[datetime="${ message.attributes.occurred_at }"]`)
        .closest('.patient-interactions__item')
        .scrollIntoView()
        .within(() => {
          if (metadata?.disposition) {
            cy
              .get('.patient-interactions__item-heading')
              .should('contain', `${ direction === 'inbound' ? 'Inbound' : 'Outbound' } SMS`)
              .and('contain', metadata.disposition);
          } else {
            cy
              .get('.patient-interactions__item-heading')
              .should('not.exist');
          }

          if (summary) {
            cy
              .get('.patient-interactions__summary')
              .should('have.text', summary);
          } else {
            cy
              .get('.patient-interactions__summary')
              .should('not.exist');
          }

          if (!metadata?.disposition && !summary) {
            cy
              .get('.patient-interactions__card')
              .should('not.exist');
          }
        });
    }

    cy
      .contains('.patient-interactions__item', 'Requested a callback.')
      .scrollIntoView()
      .find('.patient-interactions__item-heading')
      .should('contain', 'Outbound Voicemail')
      .and('contain', 'Left VM');

    cy
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];
        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = messages.slice(0, 3);
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview__title')
      .should('have.length', 3)
      .and($titles => {
        expect($titles.toArray().map(title => title.textContent)).to.deep.equal([
          'Outbound Message • 4th of July Text Blast',
          'Inbound Message • Scheduling',
          'Outbound Message • Text Sent',
        ]);
      });

    const author = getClinician({ attributes: { name: 'Jessica Davenport' } });
    const linked = [
      getMessage({ attributes: { direction: 'outbound', status: 'sent', body: 'Linked outbound text.', phone: '+16155550190' }, relationships: { author: getRelationship(author) } }),
      getMessage({ attributes: { direction: 'inbound', status: 'received', body: 'Linked patient reply.', phone: '+16155550190' } }),
      getMessage({ attributes: { direction: 'outbound', status: 'failed', body: 'Linked failed text.', phone: '+16155550190', failure_reason: { code: 'not_opted_in' } } }),
    ];
    const linkedRows = map(linked, (message, index) => getInteraction({
      attributes: { channel: 'message', direction: message.attributes.direction, metadata: { message_id: message.id }, occurred_at: `2026-09-25T10:0${ index }:00Z` },
      relationships: { message: getRelationship(message) },
    }));

    cy
      .routePatientInteractions(fx => {
        fx.data = linkedRows;
        fx.included = [...linked, author];
        return fx;
      })
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .wait('@routePatientInteractions')
      .itsUrl()
      .its('search')
      .should('contain', 'include=action.flow,flow,message.author');

    cy
      .contains('.patient-interactions__item', 'Linked outbound text.')
      .should('contain', 'Jessica Davenport');

    cy
      .contains('.patient-interactions__item', 'Linked patient reply.')
      .should('contain', '+16155550190');

    cy
      .contains('.patient-interactions__item', 'Linked failed text.')
      .should('contain', 'Not delivered')
      .find('.patient-interactions__send-error')
      .should('have.text', 'Not delivered to (615) 555-0190. Patient opted out of texts.');

    cy
      .sendWs({
        category: 'MetadataUpdated',
        resource: { type: 'interactions', id: linkedRows[0].id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { metadata: { message_id: linked[0].id, failed_at: '2026-09-25T10:05:00Z', failure_reason: { code: 'RECIPIENT_NOT_REACHABLE' } } } },
      });

    cy
      .contains('.patient-interactions__item', 'Linked outbound text.')
      .find('.patient-interactions__send-error')
      .should('have.text', 'Not delivered to (615) 555-0190. This number can\'t receive texts.');

    cy
      .get('.patient-interactions-preview__sender')
      .should($senders => {
        expect($senders.toArray().map(sender => sender.textContent.trim())).to.include.members(['Jessica Davenport', '+16155550190']);
      });
  });

  specify('limits anchored one-item pages with included and filtered-out pivots', function() {
    const data = map(range(5), index => ({
      id: `row-${ index }`,
      attributes: { occurred_at: `2026-10-08T0${ index }:00:00Z` },
    }));
    const query = new URLSearchParams({ 'page[at]': 'row-3', 'page[limit]': '1' });

    expect(map(getPage(data, query, data), 'id')).to.deep.equal(['row-3']);
    expect(map(getPage(filter(data, item => item.id !== 'row-3'), query, data), 'id')).to.deep.equal(['row-4']);

    query.set('page[at]', 'row-4');
    expect(getPage(data.slice(0, 4), query, data)).to.deep.equal([]);
  });

  specify('ignores another patient during loading and leaves idle historical updates out of the window', function() {
    const patient = getPatient();
    const otherPatient = getPatient();
    const foreign = getInteraction();
    const rows = map(range(50), index => getInteraction({ attributes: {
      channel: 'voice',
      direction: 'outbound',
      occurred_at: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
      metadata: { note: `Guard row ${ index }`, clinician_name: `Guard sender ${ index }` },
    } }));
    const initial = createResponseGate(responses);
    const countReads = limit => filter(requestCompletions, completion => new URL(completion.requestUrl, 'http://localhost').searchParams.get('page[limit]') === String(limit)).length;
    let previewReads;
    let foreignDelivered;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];
        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (initial.started || query.get('page[limit]') !== '25' || query.get('page[at]') !== rows[25].id) return;
        return initial.reply(req, { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) });
      })
      .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[25].id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date', 'setTimeout', 'clearTimeout'] });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => expect(initial.started).to.equal(true));

    cy
      .contains('.patient-interactions-preview__sender', 'Guard sender 49')
      .should('exist');

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');

    cy
      .window()
      .then(win => {
        foreignDelivered = observeInteractionMessage(win, foreign.id, fixtures);
        previewReads = countReads(3);
        rows[25].attributes.metadata.note = 'Newer server note';
        rows[49].attributes.metadata.clinician_name = 'Newer server sender';
      });

    cy
      .sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: foreign.id },
        payload: { patient: { type: 'patients', id: otherPatient.id }, attributes: { occurred_at: '2026-12-01T12:00:00Z' } },
      });

    cy
      .then(() => foreignDelivered);

    cy
      .then(() => Promise.all(filter(requestCompletions, completion => new URL(completion.requestUrl, 'http://localhost').searchParams.get('page[limit]') === '3')));

    cy
      .get('.patient-interactions-preview__sender')
      .then($senders => {
        const senders = $senders.text();
        const reads = countReads(3);
        const assertUnchanged = () => {
          expect(senders, 'another patient cannot refresh this preview').to.contain('Guard sender 49');
          expect(senders).not.to.contain('Newer server sender');
          expect(reads, 'another patient does not refetch this preview').to.equal(previewReads);
        };
        if (senders.includes('Guard sender 49') && reads === previewReads) return assertUnchanged();
        initial.release();
        return Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]).then(assertUnchanged);
      });

    cy
      .then(() => initial.release());

    cy
      .then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .tick(1000);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item.is-selected')
      .should($item => expect($item.text(), 'another patient cannot replace the current timeline snapshot').to.contain('Guard row 25'))
      .and('be.focused');

    cy
      .then(() => expect(countReads(25), 'another patient does not queue a timeline replacement').to.equal(1));

    cy
      .then(() => {
        rows[0].attributes.occurred_at = '2026-09-01T12:01:00.000Z';
      });

    cy
      .sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: rows[0].id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: '2026-09-01T12:01:00.000Z' } },
      });

    cy
      .contains('.patient-interactions-preview__sender', 'Newer server sender')
      .should('exist');

    cy
      .tick(1000);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item.is-selected')
      .should($item => expect($item.text(), 'idle historical updates retain the current snapshot').to.contain('Guard row 25'))
      .and('be.focused');

    cy
      .contains('.patient-interactions__item', 'Guard row 0')
      .should('not.exist');

    cy
      .then(() => expect(countReads(25), 'an idle unloaded row leaves the current window intact').to.equal(1));
  });

  specify('retries a failed filter replacement after discarding the old feed', function() {
    const patient = getPatient();
    const row = getInteraction({ attributes: { channel: 'voice', occurred_at: '2026-10-08T12:00:00Z', metadata: { note: 'Before replacement' } } });
    let failed = false;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [row];
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (failed || !new URL(req.url).searchParams.has('filter[channel]')) return;
        failed = true;
        req.reply({ statusCode: 422, body: { errors: [{ title: 'Replacement unavailable' }] } });
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

    cy
      .contains('.patient-interactions__item', 'Before replacement')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="appointments"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions')
      .should($feed => {
        expect($feed.find('.patient-interactions__status[role="alert"]').length, 'a failed replacement shows its retryable error').to.equal(1);
      });

    cy
      .get('.patient-interactions__item')
      .should('not.exist');

    cy
      .then(() => {
        row.attributes.metadata.note = 'Recovered replacement';
      });

    cy
      .get('.patient-interactions__status .js-retry')
      .click();

    cy
      .contains('.patient-interactions__item', 'Recovered replacement')
      .should('be.visible');

    cy
      .get('.patient-interactions__status[role="alert"]')
      .should('not.exist');
  });

  specify('cancels an initial timeline on navigation and loads it again on reentry', function() {
    const patient = getPatient();
    const row = getInteraction({ attributes: { channel: 'voice', metadata: { note: 'Reentered interaction' } } });
    const initial = createResponseGate(responses);

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [row];
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (initial.started || new URL(req.url).searchParams.get('page[limit]') !== '25') return;
        return initial.reply(req, { data: [row] });
      })
      .visit(`/patient/${ patient.id }/interactions/${ row.id }`);

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => expect(initial.started).to.equal(true));

    cy
      .get('.patient-interactions .js-workflow')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`);

    cy
      .then(() => initial.release());

    cy
      .then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions')
      .should('not.exist');

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .get('#root')
      .should($root => expect($root.find('.patient-interactions__item').text(), 'the cancelled owner remains reusable').to.contain('Reentered interaction'));
  });

  specify('applies update messages and removes deleted interactions', function() {
    const patient = getPatient();
    const call = getInteraction({ attributes: { channel: 'voice', occurred_at: '2026-10-08T03:00:00Z', metadata: { note: 'Known note' } } });
    const appointment = getInteraction({ attributes: { channel: 'appointment', occurred_at: null, expected_at: '2026-10-08T04:00:00Z', metadata: { status: 'scheduled', appointment_type: 'Known appointment' } } });
    const send = (category, row, attributes = {}) => cy.sendWs({
      category,
      resource: { type: 'interactions', id: row.id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes },
    });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [call, appointment];
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-10-08T12:00:00Z' });

    cy
      .contains('.patient-interactions__item', 'Known note')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Known appointment')
      .find('time')
      .should('have.attr', 'datetime', appointment.attributes.expected_at)
      .and('contain', formatDate(appointment.attributes.expected_at, 'TIME'));

    cy
      .get('.patient-interactions__day')
      .should('have.length', 1);

    const nextDay = '2026-10-09T02:00:00Z';
    send('InteractionScheduled', appointment, { expected_at: nextDay });

    cy
      .contains('.patient-interactions__item', 'Known appointment')
      .find('time')
      .should('have.attr', 'datetime', nextDay)
      .and('contain', formatDate(nextDay, 'TIME'));

    cy
      .get('.patient-interactions__day')
      .should('have.length', 2)
      .last()
      .should('contain', 'Known appointment')
      .find('.js-date-label')
      .should('contain', formatDate(nextDay, 'DATE'));

    cy
      .get('.patient-interactions__list time')
      .should($times => {
        expect(map($times.toArray(), time => time.getAttribute('datetime'))).to.deep.equal([call.attributes.occurred_at, nextDay]);
      });

    const beforeCall = '2026-10-08T02:00:00Z';
    send('InteractionScheduled', appointment, { expected_at: beforeCall });

    cy
      .contains('.patient-interactions__item', 'Known appointment')
      .find('time')
      .should('have.attr', 'datetime', beforeCall)
      .and('contain', formatDate(beforeCall, 'TIME'));

    cy
      .get('.patient-interactions__day')
      .should('have.length', 1)
      .find('.js-date-label')
      .should('contain', formatDate(beforeCall, 'DATE'));

    cy
      .get('.patient-interactions__list time')
      .should($times => {
        expect(map($times.toArray(), time => time.getAttribute('datetime'))).to.deep.equal([beforeCall, call.attributes.occurred_at]);
      });

    send('MetadataUpdated', call, { metadata: { note: 'Updated note' } });

    cy
      .contains('.patient-interactions__item', 'Updated note')
      .should('exist');

    send('InteractionCompleted', call, { occurred_at: '2026-10-09T02:00:00Z' });

    cy
      .get('.patient-interactions__day')
      .should('have.length', 2)
      .first()
      .should('contain', 'Known appointment')
      .and('not.contain', 'Updated note');

    cy
      .get('.patient-interactions__day')
      .last()
      .should('contain', 'Updated note')
      .find('.js-date-label')
      .should('contain', formatDate('2026-10-09T02:00:00Z', 'DATE'));

    send('InteractionCancelled', appointment, { cancelled_at: '2026-10-08T05:00:00Z' });

    cy
      .contains('.patient-interactions__item', 'Known appointment')
      .should('contain', 'cancelled');

    send('ResourceDeleted', call);

    cy
      .contains('.patient-interactions__item', 'Updated note')
      .should('not.exist');

    send('ResourceDeleted', appointment);

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');
  });

  specify('refetches the latest three while collapsed', function() {
    const patient = getPatient();
    const rows = map(range(4), index => getInteraction({
      attributes: {
        direction: 'inbound',
        occurred_at: `2026-10-08T0${ index }:00:00Z`,
        metadata: { message: `Live row ${ index }`, from: `Sender ${ index }` },
      },
    }));
    const added = getInteraction({
      attributes: { direction: 'inbound', occurred_at: '2026-10-08T04:00:00Z', metadata: { message: 'New live row', from: 'New sender' } },
    });
    const send = (category, row, attributes = {}) => cy.sendWs({
      category,
      resource: { type: 'interactions', id: row.id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes },
    });

    cy
      .viewport(1280, 900)
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];
        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/workflow`, { now: '2026-10-08T12:00:00Z' });

    cy
      .get('.patient-interactions-preview__sender')
      .should('have.length', 3);

    cy
      .get('.patient__frame .js-sidebar-button')
      .then($button => {
        if ($button.attr('aria-expanded') !== 'true') cy.wrap($button).click();
      });

    cy
      .get('.patient__frame .js-sidebar-button')
      .should('have.attr', 'aria-expanded', 'true')
      .click()
      .should('have.attr', 'aria-expanded', 'false');

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        const subscription = stub.lastCall.args[0];
        expect(subscription.name).to.equal('Subscribe');
        expect(subscription.data.resources).to.deep.include({ type: 'patients', id: patient.id });
      });

    cy.then(() => rows.push(added));
    send('ResourceCreated', added, { channel: 'message', direction: 'inbound', metadata: added.attributes.metadata });

    cy
      .get('.patient-interactions-preview__sender')
      .should($senders => {
        expect($senders.toArray().map(sender => sender.textContent)).to.deep.equal(['Sender 2', 'Sender 3', 'New sender']);
      });

    cy.then(() => {
      added.attributes.occurred_at = '2026-10-07T04:00:00Z';
    });
    send('InteractionCompleted', added, { occurred_at: '2026-10-07T04:00:00Z' });

    cy
      .get('.patient-interactions-preview__sender')
      .should($senders => {
        expect($senders.toArray().map(sender => sender.textContent)).to.deep.equal(['Sender 1', 'Sender 2', 'Sender 3']);
      });

    const removed = rows[3];
    cy.then(() => rows.splice(3, 1));
    send('ResourceDeleted', removed);

    cy
      .get('.patient-interactions-preview__sender')
      .should($senders => {
        expect($senders.toArray().map(sender => sender.textContent)).to.deep.equal(['Sender 0', 'Sender 1', 'Sender 2']);
      });
  });

  specify('makes progress through update bursts and retains newer navigation and filtering', function() {
    for (const destination of ['refresh', 'interaction', 'filtered-date']) {
      const patient = getPatient();
      const rows = map(range(50), index => getInteraction({ attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
        metadata: { note: `Burst row ${ index }`, clinician_name: `Burst clinician ${ index }` },
      } }));
      const target = rows[37];
      const linked = rows[49];
      const deleted = rows[36];
      const deletedNext = rows[48];
      const initial = createResponseGate(responses);
      const followup = createResponseGate(responses);
      const action = getAction({ attributes: { name: 'Live burst action' }, relationships: { patient: getRelationship(patient) } });
      const send = (category, row, attributes = {}) => cy.sendWs({
        category,
        resource: { type: 'interactions', id: row.id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes },
      });
      const firstTimestamp = '2026-12-01T12:00:00Z';
      const latestTimestamp = '2026-12-02T12:00:00Z';
      let followupRead;

      cy
        .routesForPatientWorkflow()
        .routePatient(fx => {
          fx.data = patient;
          return fx;
        })
        .routeSettings('sidebar', ['interactions'])
        .routePanels(fx => {
          fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];
          return fx;
        })
        .routeWidgets(fx => {
          fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];
          return fx;
        })
        .routeAction(fx => {
          fx.data = action;
          return fx;
        })
        .routePatientInteractions(fx => {
          fx.data = rows;
          return fx;
        })
        .intercept('GET', '/api/patients/*/interactions*', req => {
          const query = new URL(req.url).searchParams;
          if (query.get('page[limit]') !== '25' || query.get('page[at]') !== target.id || query.has('filter[channel]')) return;
          const body = { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) };
          if (!initial.started) return initial.reply(req, body);
          if (!followup.started) return followup.reply(req, body);
        })
        .visitOnClock(`/patient/${ patient.id }/interactions/${ target.id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

      cy
        .get('.patient-interactions[aria-busy="true"]')
        .should(() => {
          expect(initial.started).to.equal(true);
        });

      cy
        .get('@wsHandleMessage')
        .should('have.been.called');

      cy.then(() => {
        target.attributes.occurred_at = firstTimestamp;
        linked.attributes.metadata = { note: 'Live burst note', clinician_name: 'Burst clinician 49' };
        linked.relationships.action = getRelationship(action);
      });
      send('InteractionCompleted', target, { occurred_at: firstTimestamp });
      send('MetadataUpdated', linked, { metadata: { note: 'Live burst note', clinician_name: 'Burst clinician 49' }, action_id: action.id });
      cy.wait('@routeAction');
      cy.then(() => initial.release());
      cy.then(() => {
        const firstRead = find(requestCompletions, completion => {
          const query = new URL(completion.requestUrl, 'http://localhost').searchParams;
          return query.get('page[at]') === target.id && query.get('page[limit]') === '25';
        });
        expect(firstRead, 'initial native read is tracked').to.exist;
        return Cypress.Promise.all([initial.drain, firstRead]);
      });

      cy
        .get('.patient-interactions[aria-busy="true"]')
        .should(() => {
          expect(followup.started, 'a follow-up is pending after the first snapshot commits').to.equal(true);
        });

      cy
        .get('.patient-interactions')
        .then($feed => {
          const $selected = $feed.find('.patient-interactions__item.is-selected');
          const $linked = $feed.find('.patient-interactions__item').filter((index, item) => item.textContent.includes('Live burst note'));
          const snapshot = {
            selected: $selected.text().includes('Burst row 37'),
            focused: $selected[0] === $feed[0].ownerDocument.activeElement,
            timestamp: $selected.find('time').attr('datetime'),
            action: $linked.find('.js-action').text(),
          };
          const assertProgress = () => {
            expect(snapshot.selected, 'first window commits while its follow-up is held').to.equal(true);
            expect(snapshot.focused, 'selection survives the first commit').to.equal(true);
            expect(snapshot.timestamp, 'pending response retains the live timestamp').to.equal(firstTimestamp);
            expect(snapshot.action, 'pending response retains the new work link').to.contain('Live burst action');
          };
          if (snapshot.selected && snapshot.focused && snapshot.timestamp === firstTimestamp && snapshot.action.includes('Live burst action')) return assertProgress();
          // Drain held responses before reporting a controlled regression failure.
          followup.release();
          return Cypress.Promise.all([followup.drain, drainInteractionRequests(requestCompletions)]).then(assertProgress);
        });

      cy.then(() => {
        target.attributes.occurred_at = latestTimestamp;
        linked.attributes.metadata = { note: 'Latest burst note', clinician_name: 'Burst clinician 49' };
        linked.relationships.action = getRelationship();
        rows.splice(rows.indexOf(deleted), 1);
        rows.splice(rows.indexOf(deletedNext), 1);
      });
      send('InteractionCompleted', target, { occurred_at: latestTimestamp });
      send('MetadataUpdated', linked, { metadata: { note: 'Latest burst note', clinician_name: 'Burst clinician 49' }, action_id: null });
      send('ResourceDeleted', deleted);
      send('ResourceDeleted', deletedNext);

      cy
        .contains('.patient-interactions__item', 'Latest burst note')
        .find('.js-action')
        .should('not.exist');

      cy
        .contains('.patient-interactions__item', 'Burst row 36')
        .should('not.exist');

      cy
        .contains('.patient-interactions__item', 'Burst row 48')
        .should('not.exist');

      cy.then(() => {
        const reads = filter(requestCompletions, completion => {
          const query = new URL(completion.requestUrl, 'http://localhost').searchParams;
          return query.get('page[at]') === target.id && query.get('page[limit]') === '25';
        });
        followupRead = reads[1];
        expect(followupRead, 'follow-up native read is tracked').to.exist;
        expect(followupRead.requestSignal.aborted, 'update burst leaves the pending read running').to.equal(false);
      });

      if (destination === 'interaction') {
        cy
          .contains('.patient-interactions-preview__link', 'Burst clinician 49')
          .click({ scrollBehavior: false });

        cy
          .get('.patient-interactions__item.is-selected')
          .should('contain', 'Latest burst note')
          .and('be.focused');

        cy.then(() => {
          expect(followupRead.requestSignal.aborted, 'new interaction navigation cancels the older read').to.equal(true);
        });
      }
      if (destination === 'filtered-date') {
        cy
          .get('.patient-interactions__filters [data-filter="messages"]')
          .should('have.attr', 'aria-pressed', 'true')
          .click({ scrollBehavior: false })
          .should('have.attr', 'aria-pressed', 'false');

        cy
          .get('.patient-interactions[aria-busy="false"]')
          .should('be.visible');

        cy.then(() => {
          expect(followupRead.requestSignal.aborted, 'new filtering cancels the older read').to.equal(true);
        });

        cy
          .get('.patient-interactions__toolbar-date .js-date-button')
          .click({ scrollBehavior: false });

        cy
          .contains('.js-picklist-item', 'The very beginning')
          .click();

        cy
          .contains('.patient-interactions__item', 'Burst row 0')
          .should('be.visible');
      }

      cy.then(() => followup.release());
      cy.then(() => Cypress.Promise.all([initial.drain, followup.drain, drainInteractionRequests(requestCompletions)]));

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .should('be.visible');

      if (destination === 'filtered-date') {
        cy
          .contains('.patient-interactions__item', 'Burst row 0')
          .should('be.visible');

        cy
          .get('.patient-interactions__filters [data-filter="messages"]')
          .should('have.attr', 'aria-pressed', 'false');
      } else {
        cy
          .get('.patient-interactions__item.is-selected')
          .should('contain', destination === 'interaction' ? 'Latest burst note' : 'Burst row 37')
          .and('be.focused')
          .find('time')
          .should('have.attr', 'datetime', destination === 'interaction' ? linked.attributes.occurred_at : latestTimestamp);
      }

      cy
        .contains('.patient-interactions__item', 'Latest burst note')
        .find('.js-action')
        .should('not.exist');

      cy
        .contains('.patient-interactions__item', 'Burst row 48')
        .should('not.exist');
    }
  });

  specify('settles sustained updates, repairs paging, and yields to newer navigation and filters', function() {
    const patient = getPatient();
    const rows = map(range(100), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
      metadata: { note: `Settling row ${ index }`, clinician_name: `Settling clinician ${ index }` },
    } }));
    const target = rows[50];
    const initial = createResponseGate(responses);
    const followup = createResponseGate(responses);
    const repair = createResponseGate(responses);
    const edge = createResponseGate(responses);
    let anchoredReads = 0;
    let paging = false;
    const pagingGate = query => {
      if (!paging) return;
      if (!repair.started && !query.has('page[before]') && !query.has('page[after]')) return repair;
      if (!edge.started && query.get('page[before]') === rows[25].id) return edge;
    };
    const update = minute => {
      const timestamp = `2026-10-21T12:${ String(minute).padStart(2, '0') }:00.000Z`;

      cy
        .then(() => {
          target.attributes.occurred_at = timestamp;
        });

      cy
        .sendWs({
          category: 'InteractionCompleted',
          resource: { type: 'interactions', id: target.id },
          payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: timestamp } },
        });
      if (minute > 1) {
        cy
          .contains('.patient-interactions__item', 'Settling row 50')
          .find('time')
          .should('have.attr', 'datetime', timestamp);
      }
    };
    const mainReads = () => filter(requestCompletions, completion => new URL(completion.requestUrl, 'http://localhost').searchParams.get('page[limit]') === '25').length;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];
        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (query.get('page[limit]') !== '25') return;
        const body = { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) };
        if (query.get('page[at]') === target.id) {
          anchoredReads++;
          if (anchoredReads === 1) return initial.reply(req, body);
          if (anchoredReads === 2) return followup.reply(req, body);
        }
        return pagingGate(query)?.reply(req, body);
      })
      .visitOnClock(`/patient/${ patient.id }/interactions/${ target.id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date', 'setTimeout', 'clearTimeout'] });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => {
        expect(initial.started).to.equal(true);
      });

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');
    update(1);

    cy
      .then(() => initial.release());

    cy
      .then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    for (const minute of [2, 3, 4]) {
      cy
        .tick(100);
      update(minute);

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .should('be.visible');

      cy
        .then(() => expect(anchoredReads, 'events retain the settling interval').to.equal(1));
    }

    cy
      .tick(199);

    cy
      .then(() => expect(anchoredReads, 'refresh remains bounded by its original deadline').to.equal(1));

    cy
      .tick(1);

    cy
      .get('.patient-interactions')
      .should($feed => {
        expect(followup.started, 'sustained events do not postpone the original 500 ms deadline').to.equal(true);
        expect($feed.attr('aria-busy'), 'the bounded follow-up is running').to.equal('true');
      });
    update(5);

    cy
      .then(() => followup.release());

    cy
      .then(() => Cypress.Promise.all([followup.drain, drainInteractionRequests(requestCompletions)]));

    for (const minute of [6, 7, 8]) {
      cy
        .tick(100);
      update(minute);

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .should('be.visible');

      cy
        .then(() => expect(anchoredReads, 'each completed read gets a settling interval').to.equal(2));
    }

    cy
      .tick(200);

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should(() => {
        expect(anchoredReads, 'one final refresh converges after the stream stops').to.equal(3);
      });

    cy
      .contains('.patient-interactions__item', 'Settling row 50')
      .find('time')
      .should('have.attr', 'datetime', '2026-10-21T12:08:00.000Z');

    cy
      .tick(1000);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .then(() => expect(anchoredReads, 'idle convergence leaves no refresh loop').to.equal(3));

    update(9);

    cy
      .contains('.patient-interactions__item', 'Settling row 50')
      .find('time')
      .should('have.attr', 'datetime', '2026-10-21T12:09:00.000Z');

    cy
      .window()
      .then(win => new Cypress.Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))));

    cy
      .then(() => {
        paging = true;
      });

    cy
      .get('.patient-interactions')
      .scrollTo('top')
      .should('have.prop', 'scrollTop', 0);

    cy
      .get('.patient-interactions')
      .should(() => {
        expect(repair.started, 'edge paging repairs its invalidated cursor first').to.equal(true);
      });
    update(10);

    cy
      .then(() => repair.release());

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => {
        expect(edge.started, 'automatic paging advances despite another update during repair').to.equal(true);
      });
    update(11);

    cy
      .then(() => edge.release());

    cy
      .then(() => Cypress.Promise.all([repair.drain, edge.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .contains('.patient-interactions__item', 'Settling row 0')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Settling row 50')
      .find('time')
      .should('have.attr', 'datetime', '2026-10-21T12:11:00.000Z');

    cy
      .contains('.patient-interactions-preview__link', 'Settling clinician 99')
      .click({ scrollBehavior: false });

    cy
      .contains('.patient-interactions__item.is-selected', 'Settling row 99')
      .should('be.focused');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .tick(1000);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .contains('.patient-interactions__item.is-selected', 'Settling row 99')
      .should('be.focused');

    cy
      .then(() => {
        rows[99].attributes.occurred_at = '2026-12-09T12:01:00.000Z';
      });

    cy
      .sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: rows[99].id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: '2026-12-09T12:01:00.000Z' } },
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false })
      .should('have.attr', 'aria-pressed', 'false');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .then(() => drainInteractionRequests(requestCompletions));
    let filteredReads;

    cy
      .then(() => {
        filteredReads = mainReads();
      });

    cy
      .tick(1000);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .then(() => expect(mainReads(), 'new filters cancel the older refresh deadline').to.equal(filteredReads));

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .should('have.attr', 'aria-pressed', 'false');
  });

  specify('retries dirty paging repairs and settles an exhausted repair', function() {
    for (const scenario of ['retry', 'empty']) {
      const patient = getPatient();
      const rows = map(range(50), index => getInteraction({ attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
        metadata: { note: `Repair row ${ index }` },
      } }));
      const moved = rows[13];
      const timestamp = '2026-11-02T12:00:00.000Z';
      let repairs = 0;
      let edges = 0;

      cy
        .routesForPatientWorkflow()
        .routePatient(fx => {
          fx.data = patient;
          return fx;
        })
        .routePatientInteractions(fx => {
          fx.data = rows;
          return fx;
        })
        .intercept('GET', '/api/patients/*/interactions*', req => {
          const query = new URL(req.url).searchParams;
          if (query.get('page[limit]') !== '25' || query.has('page[at]')) return;
          if (!query.has('page[before]') && !query.has('page[after]')) repairs++;
          if (query.get('page[before]') !== rows[0]?.id) return;
          edges++;
          if (edges === 1) req.reply({ statusCode: 422, body: { errors: [{ title: 'Adjacent page unavailable' }] } });
        })
        .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[25].id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date', 'setTimeout', 'clearTimeout'] });

      cy
        .contains('.patient-interactions__item.is-selected', 'Repair row 25')
        .should('be.focused');

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .should('be.visible');

      cy
        .then(() => {
          moved.attributes.occurred_at = timestamp;
        });

      cy
        .sendWs({
          category: 'InteractionCompleted',
          resource: { type: 'interactions', id: moved.id },
          payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: timestamp } },
        });

      cy
        .contains('.patient-interactions__item', 'Repair row 13')
        .find('time')
        .should('have.attr', 'datetime', timestamp);

      cy
        .window()
        .then(win => new Cypress.Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))));

      if (scenario === 'empty') {
        cy
          .then(() => rows.splice(0));
      }

      cy
        .get('.patient-interactions')
        .scrollTo('top');

      if (scenario === 'retry') {
        cy
          .get('.js-paging-error')
          .should('be.visible')
          .find('.js-retry')
          .click();

        cy
          .contains('.patient-interactions__item', 'Repair row 0')
          .should('exist');

        cy
          .contains('.patient-interactions__item', 'Repair row 49')
          .should('exist');
      } else {
        cy
          .get('.patient-interactions')
          .should($feed => {
            const $empty = $feed.find('.patient-interactions__empty');
            expect($empty.length, 'an exhausted repair settles as an empty feed').to.equal(1);
            expect($empty).to.be.visible;
          });
      }

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .should('be.visible');

      cy
        .tick(1000);

      cy
        .then(() => drainInteractionRequests(requestCompletions));

      cy
        .then(() => {
          expect(repairs, 'retry retains the cursor repair; an empty repair settles once').to.equal(scenario === 'retry' ? 2 : 1);
          expect(edges, 'an empty repaired window never requests an undefined cursor').to.equal(scenario === 'retry' ? 2 : 0);
        });

      cy
        .get('.js-paging-error')
        .should('not.be.visible');
    }
  });

  specify('retains newer later-page values and hydrates previously unloaded links', function() {
    const patient = getPatient();
    const rows = map(range(50), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: new Date(Date.UTC(2026, 8, index + 1, 12)).toISOString(),
      metadata: { note: `Later page row ${ index }` },
    } }));
    const initial = createResponseGate(responses);
    const action = getAction({ attributes: { name: 'Previously unloaded work' }, relationships: { patient: getRelationship(patient) } });
    rows[47].attributes.metadata = { note: 'Updated since creation' };

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routeAction(fx => {
        fx.data = action;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (initial.started || query.get('page[limit]') !== '25' || query.has('page[before]')) return;
        return initial.reply(req, { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) });
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-09-01T12:00:00Z' });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => {
        expect(initial.started).to.equal(true);
      });

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');

    cy.sendWs({
      category: 'MetadataUpdated',
      resource: { type: 'interactions', id: rows[0].id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes: { metadata: { note: 'Earlier event note' }, action_id: action.id } },
    });
    cy.sendWs({
      category: 'ResourceCreated',
      resource: { type: 'interactions', id: rows[47].id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes: { channel: 'voice', direction: 'inbound', metadata: { note: 'Creation-time note' } } },
    });
    cy.wait('@routeAction');
    cy.then(() => {
      // The older page starts after these events and returns the current server state.
      rows[0].attributes.metadata = { note: 'Newer server note' };
      rows[0].relationships.action = getRelationship(action);
      initial.release();
    });
    cy.then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .contains('.patient-interactions__item', 'Newer server note')
      .should('be.visible')
      .find('.js-action')
      .should('contain', 'Previously unloaded work');

    cy
      .contains('.patient-interactions__item', 'Updated since creation')
      .should('exist');
  });

  specify('runs the queued reconciliation after a superseded snapshot fails', function() {
    const patient = getPatient();
    const rows = map(range(3), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: `2026-10-0${ index + 1 }T12:00:00Z`,
      metadata: { note: `Retry row ${ index }` },
    } }));
    const initial = createResponseGate(responses);
    const timestamp = '2026-10-05T12:00:00Z';

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (initial.started || query.get('page[at]') !== rows[1].id) return;
        return initial.reply(req, { errors: [{ title: 'Snapshot unavailable' }] }, 422);
      })
      .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[1].id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => {
        expect(initial.started).to.equal(true);
      });

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');

    cy.then(() => {
      rows[1].attributes.occurred_at = timestamp;
    });
    cy.sendWs({
      category: 'InteractionCompleted',
      resource: { type: 'interactions', id: rows[1].id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: timestamp } },
    });
    cy.then(() => initial.release());
    cy.then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .contains('.patient-interactions__item.is-selected', 'Retry row 1')
      .should('be.focused')
      .find('time')
      .should('have.attr', 'datetime', timestamp);
  });

  specify('reconciles late windows after deletion and timestamp updates', function() {
    const patient = getPatient();
    const timestamp = '2026-10-31T12:00:00Z';
    for (const [category, index] of [['ResourceDeleted', 25], ['ResourceDeleted', 13], ['InteractionCompleted', 0]]) {
      const rows = map(range(50), row => getInteraction({ attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, row + 1)).toISOString(),
        metadata: { note: `Pending row ${ row }` },
      } }));
      const changed = rows[index];
      const older = createResponseGate(responses);

      cy
        .routesForPatientWorkflow()
        .routePatient(fx => {
          fx.data = patient;
          return fx;
        })
        .routePatientInteractions(fx => {
          fx.data = rows;
          return fx;
        })
        .intercept('GET', '/api/patients/*/interactions*', req => {
          const query = new URL(req.url).searchParams;
          if (!query.has('page[before]')) return;
          // Cover a missing cursor and a response captured before the event.
          const captured = JSON.parse(JSON.stringify(getPage(rows, query, rows)));
          return older.reply(req, {
            get data() {
              return index === 13 ? getPage(rows, query, rows) : captured;
            },
          });
        })
        .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[25].id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

      cy
        .contains('.patient-interactions__item', 'Pending row 25')
        .should('be.focused');

      cy
        .get('.patient-interactions')
        .scrollTo('top');

      cy
        .get('.patient-interactions[aria-busy="true"]')
        .should(() => {
          expect(older.started).to.equal(true);
        });

      cy.then(() => {
        if (category === 'ResourceDeleted') rows.splice(rows.indexOf(changed), 1);
        else changed.attributes.occurred_at = timestamp;
      });
      cy.sendWs({
        category,
        resource: { type: 'interactions', id: changed.id },
        payload: {
          patient: { type: 'patients', id: patient.id },
          attributes: category === 'InteractionCompleted' ? { occurred_at: timestamp } : {},
        },
      });

      cy.then(() => older.release());
      cy.then(() => Cypress.Promise.all([older.drain, drainInteractionRequests(requestCompletions)]));

      cy
        .contains('.patient-interactions__item', 'Pending row 0')
        .should('exist');

      if (category === 'ResourceDeleted') {
        cy
          .contains('.patient-interactions__item', `Pending row ${ index }`)
          .should('not.exist');
      } else {
        cy
          .contains('.patient-interactions__item', 'Pending row 0')
          .find('time')
          .should('have.attr', 'datetime', timestamp);
      }

      cy
        .get('.patient-interactions__item')
        .should('have.length', category === 'ResourceDeleted' ? 49 : 50);
    }
  });

  specify('preserves the initial destination when interaction events supersede loading', function() {
    const patient = getPatient();
    const timestamp = '2026-08-01T12:00:00Z';
    for (const category of ['InteractionCompleted', 'ResourceDeleted']) {
      const rows = map(range(50), index => getInteraction({ attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, index + 1)).toISOString(),
        metadata: { note: `Initial row ${ index }` },
      } }));
      const target = rows[25];
      const initial = createResponseGate(responses);

      cy
        .routesForPatientWorkflow()
        .routePatient(fx => {
          fx.data = patient;
          return fx;
        })
        .routePatientInteractions(fx => {
          fx.data = rows;
          return fx;
        })
        .intercept('GET', '/api/patients/*/interactions*', req => {
          const query = new URL(req.url).searchParams;
          if (query.get('page[at]') !== target.id || initial.started) return;
          return initial.reply(req, { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) });
        })
        .visitOnClock(`/patient/${ patient.id }/interactions/${ target.id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

      cy
        .get('.patient-interactions[aria-busy="true"]')
        .should(() => {
          expect(initial.started).to.equal(true);
        });

      cy
        .get('@wsHandleMessage')
        .should('have.been.called');

      cy.then(() => {
        if (category === 'ResourceDeleted') rows.splice(rows.indexOf(target), 1);
        else target.attributes.occurred_at = timestamp;
      });
      cy.sendWs({
        category,
        resource: { type: 'interactions', id: target.id },
        payload: {
          patient: { type: 'patients', id: patient.id },
          attributes: category === 'InteractionCompleted' ? { occurred_at: timestamp } : {},
        },
      });

      cy.then(() => initial.release());
      cy.then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

      if (category === 'InteractionCompleted') {
        cy
          .contains('.patient-interactions__item.is-selected', 'Initial row 25')
          .should('be.focused')
          .find('time')
          .should('have.attr', 'datetime', timestamp);
      } else {
        cy
          .contains('.patient-interactions__item', 'Initial row 49')
          .should('be.visible');

        cy
          .contains('.patient-interactions__item', 'Initial row 25')
          .should('not.exist');
      }
    }
  });

  specify('keeps the viewed date when a queued filter anchor moves before refresh', function() {
    const patient = getPatient();
    const rows = map(range(120), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: new Date(Date.UTC(2026, 0, Math.floor(index / 2) + 1, 12)).toISOString(),
      metadata: { note: `Queued row ${ index }` },
    } }));
    const refresh = createResponseGate(responses);
    const otherTimestamp = new Date(Date.parse(rows[90].attributes.occurred_at) + 60000).toISOString();
    let anchor;
    let dateLabel;
    let delivered;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (refresh.started || !query.has('filter[channel]') || !query.has('page[at]')) return;
        anchor = find(rows, row => row.id === query.get('page[at]'));
        return refresh.reply(req, { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) });
      })
      .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[80].id }`, { now: '2026-03-20T12:00:00Z', functionNames: ['Date', 'setTimeout', 'clearTimeout'] });

    cy
      .contains('.patient-interactions__item', 'Queued row 80')
      .should('be.focused');

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');

    cy
      .get('.patient-interactions__toolbar-date .js-date-label')
      .then($label => {
        dateLabel = $label.text();
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => expect(refresh.started).to.equal(true));

    cy
      .window()
      .then(win => {
        delivered = observeInteractionMessage(win, rows[90].id, fixtures);
        rows[90].attributes.occurred_at = otherTimestamp;
      });

    cy
      .sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: rows[90].id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: otherTimestamp } },
      });

    cy
      .then(() => delivered);

    cy
      .then(() => refresh.release());

    cy
      .then(() => Cypress.Promise.all([refresh.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .window()
      .then(win => {
        delivered = observeInteractionMessage(win, anchor.id, fixtures);
        anchor.attributes.occurred_at = '2025-01-01T12:00:00Z';
      });

    cy
      .then(() => cy.sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: anchor.id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: '2025-01-01T12:00:00Z' } },
      }));

    cy
      .then(() => delivered);

    cy
      .tick(500);

    cy
      .then(() => drainInteractionRequests(requestCompletions));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date .js-date-label')
      .should($label => expect($label.text(), 'queued reconciliation retains the requested day').to.equal(dateLabel));

    cy
      .get('.patient-interactions__item')
      .should($items => expect($items.text()).not.to.contain(anchor.attributes.metadata.note));
  });

  specify('keeps the viewed date when a filter anchor moves during replacement', function() {
    const patient = getPatient();
    const rows = map(range(120), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: new Date(Date.UTC(2026, 0, Math.floor(index / 2) + 1, 12)).toISOString(),
      metadata: { note: `Filter row ${ index }` },
    } }));
    const refresh = createResponseGate(responses);
    const timestamp = '2025-01-01T12:00:00Z';
    let anchor;
    let dateLabel;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (refresh.started || !query.has('filter[channel]') || !query.has('page[at]')) return;
        anchor = find(rows, row => row.id === query.get('page[at]'));
        return refresh.reply(req, { data: JSON.parse(JSON.stringify(getPage(rows, query, rows))) });
      })
      .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[80].id }`, { now: '2026-03-20T12:00:00Z', functionNames: ['Date'] });

    cy
      .contains('.patient-interactions__item', 'Filter row 80')
      .should('be.focused');

    cy
      .get('@wsHandleMessage')
      .should('have.been.called');

    cy
      .get('.patient-interactions__toolbar-date .js-date-label')
      .then($label => {
        dateLabel = $label.text();
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should(() => {
        expect(refresh.started).to.equal(true);
        expect(anchor).to.exist;
      });

    cy.then(() => {
      anchor.attributes.occurred_at = timestamp;
      return cy.sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: anchor.id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: timestamp } },
      });
    });

    cy.then(() => refresh.release());
    cy.then(() => Cypress.Promise.all([refresh.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date .js-date-label')
      .should($label => {
        expect($label.text(), 'viewed date retained after filter reconciliation').to.equal(dateLabel);
      });
  });

  specify('reconciles older and newer paging boundaries after loaded rows move', function() {
    const patient = getPatient();
    for (const [index, timestamp] of [[13, '2026-08-01T00:00:00Z'], [37, '2026-12-01T00:00:00Z']]) {
      const rows = map(range(50), row => getInteraction({ attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, row + 1)).toISOString(),
        metadata: { note: `Boundary row ${ row }` },
      } }));
      const moved = rows[index];

      cy
        .routesForPatientWorkflow()
        .routePatient(fx => {
          fx.data = patient;
          return fx;
        })
        .routePatientInteractions(fx => {
          fx.data = rows;
          return fx;
        })
        .intercept('GET', '/api/patients/*/interactions*', req => {
          const query = new URL(req.url).searchParams;
          if (query.get('page[limit]') === '25' && !query.has('page[at]') && !query.has('page[before]') && !query.has('page[after]')) req.alias = 'reconciledWindow';
        })
        .visitOnClock(`/patient/${ patient.id }/interactions/${ rows[25].id }`, { now: '2026-11-01T12:00:00Z', functionNames: ['Date'] });

      cy
        .get('.patient-interactions__item')
        .should('have.length', 25);

      cy.then(() => {
        moved.attributes.occurred_at = timestamp;
      });
      cy.sendWs({
        category: 'InteractionCompleted',
        resource: { type: 'interactions', id: moved.id },
        payload: { patient: { type: 'patients', id: patient.id }, attributes: { occurred_at: timestamp } },
      });

      cy
        .get('.patient-interactions[aria-busy="false"]')
        .scrollTo('bottom')
        .scrollTo('top');

      cy
        .get('.patient-interactions__item')
        .should('have.length', 50);

      cy
        .wait('@reconciledWindow');

      cy
        .contains('.patient-interactions__item', 'Boundary row 0')
        .should('exist');

      cy
        .contains('.patient-interactions__item', 'Boundary row 49')
        .should('exist');
    }
  });

  specify('hydrates new work links outside the newest-three widget', function() {
    const patient = getPatient();
    const rows = map(range(4), index => getInteraction({ attributes: {
      channel: 'voice',
      occurred_at: `2026-10-08T0${ index }:00:00Z`,
      metadata: { note: `Linked row ${ index }` },
    } }));
    const actionFlow = getFlow({ attributes: { name: 'Hydrated action flow' }, relationships: { patient: getRelationship(patient) } });
    const action = getAction({ attributes: { name: 'Hydrated action' }, relationships: { patient: getRelationship(patient), flow: getRelationship(actionFlow) } });
    const flow = getFlow({ attributes: { name: 'Hydrated standalone flow' }, relationships: { patient: getRelationship(patient), state: getRelationship(stateTodo), owner: getRelationship(teamCoordinator) } });
    const missingAction = getAction({ attributes: { name: 'Unavailable linked action' }, relationships: { patient: getRelationship(patient), flow: getRelationship(flow), state: getRelationship(stateTodo), owner: getRelationship(teamCoordinator) } });
    const send = attributes => cy.sendWs({
      category: 'MetadataUpdated',
      resource: { type: 'interactions', id: rows[0].id },
      payload: { patient: { type: 'patients', id: patient.id }, attributes },
    });

    cy
      .routesForPatientAction()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .routeAction(fx => {
        fx.data = action;
        fx.included = [actionFlow];
        return fx;
      })
      .routeFlow(fx => {
        flow.relationships['program-flow'] = fx.data.relationships['program-flow'];
        flow.relationships.program = fx.data.relationships.program;
        fx.data = flow;
        return fx;
      })
      .routeFlowActions(fx => {
        fx.data = [];
        return fx;
      })
      .routeFlowActivity()
      .intercept('GET', `/api/flows/${ actionFlow.id }*`, { statusCode: 422, body: { errors: [{ title: 'Flow unavailable' }] } })
      .as('failedLinkedFlow')
      .intercept('GET', `/api/actions/${ missingAction.id }*`, { body: { data: missingAction, included: [flow] } })
      .intercept({ method: 'GET', url: `/api/actions/${ missingAction.id }*`, times: 1 }, { statusCode: 422, body: { errors: [{ title: 'Action unavailable' }] } })
      .as('failedLinkedAction')
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-10-08T12:00:00Z' });

    cy
      .contains('.patient-interactions__item', 'Linked row 0')
      .should('exist');

    send({ action_id: action.id, flow_id: actionFlow.id });

    cy
      .contains('.patient-interactions__item', 'Linked row 0')
      .find('.js-action')
      .should('contain', 'Hydrated action flow: Hydrated action');

    cy
      .wait('@routeAction')
      .wait('@failedLinkedFlow');

    send({ action_id: null, flow_id: null });

    cy
      .contains('.patient-interactions__item', 'Linked row 0')
      .find('.js-action')
      .should('not.exist');

    send({ action_id: missingAction.id, flow_id: flow.id });

    cy
      .contains('.patient-interactions__item', 'Linked row 0')
      .find('.js-action')
      .should('contain', 'Hydrated standalone flow')
      .and('not.contain', 'undefined');

    cy
      .wait('@routeFlow')
      .wait('@failedLinkedAction');

    cy
      .contains('.patient-interactions__item', 'Linked row 0')
      .find('.js-action')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/flow/${ flow.id }`);

    cy
      .get('.patient-flow__name')
      .should('contain', 'Hydrated standalone flow');
  });

  specify('owns the patient subscription before workflow readiness and clears child state on navigation', function() {
    const patient = getPatient();
    const flow = getFlow({ attributes: { name: 'Owned workflow flow' }, relationships: { patient: getRelationship(patient), state: getRelationship(stateTodo), owner: getRelationship(teamCoordinator) } });
    const loading = createResponseGate(responses);

    cy
      .routesForPatientWorkflow()
      .routesForDefault()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .intercept('GET', '/api/patients/*/flows*', req => loading.reply(req, { data: [flow] }))
      .visitOnClock(`/patient/${ patient.id }/workflow`, { now: '2026-10-08T12:00:00Z' });

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        expect(loading.started).to.equal(true);
        expect(stub).to.have.been.called;
        const subscription = stub.lastCall.args[0];
        expect(subscription.name).to.equal('Subscribe');
        expect(subscription.data.resources).to.deep.equal([{ type: 'patients', id: patient.id }]);
        expect(subscription.data.filters).to.equal(undefined);
      });

    cy.then(() => loading.release());

    cy
      .contains('.flow-card', 'Owned workflow flow')
      .should('be.visible');

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        expect(stub.lastCall.args[0].data.resources).to.deep.include({ type: 'flows', id: flow.id });
      })
      .invoke('resetHistory');

    cy
      .get('.app-nav')
      .contains('Owned By')
      .click();

    cy
      .location('pathname')
      .should('equal', '/one/worklist/owned-by');

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        expect(some(stub.getCalls(), call => {
          const subscription = call.args[0];
          return subscription.name === 'Subscribe' && !subscription.data.resources.length && !subscription.data.filters;
        })).to.equal(true);
      });

    cy
      .get('.worklist-list__list[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        const subscription = stub.lastCall.args[0];
        expect(subscription.name).to.equal('Subscribe');
        expect(subscription.data.resources).not.to.deep.include({ type: 'patients', id: patient.id });
        expect(subscription.data.resources).not.to.deep.include({ type: 'flows', id: flow.id });
        expect(subscription.data.filters?.actions?.patient).not.to.equal(patient.id);
        expect(subscription.data.filters?.flows?.patient).not.to.equal(patient.id);
      });

    cy
      .go('back');

    cy
      .contains('.flow-card', 'Owned workflow flow')
      .should('be.visible');

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('@wsHandleMessage')
      .should(stub => {
        const subscription = stub.lastCall.args[0];
        expect(subscription.name).to.equal('Subscribe');
        expect(subscription.data.resources).to.deep.equal([{ type: 'patients', id: patient.id }]);
        expect(subscription.data.filters).to.equal(undefined);
      });
  });

  specify('renders appointment statuses, cancellation reasons, and valid durations', function() {
    const patient = getPatient();
    const durations = [20, '15', 20, 0, null, '0', -1, '20', undefined, '', ' ', 'invalid', '-1'];
    const durationLabels = ['20 min', '15 min', '20 min', '0 min', '', '0 min', '', '20 min', '', '', '', '', ''];
    const appointments = map(['scheduled', 'completed', 'scheduled', 'scheduled', 'scheduled', 'checked_in', 'rescheduled', 'unknown', 'cancelled', 'scheduled', 'scheduled', 'scheduled', 'scheduled'], (status, index) => {
      const timestamp = index === 4 ? '2026-10-06T16:40:00Z' : '2026-10-08T19:00:00Z';
      const interaction = getInteraction({
        attributes: {
          channel: 'appointment',
          metadata: {
            status,
            appointment_type: `Clinic - Initial Visit (${ index })`,
            duration_minutes: durations[index],
            provider: 'UHP-Bundu',
            department: 'UHP_MD-HDG',
            timezone: 'America/Chicago',
            ...([2, 4].includes(index) && {
              cancel_reason: 'Patient request',
            }),
          },
          cancelled_at: [2, 4].includes(index) ? '2026-10-06T15:00:00Z' : null,
          occurred_at: status === 'completed' ? timestamp : null,
          expected_at: status === 'completed' ? null : timestamp,
        },
      });

      return interaction;
    });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;

        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = appointments;
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-10-06T12:00:00Z' });

    cy
      .contains('.patient-interactions__item', 'Clinic - Initial Visit (0)')
      .find('.patient-interactions__marker use')
      .should('have.attr', 'href', '#far-fa-calendar-day');

    const labels = ['scheduled', 'completed', 'cancelled', 'scheduled', 'cancelled', 'checked in', '', '', '', 'scheduled', 'scheduled', 'scheduled', 'scheduled'];
    for (const [index, label] of labels.entries()) {
      cy
        .contains('.patient-interactions__item', `Clinic - Initial Visit (${ index })`)
        .within(() => {
          cy
            .get('.patient-interactions__activity-description')
            .should('contain', 'Appointment')
            .and('contain', index === 4 ? '11:40 AM' : '2:00 PM')
            .and($description => {
              if (label) expect($description).to.contain(`Appointment ${ label }`);
              else expect($description.text()).not.to.match(/scheduled|completed|cancelled|checked in/);
            });

          cy
            .get('.patient-interactions__activity-description strong')
            .should('have.text', 'Appointment');

          cy
            .get('.patient-interactions__card')
            .should('contain', index === 4 ? 'Oct 6 at 11:40 AM' : 'Oct 8 at 2:00 PM')
            .and('contain', 'With UHP-Bundu at UHP_MD-HDG');

          cy
            .get('.patient-interactions__card')
            .should(durationLabels[index] ? 'contain' : 'not.contain', durationLabels[index] || ' min');

          cy
            .get('.patient-interactions__item-heading')
            .should('contain', `Clinic - Initial Visit (${ index })`)
            .and($heading => {
              expect($heading.text()).not.to.match(/scheduled|completed|cancelled|checked in/);
            });
          if (label === 'cancelled') {
            cy
              .get('.patient-interactions__cancellation')
              .should('contain', 'Cancelled: Patient request');
          }
          cy
            .get('.patient-interactions__action')
            .should('not.exist');
        });
    }
  });

  specify('checks both history boundaries for a short linked feed', function() {
    const patient = getPatient();
    const interaction = getInteraction({ attributes: { metadata: { message: 'Only recorded interaction' } } });

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [interaction];
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (query.has('page[after]')) req.alias = 'shortFeedNewerBoundary';
        if (query.has('page[before]')) req.alias = 'shortFeedOlderBoundary';
      })
      .visit(`/patient/${ patient.id }/interactions/${ interaction.id }`);

    cy
      .wait('@shortFeedNewerBoundary')
      .then(({ request, response }) => {
        expect(new URL(request.url).searchParams.get('page[after]')).to.equal(interaction.id);
        expect(response.body.data).to.deep.equal([]);
      });

    cy
      .wait('@shortFeedOlderBoundary')
      .then(({ request, response }) => {
        expect(new URL(request.url).searchParams.get('page[before]')).to.equal(interaction.id);
        expect(response.body.data).to.deep.equal([]);
      });

    cy
      .get('.patient-interactions[aria-busy="false"] .patient-interactions__item')
      .should('have.length', 1)
      .and('contain', 'Only recorded interaction')
      .and('be.visible')
      .and('have.class', 'is-selected');
  });

  specify('navigates linked interactions, grouped paging, and date destinations', function() {
    const patient = getPatient();
    const flow = getFlow({
      attributes: { name: 'Team Referral Flow' },
      relationships: { patient: getRelationship(patient) },
    });
    const action = getAction({
      attributes: { name: 'SMS Outreach' },
      relationships: { patient: getRelationship(patient), flow: getRelationship(flow) },
    });
    const dischargeFlow = getFlow({
      attributes: { name: 'TCM - ER Discharge' },
      relationships: { patient: getRelationship(patient) },
    });
    const actionInteraction = getInteraction({
      attributes: {
        metadata: {
          message: 'Please call us to schedule your follow-up.',
          note: 'Outbound message fallback',
          clinician_name: 'Alex Morgan',
        },
        occurred_at: '2026-09-24T11:00:00Z',
      },
      relationships: {
        action: getRelationship(action),
      },
    });

    const flowInteraction = getInteraction({
      attributes: {
        channel: 'visit',
        metadata: {
          visit_event: 'discharge',
          patient_class: 'E',
          source: 'Collective',
          facility: 'Example Medical Center',
          admitted_at: '2026-09-23T10:00:00+00:00',
          discharged_at: '2026-09-24T10:00:00+00:00',
          admit_reason: 'Shortness of breath',
          discharge_disposition: 'Discharged to home',
          discharge_location: 'Home',
        },
      },
      relationships: {
        flow: getRelationship(dischargeFlow),
      },
    });

    const dischargeVisits = map([
      { manual: true, source: 'Call Prep', discharged_at: '2026-09-24', discharge_disposition: 'Home' },
      { manual: false, source: 'Collective', discharged_at: '2026-09-24' },
      { discharged_at: new Date(2026, 8, 24).toISOString() },
      { manual: true, discharged_at: formatDate(new Date(2026, 8, 24, 16, 30), 'YYYY-MM-DDTHH:mm:ssZ') },
    ], (metadata, index) => getInteraction({
      attributes: {
        channel: 'visit',
        occurred_at: metadata.discharged_at.includes('T') ? metadata.discharged_at : '2026-09-24T00:00:00-05:00',
        metadata: { ...metadata, facility: `Discharge facility ${ index }` },
      },
    }));

    const emptyMessage = getInteraction({
      attributes: { channel: 'message', occurred_at: '2026-09-24T10:59:00Z', metadata: { note: null } },
      relationships: { action: getRelationship(action) },
    });
    const emptyVisit = getInteraction({
      attributes: { channel: 'visit', occurred_at: '2026-09-24T10:01:00Z', metadata: null },
      relationships: { flow: getRelationship(dischargeFlow) },
    });

    cy
      .routesForPatientAction()
      .routePatient(fx => {
        fx.data = patient;

        return fx;
      })
      .routeAction(fx => {
        fx.data = action;
        fx.included.push(flow);

        return fx;
      })
      .routeFlow(fx => {
        fx.data = flow;

        return fx;
      })
      .routeFlowActions(fx => {
        fx.data = [action];

        return fx;
      })
      .routeFlowActivity()
      .routePatientInteractions(fx => {
        fx.data = [actionInteraction, flowInteraction, emptyMessage, emptyVisit, ...dischargeVisits];
        fx.included = [action, flow, dischargeFlow];
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: '2026-10-06T12:00:00Z', functionNames: ['Date'] });

    cy
      .contains('.patient-interactions__item', 'Example Medical Center')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('contain', 'Visit added')
          .and('not.contain', 'manually');

        cy
          .contains('Discharged')
          .should('be.visible');

        cy
          .contains('Emergency')
          .should('be.visible');

        cy
          .contains('via Collective');

        cy
          .get('.patient-interactions__marker use')
          .should('have.attr', 'href', '#far-fa-hospital');

        cy
          .contains('Example Medical Center')
          .should('be.visible');

        cy
          .contains('Shortness of breath')
          .should('be.visible');

        cy
          .contains('Discharged to home')
          .should('be.visible');

        for (const [label, timestamp] of [['Admitted', flowInteraction.attributes.metadata.admitted_at], ['Discharged', flowInteraction.attributes.metadata.discharged_at]]) {
          cy
            .contains('.patient-interactions__detail', label)
            .should('contain', `${ label } ${ formatDate(timestamp, 'DATE') } at ${ formatDate(timestamp, 'TIME') }`);
        }
      });

    cy
      .contains('.patient-interactions__item', 'Discharge facility 0')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('contain', 'Visit added manually')
          .and('not.contain', 'via');

        cy
          .get('.patient-interactions__activity-description time')
          .should('not.exist');

        cy
          .get('.patient-interactions__detail')
          .should('have.text', 'Discharged Sep 24 • Home');
      });

    cy
      .contains('.patient-interactions__item', 'Discharge facility 1')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('contain', 'Visit added')
          .and('not.contain', 'manually')
          .and('contain', 'via Collective');

        cy
          .get('.patient-interactions__activity-description time')
          .should('not.exist');

        cy
          .get('.patient-interactions__detail')
          .should('have.text', 'Discharged Sep 24');
      });

    cy
      .contains('.patient-interactions__item', 'Discharge facility 2')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('contain', 'Visit added')
          .and('not.contain', 'manually')
          .and('not.contain', 'via');

        cy
          .get('.patient-interactions__activity-description time')
          .should('have.text', '12:00 AM');

        cy
          .get('.patient-interactions__detail')
          .should('have.text', 'Discharged Sep 24 at 12:00 AM');
      });

    cy
      .contains('.patient-interactions__item', 'Discharge facility 3')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('contain', 'Visit added manually')
          .and('not.contain', 'via');

        cy
          .get('.patient-interactions__activity-description time')
          .should('have.text', '4:30 PM');

        cy
          .get('.patient-interactions__detail')
          .should('have.text', 'Discharged Sep 24 at 4:30 PM');
      });

    cy
      .contains('.patient-interactions__item', 'Please call us to schedule your follow-up.')
      .should('contain', 'Alex Morgan')
      .and('not.contain', 'Outbound message fallback')
      .find('.patient-interactions__marker use')
      .should('have.attr', 'href', '#far-fa-paper-plane-top');

    cy
      .contains('.patient-interactions__activity-description', 'Cypress Clinic')
      .scrollIntoView()
      .should('be.visible')
      .closest('.patient-interactions__item')
      .within(() => {
        cy
          .contains('.js-action', 'Team Referral Flow: SMS Outreach')
          .should('be.visible');

        cy
          .get('.patient-interactions__card')
          .should('not.exist');
      });

    cy
      .get('.patient-interactions__item--visit time[datetime="2026-09-24T10:01:00Z"]')
      .closest('.patient-interactions__item')
      .scrollIntoView()
      .within(() => {
        cy
          .get('.patient-interactions__activity-description')
          .should('be.visible')
          .and('contain', 'Visit added')
          .and('not.contain', 'manually')
          .and('not.contain', 'via')
          .and('not.contain', 'Invalid Date');

        cy
          .contains('.js-action', 'TCM - ER Discharge')
          .should('be.visible');

        cy
          .get('.patient-interactions__card')
          .should('not.exist');
      });

    cy
      .get('.patient-interactions__action')
      .contains('Team Referral Flow: SMS Outreach')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/flow/${ flow.id }/action/${ action.id }`);

    cy
      .get('.patient-action__header')
      .should('contain', 'SMS Outreach');

    cy
      .routeFlow(fx => {
        fx.data = dischargeFlow;

        return fx;
      })
      .routeFlowActions(fx => {
        fx.data = [];

        return fx;
      })
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .get('.patient-interactions__action')
      .contains('TCM - ER Discharge')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/flow/${ dischargeFlow.id }`);

    cy
      .get('.patient-flow__header-container')
      .should('contain', 'TCM - ER Discharge');

    const otherAction = getAction({ attributes: { name: 'SMS Outreach' }, relationships: { patient: getRelationship(patient), flow: getRelationship(flow) } });
    const groupedActions = { 6: action, 7: otherAction, 8: otherAction };
    const grouped = map(['message', 'message', 'voice', 'message', 'message', 'message', 'message', 'message', 'message', 'message', 'message'], (channel, index) => {
      const interaction = getInteraction({
        attributes: {
          channel,
          direction: index === 1 ? 'inbound' : 'outbound',
          metadata: {
            clinician_name: 'Alex Morgan',
            [index === 1 ? 'body' : channel === 'voice' ? 'note' : 'message']: `Grouped message ${ index }`,
          },
          occurred_at: new Date(Date.UTC(2026, 8, index >= 5 ? 25 : 24, 10, index)).toISOString(),
        },
        relationships: {
          action: getRelationship(groupedActions[index]),
          flow: getRelationship(groupedActions[index] || index >= 9 ? undefined : index === 3 ? dischargeFlow : flow),
        },
      });

      return interaction;
    });

    const initial = createResponseGate(responses);

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        const channels = query.get('filter[channel]');
        const body = { data: [...grouped].reverse(), included: [flow, dischargeFlow, action, otherAction] };
        if (!channels && !initial.started) {
          return initial.reply(req, body);
        }
        if (channels) body.data = body.data.filter(item => channels.split(',').includes(item.attributes.channel));
        body.data = getPage(body.data, query, grouped);
        req.reply({ body });
      })
      .as('initialInteractions')
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .get('.patient-interactions-loading[role="status"]')
      .should('be.visible')
      .should(() => {
        expect(initial.started).to.equal(true);
      });

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .should('not.be.visible');

    cy
      .get('.patient-interactions-loading[role="status"]')
      .should('be.visible')
      .and('have.css', 'opacity', '1')
      .and('have.css', 'animation-name', 'none');

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .contains('.patient-interactions__item', 'Grouped message 10')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .should('be.visible')
      .then(() => {
        initial.release();
      });

    cy
      .then(() => Cypress.Promise.all([initial.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .contains('.patient-interactions__item', 'Grouped message 2')
      .should('not.exist');

    cy
      .contains('.patient-interactions__item', 'Grouped message 10')
      .should('be.visible');

    // The sticky filter is already visible; keep its position while clicking.
    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .should('have.attr', 'aria-pressed', 'false')
      .click({ scrollBehavior: false });

    cy
      .contains('.patient-interactions__item', 'Grouped message 2')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Grouped message 10')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Grouped message 0')
      .should('have.class', 'patient-interactions__item--continues');

    cy
      .contains('.patient-interactions__item', /Grouped message 1(?!\d)/)
      .should('have.class', 'patient-interactions__item--continuation')
      .and('contain', 'Inbound Message')
      .find('.patient-interactions__activity-line')
      .scrollIntoView()
      .should('be.visible')
      .find('.js-action')
      .should('not.be.visible');

    cy
      .get('.patient-interactions__item--continuation')
      .should('have.length', 2);

    cy
      .get('.patient-interactions__item--continues')
      .should('have.length', 2);
    for (const index of [6, 7, 9, 10]) {
      cy
        .contains('.patient-interactions__item', new RegExp(`Grouped message ${ index }(?!\\d)`))
        .should('not.have.class', 'patient-interactions__item--continuation');
    }
    for (const index of [0, 1]) {
      cy
        .contains('.patient-interactions__item', new RegExp(`Grouped message ${ index }(?!\\d)`))
        .should('contain', index ? 'Inbound' : 'Alex Morgan')
        .find('time')
        .should('have.attr', 'datetime', grouped[index].attributes.occurred_at);
    }
    cy
      .contains('.patient-interactions__item', 'Grouped message 0')
      .find('.js-action')
      .should('have.length', 1);
    const history = map(range(80), index => {
      const interaction = getInteraction({
        attributes: {
          metadata: {
            message: `Follow-up message ${ index }`,
          },
          occurred_at: new Date(Date.UTC(2026, 4, Math.max(4, 1 + index), 12 + (index < 4 ? index : 0))).toISOString(),
        },
      });
      // The oldest page boundary cuts through a day containing four entries.

      return interaction;
    });
    cy
      .routePatientInteractions(fx => {
        fx.data = history;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[at]') === history[40].id) req.alias = 'historyTargetInteractions';
      })
      .visit(`/patient/${ patient.id }/interactions/${ history[40].id }`);

    cy
      .wait('@historyTargetInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[at]')).to.equal(history[40].id);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 25)
      .first()
      .should('contain', 'Follow-up message 28');

    cy
      .get('.patient-interactions__item')
      .last()
      .should('contain', 'Follow-up message 52');

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Follow-up message 40')
      .and('be.focused');

    let failOlder = true;

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        const before = query.get('page[before]');
        const after = query.get('page[after]');
        if (before) {
          req.alias = 'olderInteractions';
          if (failOlder) {
            failOlder = false;
            req.reply({ statusCode: 422, body: { errors: [{ title: 'Unavailable' }] } });
            return;
          }
          req.reply({ body: { data: getPage(history, query, history) } });
          return;
        }
        if (after) {
          req.alias = 'newerInteractions';
          req.reply({ body: { data: getPage(history, query, history) } });
          return;
        }
        req.alias = 'anchoredInteractions';
        req.reply({ body: { data: getPage(history, query, history) } });
      });

    cy
      .visit(`/patient/${ patient.id }/interactions/${ history[40].id }`);

    cy
      .wait('@anchoredInteractions');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 25);

    cy
      .get('.patient-interactions')
      .scrollTo('top');

    cy
      .wait('@olderInteractions');

    cy
      .contains('More interactions could not be loaded.')
      .should('be.visible');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 25);

    cy
      .contains('.patient-interactions__item', 'Follow-up message 28')
      .then($anchor => {
        const top = $anchor[0].getBoundingClientRect().top;

        cy
          .contains('button', 'Retry')
          .click();

        cy
          .wait('@olderInteractions')
          .its('request.url')
          .then(url => {
            expect(new URL(url).searchParams.get('page[before]')).to.equal(history[28].id);
          });

        cy
          .get('.patient-interactions__item')
          .should('have.length', 50);

        cy
          .contains('.patient-interactions__item', 'Follow-up message 28')
          .then($current => {
            expect(Math.abs($current[0].getBoundingClientRect().top - top)).to.be.lessThan(2);
          });
      });

    cy
      .get('.patient-interactions')
      .scrollTo('bottom');

    cy
      .wait('@newerInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[after]')).to.equal(history[52].id);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 75);

    cy
      .get('.patient-interactions')
      .scrollTo('bottom');

    cy
      .wait('@newerInteractions');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 77);

    cy
      .get('.patient-interactions')
      .scrollTo('top');

    cy
      .wait('@olderInteractions');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 80);

    cy
      .contains('Follow-up message 0')
      .should('exist');

    cy
      .contains('Follow-up message 79')
      .should('exist');

    cy
      .visit(`/patient/${ patient.id }/interactions/${ history[40].id }`);

    cy
      .wait('@anchoredInteractions');

    cy
      .get('.patient-interactions')
      .scrollTo('top');

    cy
      .wait('@olderInteractions');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 50);

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^4$/)
      .click();

    cy
      .wait('@olderInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[before]')).to.equal(history[3].id);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 53);

    cy
      .contains('.patient-interactions__date-divider .patient-interactions__date-button', 'May 4')
      .should('be.visible')
      .then($date => {
        cy
          .get('.patient-pages-controls')
          .then($controls => {
            expect($date[0].getBoundingClientRect().top).to.be.at.least($controls[0].getBoundingClientRect().bottom);
          });
      });

    cy
      .contains('.patient-interactions__item', 'Follow-up message 0')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date')
      .should('contain', 'May 4');

    cy
      .get('.patient-interactions .js-today')
      .should('be.visible')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 80);

    cy
      .contains('.patient-interactions__item', 'Follow-up message 79')
      .should('be.visible')
      .should(assertFeedEnd);

    cy
      .focused()
      .should('have.class', 'patient-interactions__date-button')
      .and('contain', 'Jul 19');

    cy
      .get('.patient-interactions__toolbar-date')
      .should('be.visible');

    cy
      .get('.patient-pages-controls')
      .should('be.visible');

    cy
      .get('.js-filter')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'The very beginning')
      .click();

    cy
      .contains('.patient-interactions__item', 'Follow-up message 0')
      .should('be.visible');

    const expectedBoundary = history[22];
    expectedBoundary.attributes.expected_at = expectedBoundary.attributes.occurred_at;
    expectedBoundary.attributes.occurred_at = null;

    cy
      .routePatientInteractions(fx => {
        fx.data = history;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.has('page[after]')) req.alias = 'forwardDatePage';
      })
      .visit(`/patient/${ patient.id }/interactions/${ history[10].id }`);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Follow-up message 10')
      .and('be.focused');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^30$/)
      .click();

    cy
      .wait('@forwardDatePage')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[after]')).to.equal(history[22].id);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 48);

    cy
      .contains('.patient-interactions__date-divider .patient-interactions__date-button', 'May 30')
      .should('be.visible');

    const clinicianCall = getInteraction({
      attributes: { channel: 'voice', direction: 'outbound', metadata: { clinician_name: 'Mark Ott', note: 'Call completed by clinician.' } },
    });
    const organizationCall = getInteraction({
      attributes: { channel: 'voice', direction: 'outbound', metadata: { note: 'Call completed by organization.' } },
    });
    const organizationVoicemail = getInteraction({
      attributes: { channel: 'voicemail', direction: 'outbound', metadata: { clinician_name: null, note: 'Voicemail left by organization.' } },
    });
    const inboundMessage = getInteraction({
      attributes: { channel: 'message', direction: 'inbound', metadata: { from: '+16155550101', clinician_name: 'Ignored Clinician', note: 'Inbound message with sender.' } },
    });
    const clinicianInboundVoicemail = getInteraction({
      attributes: { channel: 'voicemail', direction: 'inbound', metadata: { clinician_name: 'Mark Ott', note: 'Inbound voicemail with clinician.' } },
    });
    const unnamedInboundVoicemail = getInteraction({
      attributes: { channel: 'voicemail', direction: 'inbound', metadata: { note: 'Inbound voicemail without clinician.' } },
    });

    cy
      .routePatientInteractions(fx => {
        fx.data = [clinicianCall, organizationCall, organizationVoicemail, inboundMessage, clinicianInboundVoicemail, unnamedInboundVoicemail];
        return fx;
      })
      .visit(`/patient/${ patient.id }/interactions`);

    for (const [interaction, name, text] of [
      [clinicianCall, 'Mark Ott', 'logged a call.'],
      [organizationCall, 'Cypress Clinic', 'logged a call.'],
      [organizationVoicemail, 'Cypress Clinic', 'left a voicemail.'],
      [inboundMessage, '+16155550101', 'via SMS'],
      [clinicianInboundVoicemail, 'Mark Ott', 'logged a call.'],
      [unnamedInboundVoicemail, null, 'logged a call.'],
    ]) {
      cy
        .contains('.patient-interactions__item', interaction.attributes.metadata.note)
        .scrollIntoView()
        .find('.patient-interactions__activity-description')
        .should('contain', text)
        .within(() => {
          if (name) {
            cy
              .get('strong')
              .should('have.text', name);
          } else {
            cy
              .get('strong')
              .should('not.exist');
          }
        });
    }
  });

  specify('starts at Today, labels year boundaries, and preserves the viewed range through filtering and empty results', function() {
    const patient = getPatient();
    const history = map(range(25), index => getInteraction({
      attributes: index < 11 ?
        {
          metadata: { message: `${ index < 10 ? 'Before today' : 'Today' } message ${ index }` },
          occurred_at: (index < 10 ? new Date(2025, 11, 31, 10, index) : new Date(2026, 0, 1, 10, index)).toISOString(),
        } :
        {
          channel: 'appointment',
          metadata: { status: 'scheduled' },
          occurred_at: null,
          expected_at: new Date(2027, 0, 1, 10, index).toISOString(),
        },
    }));

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = history;
        return fx;
      })
      .visitOnClock(`/patient/${ patient.id }/interactions`, { now: new Date(2026, 0, 1, 12).toISOString(), functionNames: ['Date'] });

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date')
      .should('contain', 'Today')
      .and('contain', 'Jan 1');

    cy
      .contains('.patient-interactions__item', 'Today message 10')
      .should('be.visible');

    let dateButton;

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .then($button => {
        dateButton = $button[0];
      });

    for (const label of ['Wednesday, Dec 31, 2025', 'Today, Jan 1']) {
      cy
        .contains('.patient-interactions__date-divider .js-date-button', label)
        .scrollIntoView()
        .should('have.attr', 'aria-label', `Jump to date ${ label }`)
        .find('.js-date-label')
        .should('have.text', label);

      cy
        .get('.patient-interactions__toolbar-date .js-date-button')
        .should('have.attr', 'aria-label', `Jump to date ${ label }`)
        .and($button => {
          expect($button[0], 'date control retained through updates').to.equal(dateButton);
        })
        .find('.js-date-label')
        .should('have.text', label);
    }

    const refresh = createResponseGate(responses);
    let position;

    cy
      .get('.patient-interactions')
      .then($feed => {
        position = { top: $feed[0].scrollTop, height: $feed[0].scrollHeight };
      });

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (refresh.started || query.get('page[limit]') !== '25' || !query.has('filter[channel]') || query.has('page[before]') || query.has('page[after]')) return;
        req.alias = 'heldFeedRefresh';
        const channels = query.get('filter[channel]').split(',');
        const data = filter(history, item => contains(channels, item.attributes.channel));
        return refresh.reply(req, { data: getPage(data, query, history) });
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions')
      .should('have.attr', 'aria-busy', 'true')
      .and($feed => {
        expect(refresh.started).to.equal(true);
        expect($feed[0].scrollTop, 'position retained during refresh').to.equal(position.top);
        expect($feed[0].scrollHeight, 'height retained during refresh').to.equal(position.height);
      })
      .scrollTo('top');

    cy
      .get('.patient-interactions .js-today')
      .should('have.attr', 'hidden')
      .then(() => {
        refresh.release();
      });

    cy
      .wait('@heldFeedRefresh');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date')
      .should('contain', 'Today')
      .and('contain', 'Jan 1');

    cy
      .contains('.patient-interactions__item', 'Today message 10')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false });

    for (const selector of ['.patient-interactions__toolbar-date', '.patient-interactions__date-divider']) {
      cy
        .contains(`${ selector } .js-date-button`, 'Friday, Jan 1, 2027')
        .should('have.attr', 'aria-label', 'Jump to date Friday, Jan 1, 2027')
        .find('.js-date-label')
        .should('have.text', 'Friday, Jan 1, 2027');
    }

    cy
      .get('.patient-interactions__filters [data-filter="visits"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions__filters [data-filter="appointments"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false });

    cy
      .contains('.patient-interactions__item', 'Today message 10')
      .should('be.visible');
  });

  specify('keeps a loaded sidebar target focused when it supersedes a date request', function() {
    const patient = getPatient();
    const history = map(range(80), index => {
      const interaction = getInteraction({
        attributes: {
          metadata: {
            message: `Navigation message ${ index }`,
          },
          occurred_at: new Date(Date.UTC(2026, 4, index + 1)).toISOString(),
        },
      });

      return interaction;
    });
    const older = createResponseGate(responses);

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;

        return fx;
      })
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{ id: 'interactions', type: 'panels', attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] } }];

        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{ id: 'interactions', type: 'widgets', attributes: { category: 'interactions', slug: 'interactions', definition: {} } }];

        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = history;
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (!new URL(req.url).searchParams.has('page[before]')) return;
        return older.reply(req, { data: getPage(history, new URL(req.url).searchParams, history) });
      })
      .visit(`/patient/${ patient.id }/interactions/${ history[67].id }`);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Navigation message 67')
      .and('be.focused');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'The very beginning')
      .click();

    cy
      .get('.patient-interactions .js-paging-loading')
      .should('not.have.attr', 'hidden')
      .should(() => {
        expect(older.started).to.equal(true);
      });

    cy
      .get('.patient-interactions-preview__link')
      .last()
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Navigation message 79')
      .and('be.focused')
      .then(() => {
        older.release();
      });

    cy
      .then(() => Cypress.Promise.all([older.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions .js-paging-loading')
      .should('have.attr', 'hidden');

    cy
      .get('.patient-interactions__item')
      .should('have.length', 25);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Navigation message 79')
      .and('be.focused')
      .and('be.visible');
  });

  specify('opens from workflow and a configured sidebar, links through an action, and expands call notes', function() {
    const patient = getPatient();
    const action = getAction({
      attributes: { name: 'Call patient' },
      relationships: { patient: getRelationship(patient) },
    });
    const interaction = getInteraction({
      attributes: {
        channel: 'voice',
        metadata: {
          clinician_name: 'Alex Morgan',
          disposition: 'Left Voicemail',
          made_contact: false,
          note: 'Left a message asking the patient to call back.',
        },
      },
      relationships: {
        action: getRelationship(action),
      },
    });
    const sameDay = getInteraction({
      attributes: {
        channel: 'message',
        direction: 'inbound',
        metadata: {
          body: 'I can come in tomorrow morning.',
          message: 'Outgoing message must not replace a patient reply.',
          note: 'Incoming message fallback',
          from: '+16155550101',
        },
        occurred_at: '2026-09-24T09:59:00Z',
      },
    });

    const previousDay = getInteraction({
      attributes: {
        channel: 'appointment',
        metadata: {
          status: 'scheduled',
          appointment_type: 'Follow-up appointment.',
          provider: 'Taylor Lee',
        },
        occurred_at: '2026-09-23T10:00:00+00:00',
      },
    });

    const olderPreview = getInteraction({
      attributes: {
        metadata: { note: 'Older fourth interaction' },
        occurred_at: '2026-09-22T10:00:00Z',
      },
    });

    cy
      .routesForPatientAction()
      .routePatient(fx => {
        fx.data = patient;

        return fx;
      })
      .routePatientByAction(fx => {
        fx.data = patient;

        return fx;
      })
      .routePatientActions(fx => {
        fx.data = [action];

        return fx;
      })
      .routeAction(fx => {
        fx.data = action;

        return fx;
      })
      .routeActionActivity(fx => {
        fx.data = [getActivity({ date: '2026-09-24T10:01:00Z', event_type: 'ActionDetailsUpdated', source: 'system' })];

        return fx;
      })
      .routeActionComments(fx => {
        fx.data = [getComment({
          attributes: { created_at: '2026-09-24T10:00:30Z', message: 'Patient follow-up comment', edited_at: null },
          relationships: { clinician: getRelationship(getCurrentClinician()) },
        })];

        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [olderPreview, interaction, sameDay, previousDay];
        fx.included = [action];
        return fx;
      })
      .routeSettings('sidebar', ['interactions'])
      .routePanels(fx => {
        fx.data = [{
          id: 'interactions',
          type: 'panels',
          attributes: { slug: 'interactions', name: 'Interactions', widgets: ['interactions'] },
        }];

        return fx;
      })
      .routeWidgets(fx => {
        fx.data = [{
          id: 'interactions',
          type: 'widgets',
          attributes: { category: 'interactions', slug: 'interactions', definition: {} },
        }];

        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', {
        statusCode: 422,
        body: { errors: [{ title: 'Unavailable' }] },
      })
      .as('failedPreview')
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .wait('@failedPreview');

    cy
      .get('.patient-interactions-preview [role="alert"]')
      .should('contain', 'Interactions could not be loaded.');

    cy
      .routePatientInteractions(fx => {
        fx.data = [];
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview')
      .should('contain', 'No interactions yet.');

    const visits = map([
      { admitted_at: '2026-09-24T08:00:00Z', facility: 'Clinic <b>East</b> & West' },
      { discharged_at: '2026-09-24T09:00:00Z', facility: 'Example Medical Center' },
      { admitted_at: '2026-09-24T10:00:00Z' },
    ], metadata => getInteraction({ attributes: { channel: 'visit', metadata } }));

    cy
      .routePatientInteractions(fx => {
        fx.data = visits;
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview')
      .should('contain', 'Admitted • Clinic <b>East</b> & West')
      .and('contain', 'Discharged • Example Medical Center')
      .find('.patient-interactions-preview__title')
      .should('have.length', 3)
      .and($titles => {
        expect($titles.toArray().map(title => title.textContent)).to.include('Admitted');
      });

    cy
      .get('.patient-interactions-preview__title b')
      .should('not.exist');

    const sparsePreview = [
      getInteraction({ attributes: { channel: 'voice', direction: 'inbound', metadata: { from: '+16155550101', clinician_name: 'Ignored Clinician', note: 'Inbound callback' } } }),
      getInteraction({ attributes: { metadata: null } }),
      getInteraction({ attributes: { channel: 'appointment', occurred_at: null, metadata: { appointment_type: 'Consultation' } } }),
    ];

    cy
      .routePatientInteractions(fx => {
        fx.data = sparsePreview;
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview')
      .should('contain', 'Inbound Call')
      .and('contain', 'Outbound Message')
      .find('.patient-interactions-preview__title')
      .should('have.length', 3)
      .and($titles => {
        expect($titles.toArray().map(title => title.textContent)).to.include('Appointment');
      });

    cy
      .get('.patient-interactions-preview__item--message .patient-interactions-preview__sender')
      .should('have.text', 'Cypress Clinic');

    cy
      .get('.patient-interactions-preview__item--voice .patient-interactions-preview__sender')
      .should('have.text', '+16155550101');

    cy
      .get('.patient-interactions-preview__item--appointment')
      .find('time')
      .should('not.exist');

    const inheritedStatuses = map(['toString', 'constructor'], status => getInteraction({
      attributes: { channel: 'appointment', metadata: { status } },
    }));

    cy
      .routePatientInteractions(fx => {
        fx.data = inheritedStatuses;
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview__title')
      .should('have.length', 2)
      .each($title => {
        expect($title.text()).to.equal('Appointment');
      });

    cy
      .routePatientInteractions(fx => {
        fx.data = [olderPreview, interaction, sameDay, previousDay];
        fx.included = [action];
        return fx;
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .wait('@previewInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[limit]')).to.equal('3');
      });

    cy
      .get('.patient-interactions-preview__time')
      .should('have.length', 3)
      .and($times => {
        const timestamps = $times.toArray().map(time => time.getAttribute('datetime'));
        expect(timestamps).to.deep.equal([previousDay.attributes.occurred_at, sameDay.attributes.occurred_at, interaction.attributes.occurred_at]);
        expect(timestamps).not.to.include(olderPreview.attributes.occurred_at);
      });

    cy
      .get('.patient-interactions-preview__link')
      .last()
      .should('contain', 'Outbound Call')
      .and('contain', 'Left Voicemail')
      .and('contain', 'Alex Morgan')
      .click();

    cy
      .wait('@anchoredPatientInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('page[at]')).to.equal(interaction.id);
      });

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/interactions/${ interaction.id }`);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Outbound Call')
      .and('contain', 'Left Voicemail')
      .and('contain', 'Left a message asking the patient to call back.')
      .and('contain', 'Alex Morgan')
      .find('.patient-interactions__marker use')
      .should('have.attr', 'href', '#far-fa-phone-arrow-up-right');
    let timelineElement;
    let navigationRequests = 0;

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.has('page[at]')) navigationRequests += 1;
      });

    cy
      .get('.patient-interactions')
      .then($el => {
        timelineElement = $el[0];
      });

    cy
      .get('.patient-interactions-preview__link')
      .eq(1)
      .click();

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'I can come in tomorrow morning.')
      .and('be.focused');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should($el => {
        expect($el[0]).to.equal(timelineElement);
        expect(navigationRequests).to.equal(0);
      });

    cy
      .get('.patient-interactions-preview__link')
      .last()
      .click();

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Left a message asking the patient to call back.');

    cy
      .get('.patient-interactions-preview .js-all')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/interactions`);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('not.exist');

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .get('.patient-interactions__item--voice')
      .should('not.exist');

    cy
      .get('.patient-interactions-preview__link')
      .last()
      .click();

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .should('have.attr', 'aria-pressed', 'true');

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Left a message asking the patient to call back.')
      .and('be.focused');

    const targetFilter = createResponseGate(responses);

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (!query.has('filter[channel]') || query.get('page[limit]') === '3' || query.has('page[before]') || query.has('page[after]') || targetFilter.started) return;
        return targetFilter.reply(req, { data: [interaction, previousDay], included: [action] });
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click();

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('be.visible')
      .should(() => {
        expect(targetFilter.started).to.equal(true);
      });

    cy
      .get('.patient-interactions-preview__link')
      .last()
      .click();

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Left a message asking the patient to call back.')
      .and('be.focused');

    cy
      .get('.patient-interactions .js-paging-loading')
      .should('have.attr', 'hidden')
      .then(() => {
        targetFilter.release();
      });

    cy
      .then(() => Cypress.Promise.all([targetFilter.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .contains('.patient-interactions__item', 'I can come in tomorrow morning.')
      .should('not.exist');

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Left a message asking the patient to call back.')
      .and('be.focused');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click();

    cy
      .contains('.patient-interactions__item', 'I can come in tomorrow morning.')
      .should('contain', '+16155550101')
      .and('not.contain', 'Outgoing message must not replace a patient reply.')
      .and('not.contain', 'Incoming message fallback');

    cy
      .contains('.patient-interactions__item', 'Follow-up appointment.')
      .should('contain', 'Taylor Lee');

    cy
      .contains('.patient-interactions__item', 'Older fourth interaction')
      .should('exist');

    cy
      .get('.patient-interactions__date-divider')
      .should('have.length', 3);

    cy
      .get('.patient-interactions__controls')
      .should('be.visible');

    cy.viewport(390, 844);

    cy
      .get('.patient-interactions__date-button')
      .first()
      .click();

    cy
      .get('.picklist')
      .should('be.visible')
      .within(() => {
        cy
          .contains('Today')
          .should('be.visible');

        cy
          .contains('Yesterday')
          .should('be.visible');

        cy
          .contains('Last week')
          .should('be.visible');

        cy
          .contains('Last month')
          .should('be.visible');

        cy
          .contains('The very beginning')
          .should('be.visible');

        cy
          .contains('.js-picklist-item', 'Jump to a specific date')
          .click();
      });

    cy
      .get('.patient-interactions__calendar-modal')
      .should('be.visible')
      .should($modal => {
        const bounds = $modal[0].getBoundingClientRect();
        expect(bounds.width).to.be.lessThan(390);
        expect(bounds.height).to.be.lessThan(844);
      })
      .and('be.focused')
      .trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Tab', shiftKey: true });

    cy
      .focused()
      .should('have.class', 'js-next');

    cy
      .press(Cypress.Keyboard.Keys.TAB);

    cy
      .focused()
      .should('have.class', 'patient-interactions__calendar-close')
      .trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Tab', shiftKey: true });

    cy
      .focused()
      .should('have.class', 'js-next');

    cy
      .press(Cypress.Keyboard.Keys.TAB);

    cy
      .press(Cypress.Keyboard.Keys.TAB);

    cy
      .focused()
      .should('have.class', 'js-prev');

    cy
      .press(Cypress.Keyboard.Keys.TAB);

    cy
      .focused()
      .should('have.class', 'js-next');

    cy
      .press(Cypress.Keyboard.Keys.TAB);

    cy
      .focused()
      .should('have.class', 'patient-interactions__calendar-close')
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('not.exist');

    cy
      .focused()
      .should('have.class', 'patient-interactions__date-button')
      .click();

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .press(Cypress.Keyboard.Keys.ESC);

    cy
      .get('.patient-interactions__calendar-modal')
      .should('not.exist');

    cy
      .focused()
      .should('have.class', 'patient-interactions__date-button');

    cy
      .get('.patient-interactions__toolbar-date .patient-interactions__date-button')
      .click();

    cy
      .get('.patient-interactions__toolbar-date .patient-interactions__date-button')
      .should('have.attr', 'aria-expanded', 'true')
      .click();

    cy
      .get('.picklist')
      .should('not.exist');

    cy
      .get('.patient-interactions__toolbar-date .patient-interactions__date-button')
      .should('have.attr', 'aria-expanded', 'false')
      .click();

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^23$/)
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('not.exist');

    cy
      .get('.patient-interactions__date-button')
      .eq(1)
      .click();

    cy
      .get('.picklist')
      .should('be.visible')
      .and('contain', 'The very beginning');

    cy
      .get('.patient-interactions__action')
      .should('contain', 'Call patient')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/action/${ action.id }`);

    cy
      .wait('@activityInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('filter[action]')).to.equal(action.id);
      });

    cy
      .get('.patient-action__activity .patient-interactions__card')
      .should('contain', 'Left a message asking the patient to call back.');

    cy
      .get('.patient-action__activity-items')
      .children()
      .should('have.length', 3)
      .then($items => {
        expect($items.eq(0)).to.contain('Left a message asking the patient to call back.');
        expect($items.eq(1)).to.contain('Patient follow-up comment');
        expect($items.eq(2)).to.have.class('patient-action__activity-item');
      });

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (!new URL(req.url).searchParams.has('filter[action]')) return;
        req.alias = 'failedActionInteractions';
        req.reply({ statusCode: 422, body: { errors: [{ title: 'Unavailable' }] } });
      })
      .visit(`/patient/${ patient.id }/action/${ action.id }`);

    cy
      .wait('@failedActionInteractions');

    cy
      .get('.patient-action__activity-items')
      .should('contain', 'Patient follow-up comment')
      .children()
      .should('have.length', 2);

    cy
      .get('.patient-action__comment-form .js-input')
      .should('be.visible');

    cy
      .get('.alert-box')
      .should('contain', 'Interactions could not be loaded.')
      .find('.js-dismiss')
      .click();

    const undatedAppointment = getInteraction({
      attributes: {
        channel: 'appointment',
        metadata: {
          appointment_type: 'Appointment details pending',
        },
        occurred_at: null,
      },
      relationships: {
        action: getRelationship(action),
      },
    });

    const undatedVisit = getInteraction({
      attributes: { channel: 'visit', occurred_at: null, metadata: { source: 'Visit details pending' } },
      relationships: { action: getRelationship(action) },
    });

    const ongoingAdmission = getInteraction({
      attributes: {
        channel: 'visit',
        occurred_at: '2026-10-04T12:00:00Z',
        metadata: { facility: 'General Hospital', admitted_at: '2026-10-04T12:00:00Z' },
      },
      relationships: { action: getRelationship(action) },
    });

    const inboundCall = getInteraction({
      attributes: {
        channel: 'voicemail',
        direction: 'inbound',
        metadata: {
          note: 'Inbound callback',
        },
      },
      relationships: {
        action: getRelationship(action),
      },
    });
    const missingMetadata = getInteraction({
      attributes: {
        metadata: null,
      },
      relationships: {
        action: getRelationship(action),
      },
    });
    const activityNote = [
      'Video consultation completed.',
      'Reviewed the follow-up plan with the patient and confirmed the date, location, and purpose of the next appointment.',
      'Discussed the written instructions from the care team and answered questions about preparing for the visit.',
      'The patient described the steps already completed and identified the remaining items to discuss with the clinician.',
      'Confirmed that the patient has the clinic contact information and knows how to request help with scheduling.',
      'Reviewed transportation arrangements and discussed contacting the care team if those arrangements change.',
      'The patient repeated the agreed next steps and confirmed that the written summary would be helpful for reference.',
      'Discussed sending a follow-up message with the appointment details and the questions raised during this call.',
      'Confirmed the preferred callback number and a suitable time for the care team to follow up after the appointment.',
      'The patient had no further questions and agreed to contact the clinic if additional support is needed.',
    ].join('\n');
    const videoCall = getInteraction({
      attributes: { channel: 'video', direction: 'outbound', metadata: { note: activityNote } },
      relationships: { action: getRelationship(action) },
    });
    const email = getInteraction({
      attributes: { channel: 'email', direction: 'outbound', metadata: { note: 'Follow-up email instructions.', message: 'SMS-only content' } },
      relationships: { action: getRelationship(action) },
    });

    cy
      .routePatientInteractions(fx => {
        fx.data = [interaction, sameDay, previousDay, undatedAppointment, undatedVisit, ongoingAdmission, inboundCall, missingMetadata, videoCall, email];
        fx.included = [action];
        return fx;
      })
      .visit(`/patient/${ patient.id }/action/${ action.id }`);

    cy
      .get('.patient-action__activity .patient-interactions__card')
      .should('contain', 'Left a message asking the patient to call back.');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Appointment details pending')
      .should('contain', 'Appointment')
      .and('not.contain', 'Invalid Date')
      .find('time')
      .should('not.exist');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Visit details pending')
      .find('time')
      .should('not.exist');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'General Hospital')
      .find('.patient-interactions__card')
      .should('contain', `Admitted ${ formatDate(ongoingAdmission.attributes.metadata.admitted_at, 'SHORT') }`)
      .and('contain', 'No discharge received');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Inbound callback')
      .should('contain', 'Inbound Voicemail')
      .find('.patient-interactions__marker use')
      .should('have.attr', 'href', '#far-fa-phone-arrow-down-left');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Video consultation completed.')
      .should('contain', 'Outbound Video call')
      .find('.patient-interactions__summary')
      .should($summary => {
        expect(activityNote.length).to.be.greaterThan(900);
        expect($summary).to.have.text(activityNote);
        expect($summary[0].scrollHeight).to.be.at.most($summary[0].clientHeight + 1);
      });

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Video consultation completed.')
      .find('.js-show-more')
      .should('not.exist');

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Follow-up email instructions.')
      .should('contain', 'via email')
      .and('not.contain', 'SMS-only content');

    cy
      .get('.patient-action__activity .patient-interactions__item--message')
      .should('contain', 'Cypress Clinic')
      .find('.patient-interactions__activity-description strong')
      .should('have.text', 'Cypress Clinic');

    cy
      .routePatientInteractions(fx => {
        fx.data = [interaction, sameDay, previousDay];
        fx.included = [action];
        return fx;
      });

    cy
      .contains('.patient-action__activity .patient-interactions__item', 'Left a message asking the patient to call back.')
      .contains('.js-interaction', 'View on Interactions')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/interactions/${ interaction.id }`);

    cy
      .get('.patient-interactions__item.is-selected')
      .should('contain', 'Left a message asking the patient to call back.')
      .and('be.focused');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/interactions`);

    cy
      .get('.patient-interactions__item')
      .should('exist');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const channels = new URL(req.url).searchParams.get('filter[channel]');
        if (!channels) {
          req.reply({ body: { data: [interaction, sameDay, previousDay], included: [action] } });
          return;
        }
        req.alias = channels.includes('voice') ? 'callInteractions' : 'filteredInteractions';
        req.reply({ body: { data: channels.includes('voice') ? [interaction] : [], included: [action] } });
      });

    cy
      .viewport(700, 900);

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click();

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('be.visible')
      .find('.js-close')
      .click();

    cy
      .focused()
      .should('have.class', 'patient-interactions__date-button');

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .should('be.visible')
      .and('have.attr', 'aria-pressed', 'true')

      .focus();

    cy
      .press(Cypress.Keyboard.Keys.SPACE);

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .should('have.attr', 'aria-pressed', 'false');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .should('have.attr', 'aria-pressed', 'true');

    cy
      .wait('@filteredInteractions')
      .its('request.url')
      .then(url => {
        const query = new URL(url).searchParams;
        expect(query.get('filter[channel]')).not.to.include('voice');
        expect([interaction.id, sameDay.id, previousDay.id]).to.include(query.get('page[at]'));
        expect(query.has('page[before]')).to.equal(false);
        expect(query.has('page[after]')).to.equal(false);
      });

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click();

    cy
      .get('.patient-interactions__filters [data-filter="appointments"]')
      .click();

    cy
      .get('.patient-interactions__filters [data-filter="visits"]')
      .click();

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .wait('@callInteractions')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('filter[channel]').split(',')).to.have.members(['voice', 'voicemail', 'video']);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 1)
      .and('contain', 'Left a message asking the patient to call back.');

    const carePlanMessage = getInteraction({
      attributes: {
        channel: 'message',
        metadata: {
          message: 'Your care plan is available in the patient portal.',
        },
      },
    });

    const filtered = createResponseGate(responses);

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const channels = new URL(req.url).searchParams.get('filter[channel]');
        if (channels?.includes('voice')) {
          return filtered.reply(req, { data: [interaction], included: [action] });
        }
        req.alias = 'carePlanMessages';
        req.reply({ body: { data: [carePlanMessage] } });
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click();

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('be.visible')
      .should(() => {
        expect(filtered.started).to.equal(true);
      });

    cy
      .get('.js-paging-loading')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .wait('@carePlanMessages')
      .its('request.url')
      .then(url => {
        expect(new URL(url).searchParams.get('filter[channel]').split(',')).to.have.members(['message', 'email', 'mail', 'fax', 'portal']);
      });

    cy
      .get('.patient-interactions__item')
      .should('have.length', 1)
      .and('contain', 'Your care plan is available in the patient portal.')
      .then(() => {
        filtered.release();
      });

    cy
      .then(() => Cypress.Promise.all([filtered.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions__item')
      .should('have.length', 1)
      .and('contain', 'Your care plan is available in the patient portal.');

    cy
      .focused()
      .should('have.attr', 'data-filter', 'calls');

    cy
      .get('.patient-interactions [role="alert"]')
      .should('not.be.visible');

    const dateFilter = createResponseGate(responses);

    cy
      .routePatientInteractions(fx => {
        fx.data = [];
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (query.get('page[limit]') === '3' || query.has('page[before]') || query.has('page[after]') || dateFilter.started) return;
        return dateFilter.reply(req, { data: [] });
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('be.visible')
      .should(() => {
        expect(dateFilter.started).to.equal(true);
      });

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click();

    cy
      .get('.picklist')
      .should('be.visible')
      .then(() => {
        dateFilter.release();
      });

    cy
      .then(() => Cypress.Promise.all([dateFilter.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .contains('.js-picklist-item', 'Today')
      .should('be.visible')
      .click();

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    const dateIntent = createResponseGate(responses);

    cy
      .routePatientInteractions(fx => {
        fx.data = [];
        return fx;
      })
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (query.get('page[limit]') === '3' || query.has('page[before]') || query.has('page[after]') || dateIntent.started) return;
        return dateIntent.reply(req, { data: [] });
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('be.visible')
      .should(() => {
        expect(dateIntent.started).to.equal(true);
      });

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click();

    cy
      .contains('.js-picklist-item', 'Yesterday')
      .click();

    cy
      .get('.patient-interactions__empty')
      .should('be.visible')
      .then(() => {
        dateIntent.release();
      });

    cy
      .then(() => Cypress.Promise.all([dateIntent.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions__empty')
      .should('be.visible');

    cy
      .get('.patient-interactions .js-paging-loading')
      .should('have.attr', 'hidden');

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    const leaving = createResponseGate(responses);

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[limit]') === '3') {
          req.reply({ body: { data: [interaction], included: [action] } });
          return;
        }
        return leaving.reply(req, { data: [interaction], included: [action] });
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click();

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('be.visible')
      .should(() => {
        expect(leaving.started).to.equal(true);
      });

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .get('.patient-pages .js-interactions')
      .should('be.visible')
      .then(() => {
        leaving.release();
      });

    cy
      .then(() => Cypress.Promise.all([leaving.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions')
      .should('not.exist');

    cy
      .get('.alert-box')
      .should('not.exist');

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[limit]') === '3') {
          req.reply({ body: { data: [carePlanMessage] } });
          return;
        }
        req.alias = 'failedTimeline';
        req.reply({ statusCode: 422, body: { errors: [{ title: 'Unavailable' }] } });
      })
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .wait('@failedTimeline');

    cy
      .get('.patient-interactions [role="alert"]')
      .should('contain', 'Interactions could not be loaded.');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click();

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .contains('.js-picklist-item', 'Yesterday')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[limit]') !== '25') return;
        req.alias = 'failedRetryTimeline';
        req.reply({ statusCode: 422, body: { errors: [{ title: 'Unavailable' }] } });
      })
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .wait('@failedRetryTimeline');

    cy
      .get('.patient-interactions [role="alert"]')
      .should('contain', 'Interactions could not be loaded.');

    cy
      .get('.patient-interactions .js-paging-loading')
      .should('have.attr', 'hidden');

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .get('.patient-interactions__status .js-retry')
      .should('be.visible')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      });

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    cy
      .viewport(1280, 900);

    const preview = createResponseGate(responses);

    cy
      .routesForDefault()
      .intercept('GET', '/api/patients/*/interactions*', req => {
        return preview.reply(req, { data: [interaction], included: [action] });
      })
      .visit(`/patient/${ patient.id }/workflow`);

    cy
      .get('.patient-interactions-preview [role="status"]')
      .should('be.visible')
      .should(() => {
        expect(preview.started).to.equal(true);
      });

    cy
      .get('.patient-interactions-preview .patient-interactions-loading__card')
      .should('be.visible');

    cy
      .get('.app-nav__content .app-nav__link')
      .first()
      .click();

    cy
      .location('pathname')
      .should('equal', '/one/worklist/owned-by');

    cy
      .get('.patient-interactions-preview')
      .should('not.exist')
      .then(() => {
        preview.release();
      });

    cy
      .then(() => Cypress.Promise.all([preview.drain, drainInteractionRequests(requestCompletions)]));

    cy
      .get('.patient-interactions-preview')
      .should('not.exist');

    cy
      .get('.alert-box')
      .should('not.exist');

    cy
      .routePatientInteractions(fx => {
        fx.data = [carePlanMessage];
        return fx;
      })
      .go('back');

    cy
      .get('.patient-interactions-preview__link')
      .should('contain', 'Outbound Message')
      .click();

    cy
      .contains('.patient-interactions__item', 'Your care plan is available in the patient portal.')
      .should('be.visible');

    cy
      .get('.patient-interactions__toolbar-date .js-date-button')
      .click();

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('be.visible')
      .and('be.focused');

    const teardownFocus = [];
    const onTeardownFocus = event => {
      if (event.target.classList.contains('patient-interactions__date-button')) teardownFocus.push(event.target);
    };

    cy
      .window()
      .then(win => {
        win.document.addEventListener('focusin', onTeardownFocus);
      });

    cy
      .go('back');

    cy
      .get('.patient-pages .js-interactions')
      .should('be.visible');

    cy
      .get('.patient-interactions__calendar-modal')
      .should('not.exist');

    cy
      .window()
      .then(win => {
        win.document.removeEventListener('focusin', onTeardownFocus);
        expect(teardownFocus).to.have.length(0);
      });

    const noteAtLimit = `Full summary <review> & next steps\n${ 'The team reviewed the next steps.\n'.repeat(30) }`.slice(0, 900);
    const longNote = `${ noteAtLimit.replace('Full summary', 'Call summary') }!`;
    const noteHistory = map(range(50), index => getInteraction({
      attributes: {
        channel: 'voice',
        occurred_at: new Date(Date.UTC(2026, 8, index + 1)).toISOString(),
        metadata: { note: `Call record ${ index }` },
      },
    }));
    noteHistory[25].attributes.metadata.note = longNote;
    noteHistory[26].attributes.metadata.note = noteAtLimit;

    cy
      .viewport(1920, 900)
      .routePatientInteractions(fx => {
        fx.data = noteHistory;
        return fx;
      })
      .visit(`/patient/${ patient.id }/interactions/${ noteHistory[25].id }`);

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item')
      .should('have.length', 25);

    cy
      .contains('.patient-interactions__item', 'Call record 24')
      .find('.js-show-more')
      .should('not.exist');

    cy
      .contains('.patient-interactions__item', 'Full summary <review> & next steps')
      .as('noteAtLimit')
      .find('.patient-interactions__summary')
      .should('have.text', noteAtLimit)
      .and($text => {
        expect($text[0].scrollHeight).to.be.at.most($text[0].clientHeight + 1);
      });

    cy
      .get('@noteAtLimit')
      .find('.js-show-more')
      .should('not.exist');

    cy
      .viewport(700, 900);

    cy
      .get('@noteAtLimit')
      .find('.patient-interactions__summary')
      .should($text => {
        expect($text[0].scrollHeight).to.be.at.most($text[0].clientHeight + 1);
      });

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-note-text')
      .should('have.text', longNote)
      .and($text => {
        expect($text[0].scrollHeight).to.be.greaterThan($text[0].clientHeight);
      });

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-show-more')
      .should('be.visible')
      .and('have.attr', 'aria-expanded', 'false')
      .focus()
      .should('be.focused');

    cy
      .press(Cypress.Keyboard.Keys.SPACE);

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-note-text')
      .should('be.focused')
      .and('have.text', longNote)
      .and($text => {
        expect($text[0].scrollHeight).to.be.at.most($text[0].clientHeight + 1);
      });

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-show-more')
      .should('not.exist');

    // A paging response can refresh an already loaded resource as well as add rows.
    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        const query = new URL(req.url).searchParams;
        if (!query.has('page[before]')) return;
        const updated = getInteraction({
          ...noteHistory[25],
          attributes: { ...noteHistory[25].attributes, metadata: { note: longNote, clinician_name: 'Updated call author' } },
        });
        req.alias = 'refreshCallNote';
        req.reply({ body: { data: [...getPage(noteHistory, query, noteHistory), updated] } });
      });

    cy
      .get('.patient-interactions')
      .scrollTo('top');

    cy
      .wait('@refreshCallNote');

    cy
      .contains('.patient-interactions__item', 'Updated call author')
      .find('.js-note-text')
      .should('have.text', longNote)
      .and($text => {
        expect($text[0].scrollHeight).to.be.at.most($text[0].clientHeight + 1);
      });

    cy
      .contains('.patient-interactions__item', 'Updated call author')
      .find('.js-show-more')
      .should('not.exist');

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .scrollIntoView();

    cy
      .get('.patient-interactions__filters [data-filter="appointments"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-show-more')
      .scrollIntoView()
      .should('be.visible')
      .click();

    cy
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-note-text')
      .should('be.focused');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .get('.patient-pages .js-interactions')
      .click();

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .contains('.patient-interactions__item', 'Call summary <review> & next steps')
      .find('.js-show-more')
      .scrollIntoView()
      .should('be.visible');
  });

  specify('sends a text from the composer', function() {
    const patient = getPatient({ attributes: { first_name: 'Omar', last_name: 'Porter' } });
    const rows = map(range(90), index => getInteraction({
      attributes: { channel: 'voice', direction: 'outbound', occurred_at: new Date(Date.UTC(2026, 7, index + 1, 12)).toISOString(), metadata: { note: `Call ${ index + 1 }` } },
    }));
    rows.push(getInteraction({
      attributes: {
        channel: 'message',
        direction: 'outbound',
        occurred_at: new Date(Date.UTC(2026, 9, 29, 13)).toISOString(),
        metadata: { phone_number: '+16155550190', message: 'Reminder that bounced', delivery: { status: 'failed', reason: { code: 'RECIPIENT_NOT_REACHABLE', description: 'Failed' }, updated_at: '2026-10-29T13:00:05Z' } },
      },
    }));
    rows.push(getInteraction({
      attributes: {
        channel: 'message',
        direction: 'outbound',
        occurred_at: new Date(Date.UTC(2026, 9, 29, 14)).toISOString(),
        metadata: { phone_number: '+16155550190', message: 'Reminder with an unknown failure', delivery: { status: 'failed', reason: { code: 'UNKNOWN_ERROR', description: 'Failed' }, updated_at: '2026-10-29T14:00:05Z' } },
      },
    }));
    let sendFails = true;
    let sentInteraction;
    let releaseSend;
    const send = new Cypress.Promise(resolve => {
      releaseSend = resolve;
    });
    let heldFilter = false;
    let releaseFilter;
    const filterResponse = new Cypress.Promise(resolve => {
      releaseFilter = resolve;
    });

    routeMessaging(true, testMessaging);

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = rows;
        return fx;
      })
      .intercept('POST', `/api/patients/${ patient.id }/messages`, req => {
        if (sendFails) {
          return send.then(() => {
            req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid', source: { pointer: '/data/attributes/body' } }] } });
          });
        }

        const { id, attributes } = req.body.data;
        sentInteraction = getInteraction({
          attributes: { channel: 'message', direction: 'outbound', occurred_at: new Date().toISOString(), metadata: { message_id: id, message: attributes.body } },
        });
        rows.push(sentInteraction);

        req.reply({
          statusCode: 201,
          body: { data: getMessage({ id, attributes: { ...attributes, direction: 'outbound', phone: '+16155550190' }, relationships: { interaction: getRelationship(sentInteraction) } }) },
        });
      })
      .as('routePostMessage')
      .visit(`/patient/${ patient.id }/interactions/${ rows[0].id }`);

    cy
      .contains('.patient-interactions__item', 'Call 1')
      .should('be.visible');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item')
      .should('not.contain', 'Call 90');

    cy
      .get('.patient-interactions .messaging-composer')
      .should('contain', 'To Omar Porter (615) 555-0190')
      .find('.js-input')
      .type('Can you come in Tuesday?');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .contains('.patient-interactions__item', 'Can you come in Tuesday?', { timeout: 3000 })
      .should('contain', 'Sending…')
      .and('not.have.class', 'is-selected')
      .then(() => releaseSend());

    cy
      .contains('.patient-interactions__item', 'Call 90')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Reminder that bounced')
      .should('contain', 'Not delivered')
      .find('.patient-interactions__send-error')
      .should('have.text', 'Not delivered to (615) 555-0190. This number can\'t receive texts.');

    cy
      .contains('.patient-interactions__item', 'Reminder with an unknown failure')
      .should('contain', 'Not delivered')
      .find('.patient-interactions__send-error')
      .should('have.text', 'Not delivered to (615) 555-0190.');

    cy
      .get('.patient-interactions__item.is-selected')
      .should('not.exist');

    cy
      .wait('@routePostMessage')
      .its('request.body')
      .then(({ data }) => {
        expect(data.type).to.equal('messages');
        expect(data.attributes).to.deep.equal({ body: 'Can you come in Tuesday?', status: 'queued' });
        expect(data).not.to.have.property('relationships');
      });

    cy
      .contains('.patient-interactions__item', 'Can you come in Tuesday?')
      .should('contain', 'Not sent')
      .find('[role="alert"]')
      .should('have.text', 'Message could not be sent.')
      .then(() => {
        sendFails = false;
      });

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false })
      .should('have.attr', 'aria-pressed', 'false');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .find('.patient-interactions__item')
      .should('not.contain', 'Can you come in Tuesday?');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .type('Tuesday at 2 works.');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .wait('@routePostMessage');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .should('have.attr', 'aria-pressed', 'true');

    cy
      .contains('.patient-interactions__item', 'Tuesday at 2 works.')
      .should('contain', 'Cypress Clinic')
      .and('not.contain', 'Sending…')
      .and('not.contain', 'Message could not be sent.');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('exist');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .type('See you then.');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .wait('@routePostMessage');

    cy
      .contains('.patient-interactions__item', 'See you then.')
      .should('not.contain', 'Sending…')
      .and('not.have.class', 'patient-interactions__item--new');

    cy
      .contains('.patient-interactions__item', 'Tuesday at 2 works.')
      .should('exist');

    cy
      .then(() => {
        cy.sendWs({
          category: 'MetadataUpdated',
          resource: { type: 'interactions', id: sentInteraction.id },
          payload: { patient: { type: 'patients', id: patient.id }, attributes: { metadata: { failed_at: new Date().toISOString(), failure_reason: { code: 'RECIPIENT_NOT_REACHABLE' } } } },
        });
      });

    cy
      .contains('.patient-interactions__item', 'See you then.')
      .find('.patient-interactions__send-error')
      .should('have.text', 'Not delivered to (615) 555-0190. This number can\'t receive texts.');

    cy
      .then(() => {
        rows.splice(rows.indexOf(sentInteraction), 1);
        cy.sendWs({
          category: 'ResourceDeleted',
          resource: { type: 'interactions', id: sentInteraction.id },
          payload: { patient: { type: 'patients', id: patient.id } },
        });
      });

    cy
      .get('.patient-interactions')
      .should('not.contain', 'See you then.')
      .and('contain', 'Tuesday at 2 works.');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (heldFilter || !new URL(req.url).searchParams.has('filter[channel]')) return;
        heldFilter = true;
        return filterResponse.then(() => {
          req.reply({ body: { data: [], included: [] } });
        });
      });

    cy
      .get('.patient-interactions__filters [data-filter="calls"]')
      .click({ scrollBehavior: false });

    cy
      .get('.patient-interactions[aria-busy="true"]')
      .should('exist');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .type('Running late');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .wait('@routePostMessage')
      .then(() => releaseFilter());

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('exist');

    cy
      .contains('.patient-interactions__item', 'Running late')
      .should('not.contain', 'Sending…');
  });

  specify('shows the composer for messaging, disabled without an opt-in, and survives failed loads', function() {
    const patient = getPatient({ attributes: { first_name: 'Omar', last_name: 'Porter' } });
    const row = getInteraction({ attributes: { channel: 'voice', direction: 'outbound', occurred_at: '2026-10-08T12:00:00Z', metadata: { note: 'Only call' } } });
    let releaseMessaging;
    const messagingResponse = new Cypress.Promise(resolve => {
      releaseMessaging = resolve;
    });
    let releaseStaleMessaging;
    const staleMessagingResponse = new Cypress.Promise(resolve => {
      releaseStaleMessaging = resolve;
    });
    let releaseInteractions;
    const interactionsResponse = new Cypress.Promise(resolve => {
      releaseInteractions = resolve;
    });
    let staleMessagingRequests = 0;

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [row];
        return fx;
      });

    routeMessaging(false, testMessaging);

    cy
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.messaging-composer')
      .should('not.exist');

    routeMessaging(true, { status: 'opted_out', phone: '+16155550190', source: 'form' });

    cy
      .reload()
      .wait('@routePatientFieldmessaging');

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Omar hasn\'t opted in to texts.');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.patient-interactions .messaging-composer')
      .should('not.contain', 'To Omar Porter');

    cy
      .intercept('GET', '/api/patients/*/fields/messaging', { forceNetworkError: true })
      .as('routeMessagingError')
      .reload()
      .wait('@routeMessagingError');

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.messaging-composer')
      .should('not.exist');

    cy
      .intercept('GET', '/api/patients/*/fields/messaging', req => {
        return messagingResponse.then(() => {
          req.reply({ body: { data: getPatientField({ attributes: { name: 'messaging', value: testMessaging } }), included: [] } });
        });
      })
      .as('routeHeldMessaging')
      .reload();

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`)
      .then(() => releaseMessaging());

    cy
      .wait('@routeHeldMessaging');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[limit]') === '3') return;
        req.reply({ forceNetworkError: true });
      })
      .as('routeFailedInteractions')
      .intercept('POST', `/api/patients/${ patient.id }/messages`, { statusCode: 201, body: {} })
      .as('routePostMessage');

    cy
      .go('back');

    cy
      .get('.patient-interactions .patient-interactions__status[role="alert"]')
      .should('exist');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .type('Are you there?');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .wait('@routeFailedInteractions');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .should('have.value', 'Are you there?');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .should('not.be.disabled');

    cy
      .get('@routePostMessage.all')
      .should('have.length', 0);

    cy
      .get('.patient-interactions__item')
      .should('not.exist');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`);

    cy
      .go('back');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .should('have.value', 'Are you there?');

    cy
      .intercept('GET', '/api/patients/*/interactions*', { body: { data: [row], included: [] } })
      .intercept('GET', '/api/patients/*/fields/messaging', req => {
        staleMessagingRequests += 1;

        if (staleMessagingRequests > 1) {
          req.reply({ forceNetworkError: true });
          return;
        }

        return staleMessagingResponse.then(() => {
          req.reply({ body: { data: getPatientField({ attributes: { name: 'messaging', value: testMessaging } }), included: [] } });
        });
      })
      .as('routeStaleMessaging')
      .reload();

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`);

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        return interactionsResponse.then(() => {
          req.reply({ body: { data: [row], included: [] } });
        });
      })
      .as('routeHeldInteractions')
      .go('back');

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/interactions`)
      .then(() => releaseStaleMessaging());

    cy
      .wait('@routeStaleMessaging')
      .wait('@routeStaleMessaging')
      .then(() => releaseInteractions());

    cy
      .wait('@routeHeldInteractions');

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.patient-interactions .messaging-composer')
      .should('not.exist');
  });

  specify('leaving while a send waits for the latest texts', function() {
    const patient = getPatient({ attributes: { first_name: 'Omar', last_name: 'Porter' } });
    const row = getInteraction({ attributes: { channel: 'voice', direction: 'outbound', occurred_at: '2026-10-08T12:00:00Z', metadata: { note: 'Only call' } } });
    let releaseLatest;
    const latest = new Cypress.Promise(resolve => {
      releaseLatest = resolve;
    });

    routeMessaging(true, testMessaging);

    cy
      .routesForPatientWorkflow()
      .routePatient(fx => {
        fx.data = patient;
        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = [row];
        return fx;
      })
      .visit(`/patient/${ patient.id }/interactions`);

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');

    cy
      .get('.patient-interactions__filters [data-filter="messages"]')
      .click({ scrollBehavior: false })
      .should('have.attr', 'aria-pressed', 'false');

    cy
      .get('.patient-interactions[aria-busy="false"]')
      .should('exist');

    cy
      .intercept('GET', '/api/patients/*/interactions*', req => {
        if (new URL(req.url).searchParams.get('page[limit]') === '3') return;
        return latest.then(() => {
          req.reply({ body: { data: [row], included: [] } });
        });
      })
      .as('routeHeldLatest');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-input')
      .type('On my way');

    cy
      .get('.patient-interactions .messaging-composer')
      .find('.js-send')
      .click();

    cy
      .get('.patient-pages .js-workflow')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ patient.id }/workflow`)
      .then(() => releaseLatest());

    cy
      .wait('@routeHeldLatest');

    cy
      .go('back');

    cy
      .contains('.patient-interactions__item', 'Only call')
      .should('be.visible');
  });
});
