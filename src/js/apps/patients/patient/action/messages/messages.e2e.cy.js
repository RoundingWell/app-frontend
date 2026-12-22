import _ from 'underscore';
import dayjs from 'dayjs';

import formatDate from 'helpers/format-date';
import { getResource, getRelationship } from 'helpers/json-api';
import fxTestSettings from 'fixtures/test/settings';

import { getAction } from 'support/api/actions';
import { testForm } from 'support/api/forms';
import { getFlow } from 'support/api/flows';
import { getClinician, getCurrentClinician } from 'support/api/clinicians';
import { getComment } from 'support/api/comments';
import { getActivity } from 'support/api/events';
import { getFile } from 'support/api/files';
import { getInteraction } from 'support/api/interactions';
import { getMessage, getMessagePage } from 'support/api/messages';
import { getPatientPhone } from 'support/api/patient-phones';
import { getProgramAction } from 'support/api/program-actions';
import { roleAdmin } from 'support/api/roles';
import { getPatient } from 'support/api/patients';
import { stateInProgress, stateTodo } from 'support/api/states';

function routeOrganizationMessaging(value) {
  const settings = _.map(getResource(fxTestSettings, 'settings'), setting => {
    if (setting.id !== 'sidebar') return setting;

    return { ...setting, attributes: { value: ['demographics', 'message-patient'] } };
  });
  settings.push({ id: 'messaging_enabled', type: 'settings', attributes: { value } });

  cy
    .intercept('GET', '/api/settings', {
      body: { data: settings, included: [] },
    })
    .as('routeSettings');
}

function getDayTs(daysAgo, hour, minute = 0) {
  return dayjs().subtract(daysAgo, 'day').hour(hour).minute(minute).second(0).format();
}

function getDateLabel(timestamp) {
  const date = dayjs(timestamp);
  const day = date.isSame(dayjs(), 'day') ? 'Today' : date.format('dddd');
  return `${ day }, ${ date.format(date.isSame(dayjs(), 'year') ? 'MMM D' : 'll') }`;
}

function getQuery(req) {
  return new URL(req.url).searchParams;
}

function isMessagesRequest(req) {
  return new URL(req.url).pathname.endsWith('/messages');
}

function isOlderMessagesRequest(req) {
  return isMessagesRequest(req) && getQuery(req).has('page[before]');
}

function isNewestMessagesRequest(req) {
  const query = getQuery(req);
  return isMessagesRequest(req) && !query.has('page[before]') && !query.has('page[after]') && !query.has('page[at]');
}

function getText({ direction = 'outbound', time = '2026-11-10T15:00:00Z', status = direction === 'inbound' ? 'received' : 'sent', body = 'Text', action, actions, author }) {
  return getMessage({
    attributes: {
      direction,
      status,
      body,
      phone: '+16155550190',
      created_at: time,
      send_at: null,
      failed_at: null,
      ...(status === 'scheduled' && { phone: null, send_at: time }),
      ...(status === 'failed' && { failed_at: time }),
    },
    relationships: {
      actions: getRelationship(_.compact(_.flatten([action, actions]))),
      author: getRelationship(author),
    },
  });
}

// A text sent now is scheduled for now; the server sends it after it responds.
function getSavedText(data, action) {
  const now = dayjs().format();

  return getMessage({
    id: data.id,
    attributes: { ...data.attributes, direction: 'outbound', phone: null, created_at: now, send_at: now },
    relationships: { actions: getRelationship([action]), author: getRelationship(getCurrentClinician()) },
  });
}

function markSent(text) {
  _.extend(text.attributes, { status: 'sent', phone: '+16155550190', created_at: dayjs().format(), send_at: null });
}

context('patient action messages', function() {
  const testPatient = getPatient({ attributes: { first_name: 'Omar', last_name: 'Porter' } });
  const testFlow = getFlow({ attributes: { name: 'TCM Follow-up' }, relationships: { patient: getRelationship(testPatient) } });
  const testAction = getAction({
    attributes: { name: 'Message Nov 10', tags: ['message'] },
    relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
  });
  const otherAction = getAction({
    attributes: { name: 'Message Nov 1' },
    relationships: { patient: getRelationship(testPatient), flow: getRelationship() },
  });
  const flowAction = getAction({
    attributes: { name: 'Welcome Home Outreach' },
    relationships: { patient: getRelationship(testPatient), flow: getRelationship(testFlow) },
  });

  // The texting-off phone comes first, so the patient is texted at the phone with texting on, not the oldest one.
  const otherPhone = getPatientPhone({ attributes: { number: '+16155550142', status: 'active', texting: 'off', opt_in: null } });
  const textsOn = [otherPhone, getPatientPhone({ attributes: { number: '+16155550190' } })];
  const optedOut = [otherPhone, getPatientPhone({ attributes: { number: '+16155550190', opt_out: '2026-11-05T15:00:00Z', opt_in: null } })];
  const textsOff = [otherPhone];

  const clinician = getClinician({ attributes: { name: 'Jessica Davenport' } });
  const messageProgramAction = getProgramAction({ attributes: { name: 'Message Patient', tags: ['message'] } });

  function routeMessagePatientWidget(definition = { program_action_id: messageProgramAction.id }) {
    cy
      .routeWidgets(fx => {
        fx.data.push({ id: 'message-patient', type: 'widgets', attributes: { category: 'messagePatient', slug: 'message-patient', definition } });

        return fx;
      })
      .intercept('GET', `/api/program-actions/${ messageProgramAction.id }`, { body: { data: messageProgramAction, included: [] } });
  }

  function routeMessageAction(texts, action = testAction, phones = textsOn, interactions = []) {
    cy
      .routesForPatientAction()
      .routePatientPhones(fx => {
        fx.data = phones;

        return fx;
      })
      .routePanels(fx => {
        fx.data.push({ id: 'message-patient', type: 'panels', attributes: { slug: 'message-patient', name: 'Message Patient', widgets: ['message-patient'] } });

        return fx;
      })
      .routePatientActions(fx => {
        fx.data = [];

        return fx;
      })
      .routeAction(fx => {
        fx.data = action;
        fx.included.push(testPatient);

        return fx;
      })
      .routePatient(fx => {
        fx.data = testPatient;

        return fx;
      })
      .routePatientByAction(fx => {
        fx.data = testPatient;

        return fx;
      })
      .routePatientMessages(fx => {
        fx.data = texts;
        fx.included = [otherAction, flowAction, clinician];

        return fx;
      })
      .routePatientInteractions(fx => {
        fx.data = interactions;

        return fx;
      })
      .routeFlow(fx => {
        fx.data.id = testFlow.id;
        fx.data.attributes.name = testFlow.attributes.name;
        fx.data.relationships.patient = getRelationship(testPatient);
        fx.included.push(testPatient);

        return fx;
      })
      .routeFlowActions()
      .routePatientByFlow(fx => {
        fx.data = testPatient;

        return fx;
      })
      .routeFlowActivity();

    routeMessagePatientWidget();
  }

  // Builds the frame when it's sent, from the text as the server has it then.
  // `action` is the action that gained or lost the text, on MetadataUpdated only.
  function sendTextWs(category, getFrameText, { patient = testPatient, action } = {}) {
    cy
      .then(() => {
        const text = _.isFunction(getFrameText) ? getFrameText() : getFrameText;
        const payload = { actions: text.relationships.actions.data };

        if (action) payload.action = getRelationship(action).data;

        if (category !== 'ResourceDeleted') {
          payload.author = text.relationships.author.data;
          payload.attributes = { ...text.attributes };
        }

        cy
          .sendWs({
            category,
            resource: { type: 'messages', id: text.id },
            payload: { patient: { type: 'patients', id: patient.id }, ...payload },
          });
      });
  }

  specify('message history', function() {
    const inbound = getText({ direction: 'inbound', time: getDayTs(1, 9), body: 'Can someone call me about my foot?', action: testAction });
    const todayText = getText({ time: getDayTs(0, 0, 1), body: 'Sent first thing today.', action: testAction });
    const outbound = getText({ time: getDayTs(1, 9, 30), body: 'A nurse will call you today.', action: testAction, author: clinician });
    const followUp = getText({ time: getDayTs(1, 9, 45), body: 'Around noon.', action: testAction, author: clinician });
    const fromOrganization = getText({ time: getDayTs(1, 10), body: 'Reply STOP to opt out.', action: testAction });
    const autoReply = getText({ time: getDayTs(1, 10, 1), status: 'failed', body: 'We see your message.', action: testAction });
    autoReply.attributes.reason = 'auto_reply';
    const organization = getText({ time: getDayTs(9, 9), body: 'Checking in after your visit.', action: otherAction });
    // A text on several actions shows no link on the current action, even if another action is older.
    const shared = getText({ direction: 'inbound', time: getDayTs(6, 10), body: 'Texted from a shared phone.', actions: [otherAction, testAction] });
    // A failed text stays on the day it was sent, or the day it was scheduled for.
    const undelivered = getText({ time: getDayTs(9, 11), status: 'failed', body: 'Undelivered text', action: otherAction });
    undelivered.attributes.failed_at = getDayTs(5, 9);
    const notSent = getText({ time: getDayTs(3, 9), status: 'scheduled', body: 'Scheduled text not sent', action: testAction });
    _.extend(notSent.attributes, { status: 'failed', created_at: getDayTs(4, 9) });
    const inFlow = getText({ time: getDayTs(8, 9), body: 'Welcome home!', action: flowAction });
    const actionless = getText({ time: getDayTs(6, 9), body: 'Sent from Interactions' });
    const longMessage = `Long text start. ${ _.times(60, () => 'Please remember to take your medication.').join(' ') } Long text end.`;
    const long = getText({ time: getDayTs(9, 9, 30), body: longMessage, action: testAction });
    const scheduled = getText({ status: 'scheduled', time: '2099-11-20T15:00:00Z', body: 'Monthly check-in', action: testAction });
    scheduled.attributes.created_at = getDayTs(2, 9);
    // Due but not sent yet, such as a text sent now before a reload; it shows on every action.
    const due = getText({ status: 'scheduled', time: getDayTs(0, 0, 3), body: 'Due for another action', action: otherAction });
    const otherScheduled = getText({ status: 'scheduled', time: '2099-11-21T15:00:00Z', body: 'Reminder for another action', action: otherAction });
    const draft = getText({ status: 'drafted', time: getDayTs(0, 0, 2), body: 'Unsent draft' });
    const email = getInteraction({
      attributes: { channel: 'email', direction: 'outbound', occurred_at: getDayTs(1, 10, 30), expected_at: null, metadata: { note: 'Emailed discharge papers' } },
      relationships: { action: getRelationship(testAction), flow: getRelationship() },
    });
    const call = getInteraction({
      attributes: { channel: 'voice', direction: 'outbound', occurred_at: getDayTs(1, 11), expected_at: null, metadata: { note: 'Called the patient' } },
      relationships: { action: getRelationship(testAction), flow: getRelationship() },
    });

    const textInteraction = getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: outbound.attributes.created_at, expected_at: null, metadata: { message: outbound.attributes.body } },
      relationships: { action: getRelationship(testAction), flow: getRelationship() },
    });

    routeOrganizationMessaging(true);
    routeMessageAction([inbound, outbound, followUp, fromOrganization, autoReply, todayText, organization, shared, long, undelivered, notSent, inFlow, actionless, scheduled, due, otherScheduled, draft], testAction, textsOn, [email, call, textInteraction]);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .wait('@routePatientMessages')
      .itsUrl()
      .its('search')
      .should('equal', '?include=actions,author&page[limit]=25');

    cy
      .get('.messaging-history')
      .should('contain', 'Messages')
      .and('not.contain', 'Reminder for another action')
      .and('not.contain', 'Unsent draft')
      .and('not.contain', 'Emailed discharge papers')
      .find('.messaging-card')
      .should('have.length', 15);

    cy
      .get('.patient-action__title')
      .find('.js-messages')
      .click();

    cy
      .get('[data-messages-region]')
      .should('be.focused')
      .and($region => {
        const actionHeader = $region.closest('.patient-action').find('.patient-action__header')[0].getBoundingClientRect();
        expect($region[0].getBoundingClientRect().top).to.be.closeTo(actionHeader.bottom, 1);
      });

    cy
      .get('.messaging-history__header')
      .should('contain', 'Messages')
      .and('contain', 'All messages with Omar Porter')
      .find('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(organization.attributes.created_at));

    cy
      .get('.messaging-history__header')
      .then($header => {
        cy
          .contains('.messaging-history__day', getDateLabel(actionless.attributes.created_at))
          .scrollIntoView({ offset: { top: -($header.outerHeight() + Cypress.$('.patient-action__header').outerHeight()) } });
      });

    cy
      .get('.messaging-history__header')
      .should($header => {
        const actionHeader = $header.closest('.patient-action').find('.patient-action__header')[0].getBoundingClientRect();
        expect($header[0].getBoundingClientRect().top).to.be.closeTo(actionHeader.bottom, 1);
      })
      .find('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(actionless.attributes.created_at));

    cy
      .get('.messaging-history__date')
      .should($dates => {
        expect(_.map($dates, date => date.textContent.trim())).to.deep.equal(_.map([
          organization.attributes.created_at,
          inFlow.attributes.created_at,
          actionless.attributes.created_at,
          notSent.attributes.send_at,
          inbound.attributes.created_at,
          todayText.attributes.created_at,
          scheduled.attributes.send_at,
        ], getDateLabel));
      });

    cy
      .contains('.messaging-history__day', getDateLabel(inbound.attributes.created_at))
      .find('.messaging-card')
      .should('have.length', 5);

    cy
      .contains('.messaging-card', 'Can someone call me about my foot?')
      .should('not.have.class', 'messaging-card--continues');

    cy
      .contains('.messaging-card', 'A nurse will call you today.')
      .should('not.have.class', 'messaging-card--continuation')
      .and('have.class', 'messaging-card--continues');

    cy
      .contains('.messaging-card', 'Around noon.')
      .should('have.class', 'messaging-card--continuation')
      .and('contain', 'Jessica Davenport')
      .and('not.have.class', 'messaging-card--continues');

    cy
      .contains('.messaging-card', 'Reply STOP to opt out.')
      .should('not.have.class', 'messaging-card--continuation')
      .and('not.have.class', 'messaging-card--continues');

    cy
      .contains('.messaging-card', 'We see your message.')
      .should('have.class', 'messaging-card--auto-reply')
      .and('not.have.class', 'messaging-card--continuation')
      .and('contain', 'Cypress Clinic via SMS auto-reply •')
      .find('.messaging-card__meta')
      .should('not.contain', 'Not delivered');

    cy
      .contains('.messaging-card', 'We see your message.')
      .find('.messaging-card__error')
      .should('have.text', 'Not delivered to (615) 555-0190.');

    cy
      .contains('.messaging-card', 'Around noon.')
      .should('not.have.class', 'messaging-card--auto-reply')
      .and('contain', 'via SMS •');

    cy
      .contains('.messaging-card', 'Long text start.')
      .should('not.have.class', 'messaging-card--continuation')
      .and('not.have.class', 'messaging-card--continues');

    cy
      .contains('.messaging-card', 'Undelivered text')
      .should('not.have.class', 'messaging-card--continuation');

    cy
      .contains('.messaging-card', 'Can someone call me about my foot?')
      .should('have.class', 'messaging-card--inbound')
      .and('contain', 'Omar Porter')
      .and('contain', 'via SMS')
      .find('.js-work')
      .should('not.exist');

    cy
      .contains('.messaging-card', 'A nurse will call you today.')
      .should('have.class', 'messaging-card--outbound')
      .and('contain', 'Jessica Davenport')
      .find('.js-work')
      .should('not.exist');

    cy
      .contains('.messaging-card', 'Checking in after your visit.')
      .should('contain', 'Cypress Clinic')
      .find('.js-work .messaging-card__link-text')
      .should('have.text', 'Message Nov 1');

    cy
      .contains('.messaging-card', 'Texted from a shared phone.')
      .find('.js-work')
      .should('not.exist');

    cy
      .contains('.messaging-history__day', getDateLabel(undelivered.attributes.created_at))
      .contains('.messaging-card', 'Undelivered text')
      .should('contain', 'Not delivered')
      .find('.messaging-card__error')
      .should('have.text', 'Not delivered to (615) 555-0190.');

    cy
      .contains('.messaging-history__day', getDateLabel(notSent.attributes.send_at))
      .contains('.messaging-card', 'Scheduled text not sent')
      .should('contain', 'Not delivered')
      .and('not.contain', 'Message could not be sent.')
      .and('not.have.class', 'messaging-card--scheduled');

    cy
      .contains('.messaging-history__day', getDateLabel(due.attributes.send_at))
      .contains('.messaging-card', 'Due for another action')
      .should('contain', 'Sending…')
      .and('not.contain', 'Scheduled')
      .and('not.have.class', 'messaging-card--scheduled');

    cy
      .contains('.messaging-card', 'A nurse will call you today.')
      .should('not.contain', 'Not delivered')
      .find('.messaging-card__error')
      .should('not.exist');

    cy
      .get('.messaging-history')
      .find('.js-show-more')
      .should('have.length', 1);

    cy
      .contains('.messaging-card', 'Long text start.')
      .find('.messaging-card__body')
      .should('have.class', 'messaging-card__body--collapsed')
      .and($body => {
        expect($body[0].scrollHeight).to.be.greaterThan($body[0].clientHeight);
      });

    cy
      .contains('.messaging-card', 'Long text start.')
      .find('.js-show-more')
      .should('have.attr', 'aria-expanded', 'false')
      .click();

    cy
      .contains('.messaging-card', 'Long text start.')
      .find('.messaging-card__body')
      .should('not.have.class', 'messaging-card__body--collapsed')
      .and('have.text', longMessage)
      .and('be.focused')
      .and($body => {
        expect($body[0].scrollHeight).to.be.at.most($body[0].clientHeight);
      });

    cy
      .contains('.messaging-card', 'Long text start.')
      .find('.js-show-more')
      .should('not.exist');

    cy
      .contains('.messaging-card', 'Monthly check-in')
      .should('have.class', 'messaging-card--scheduled')
      .and('contain', 'Scheduled');

    cy
      .contains('.messaging-card', 'Sent from Interactions')
      .find('.js-work')
      .should('not.exist')
      .then(() => {
        otherScheduled.relationships.actions = getRelationship([testAction]);
      });

    // A scheduled text has one action: attaching it to this action replaces the other one.
    sendTextWs('MetadataUpdated', otherScheduled, { action: testAction });

    cy
      .contains('.messaging-card', 'Reminder for another action')
      .should('have.class', 'messaging-card--scheduled')
      .find('.js-work')
      .should('not.exist')
      .then(() => {
        otherScheduled.relationships.actions = getRelationship([otherAction]);
      });

    sendTextWs('MetadataUpdated', otherScheduled, { action: testAction });

    cy
      .get('.messaging-history')
      .should('not.contain', 'Reminder for another action');

    cy
      .get('.patient-action__activity')
      .should('contain', 'Called the patient')
      .and('contain', 'Emailed discharge papers')
      .and('not.contain', 'A nurse will call you today.');

    cy
      .contains('.messaging-card', 'Welcome home!')
      .find('.js-work .messaging-card__link-text')
      .should('have.text', 'Welcome Home Outreach')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/flow/${ testFlow.id }/action/${ flowAction.id }`);

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .contains('.messaging-card', 'Checking in after your visit.')
      .find('.js-work')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/action/${ otherAction.id }`);

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-history__header')
      .find('.js-interactions')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/interactions`);
  });

  specify('send a message', function() {
    // Midnight today, so a text sent now always sorts after it.
    const text = getText({ time: getDayTs(0, 0), body: 'See you soon.', action: testAction, author: getCurrentClinician() });
    const texts = [text];
    let sendFails = true;
    let releaseSend;
    let notSentCard;
    let composer;
    const send = new Cypress.Promise(resolve => {
      releaseSend = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('POST', `/api/actions/${ testAction.id }/messages`, req => {
        if (sendFails) {
          return send.then(() => {
            req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid', source: { pointer: '/data/attributes/body' } }] } });
          });
        }

        const saved = getSavedText(req.body.data, testAction);
        texts.push(saved);
        req.reply({ statusCode: 201, body: { data: saved } });
      })
      .as('routePostMessage');

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction')
      .wait('@routePatientMessages');

    cy
      .get('.messaging-composer')
      .should('contain', 'New Message')
      .and('contain', 'To Omar Porter (615) 555-0190')
      .find('.js-input')
      .should('have.attr', 'placeholder', 'Write a message to Omar…');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Hi');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('not.be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Line one{enter}{enter}')
      .should($input => {
        expect($input[0].scrollHeight).to.be.at.most($input[0].clientHeight);
      });

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .clear();

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('   ');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Can you come in Tuesday?');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click();

    cy
      .get('.messaging-composer')
      .find('.js-input', { timeout: 1000 })
      .should('have.value', '')
      .and('be.focused');

    cy
      .contains('.messaging-card', 'Can you come in Tuesday?')
      .should('contain', 'Sending…')
      .then(() => releaseSend());

    cy
      .wait('@routePostMessage')
      .its('request.body')
      .then(({ data }) => {
        expect(data.id).to.be.a('string');
        expect(data.type).to.equal('messages');
        expect(data.attributes).to.deep.equal({ body: 'Can you come in Tuesday?', status: 'scheduled' });
        expect(data.relationships).to.be.undefined;
      });

    cy
      .contains('.messaging-card', 'Can you come in Tuesday?')
      .should('contain', 'Not sent')
      .and('contain', 'Clinician McTester')
      .and('have.class', 'messaging-card--continuation')
      .and('not.contain', 'Sending…')
      .find('[role="alert"]')
      .should('have.text', 'Message could not be sent.')
      .then(() => {
        sendFails = false;
      });

    cy
      .contains('.messaging-card', 'Can you come in Tuesday?')
      .then($card => {
        notSentCard = $card[0];
      });

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Tuesday at 2 works.');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click();

    // Sent now, the text stays scheduled on the server until it is sent.
    cy
      .wait('@routePostMessage')
      .wait('@routePatientMessages')
      .its('response.body.data')
      .should(data => {
        const saved = _.findWhere(data, { id: _.last(texts).id });
        expect(saved?.attributes.status, 'status in the post-send refresh').to.equal('scheduled');
      });

    cy
      .contains('.messaging-card', 'Tuesday at 2 works.')
      .should('contain', 'Sending…')
      .and('not.contain', 'Scheduled')
      .and('not.have.class', 'messaging-card--scheduled')
      .then(() => {
        markSent(_.last(texts));
      });

    sendTextWs('StateChanged', () => _.last(texts));

    cy
      .contains('.messaging-card', 'Tuesday at 2 works.')
      .should('not.have.class', 'messaging-card--new')
      .and('not.have.class', 'messaging-card--continuation')
      .and('have.class', 'messaging-card--outbound')
      .and('contain', 'Clinician McTester')
      .and('not.contain', 'Sending…')
      .and('not.contain', 'Message could not be sent.');

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should('have.length', 3)
      .last()
      .should('contain', 'Tuesday at 2 works.');

    cy
      .contains('.messaging-card', 'Can you come in Tuesday?')
      .should($card => {
        expect($card[0]).to.equal(notSentCard);
      });

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('One more thing.');

    cy
      .intercept('PATCH', `/api/actions/${ testAction.id }`, {
        statusCode: 204,
        body: {},
      })
      .as('routePatchAction');

    cy
      .get('.messaging-composer')
      .then($composer => {
        composer = $composer[0];
      });

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('To Do')
      .click();

    cy
      .get('.picklist')
      .contains('In Progress')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .get('.messaging-composer')
      .should($composer => {
        expect($composer[0]).to.equal(composer);
      });

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('In Progress')
      .click();

    cy
      .get('.picklist')
      .find('.js-picklist-item')
      .contains('Done')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .get('.messaging-history')
      .find('.messaging-composer')
      .should('not.exist');

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('Done')
      .click();

    cy
      .get('.picklist')
      .contains('To Do')
      .click();

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', 'One more thing.');
  });

  specify('keeps a failed local send before saved texts with the same timestamp', function() {
    const time = '2026-12-09T12:00:00Z';
    const texts = _.map(['First saved text', 'Second saved text'], body => getText({ time, body, action: testAction }));
    const savedBodies = texts.slice().sort((left, right) => left.id.localeCompare(right.id)).map(text => text.attributes.body);

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('POST', `/api/actions/${ testAction.id }/messages`, {
        statusCode: 400,
        body: { errors: [{ detail: 'Invalid', source: { pointer: '/data/attributes/body' } }] },
      })
      .as('routePostMessage')
      .visitOnClock(`/patient/${ testPatient.id }/action/${ testAction.id }`, { now: time, functionNames: ['Date'] })
      .wait('@routeAction')
      .wait('@routePatientMessages');

    cy
      .get('.messaging-composer .js-input')
      .type('Failed local text');

    cy
      .get('.messaging-composer .js-send')
      .click()
      .wait('@routePostMessage');

    cy
      .contains('.messaging-card', 'Failed local text')
      .should('contain', 'Not sent');

    cy
      .get('.messaging-card__body')
      .should($bodies => {
        expect($bodies.toArray().map(el => el.textContent.trim())).to.deep.equal(['Failed local text', ...savedBodies]);
      });

    const reply = getText({ direction: 'inbound', time, body: 'New patient reply' });

    cy
      .then(() => {
        texts.push(reply);
      });

    sendTextWs('ResourceCreated', reply);

    cy
      .wait('@routePatientMessages');

    cy
      .get('.messaging-card__body')
      .should($bodies => {
        const orderedBodies = [...texts].sort((left, right) => left.id.localeCompare(right.id)).map(text => text.attributes.body);

        expect($bodies.toArray().map(el => el.textContent.trim())).to.deep.equal(['Failed local text', ...orderedBodies]);
      });
  });

  specify('leaving while a message sends', function() {
    const texts = [];
    let newestRequests = 0;
    let sendFails = true;
    let releaseSend;
    let send = new Cypress.Promise(resolve => {
      releaseSend = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('POST', `/api/actions/${ testAction.id }/messages`, req => {
        return send.then(() => {
          if (sendFails) {
            req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid', source: { pointer: '/data/attributes/body' } }] } });
            return;
          }

          const saved = getSavedText(req.body.data, testAction);
          texts.push(saved);
          req.reply({ statusCode: 201, body: { data: saved } });
        });
      })
      .as('routePostMessage');

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (isNewestMessagesRequest(req)) newestRequests += 1;
      });

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('On my way');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click()
      .should('be.disabled');

    sendTextWs('ResourceCreated', getText({ direction: 'inbound' }));

    cy
      .get('.patient__context-trail')
      .contains('Omar Porter')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/workflow`)
      .then(() => releaseSend());

    cy
      .wait('@routePostMessage');

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '');

    cy
      .get('.messaging-history')
      .should('contain', 'No messages yet.')
      .and('not.contain', 'On my way')
      .then(() => {
        // The first visit and the return; the reply that waited for the send isn't loaded after leaving.
        expect(newestRequests).to.equal(2);

        sendFails = false;
        send = new Cypress.Promise(resolve => {
          releaseSend = resolve;
        });
      });

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Running late');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click();

    cy
      .get('.patient__context-trail')
      .contains('Omar Porter')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/workflow`)
      .then(() => releaseSend());

    cy
      .wait('@routePostMessage');

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should('have.length', 1)
      .and('contain', 'Running late')
      .and('contain', 'Sending…')
      .then(() => {
        // The second return; the send that finished after leaving doesn't load texts.
        expect(newestRequests).to.equal(3);
      });
  });

  specify('keeping an unsent text', function() {
    const composeAction = getAction({
      attributes: { name: 'Message Nov 12', tags: ['message'] },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });

    routeOrganizationMessaging(true);
    routeMessageAction([]);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('{enter}Hi Omar,{enter}Call us back. ');

    cy
      .get('.patient__context-trail')
      .contains('Omar Porter')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/workflow`);

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '\nHi Omar,\nCall us back. ');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('not.be.disabled');

    cy
      .get('.messaging-history__header')
      .find('.js-interactions')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/interactions`);

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '\nHi Omar,\nCall us back. ');

    routeMessageAction([], composeAction);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ composeAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    routeMessageAction([], testAction, optedOut);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '')
      .and('have.attr', 'placeholder', 'Omar opted out of texts.');

    routeMessageAction([]);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', '\nHi Omar,\nCall us back. ');
  });

  specify('texting status changes', function() {
    const otherPatient = getPatient();
    let phones = textsOn;
    let phonesRequests = 0;
    let gate;
    let releaseCreate;

    // Holds each phones response until the gate is released.
    function holdPhones(alias) {
      const next = { alias };
      next.released = new Cypress.Promise(resolve => {
        next.release = resolve;
      });
      next.requested = new Cypress.Promise(resolve => {
        next.markRequested = resolve;
      });
      gate = next;

      return next;
    }

    // The backend sends this frame when a phone of the patient changes.
    function sendPhonesWs({ patient = testPatient, category = 'PhonesChanged' } = {}) {
      cy
        .sendWs({
          category,
          resource: { type: 'patients', id: patient.id },
          payload: {},
        });
    }

    function expectPhonesRequests(count) {
      cy
        .then(() => {
          expect(phonesRequests).to.equal(count);
        });
    }

    routeOrganizationMessaging(true);
    routeMessageAction([]);

    cy
      .routePatientActions(fx => {
        fx.data = [testAction];
        fx.included = [testPatient];

        return fx;
      })
      .intercept('POST', '/api/actions', req => {
        const create = new Cypress.Promise(resolve => {
          releaseCreate = resolve;
        });

        return create.then(() => {
          req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid' }] } });
        });
      })
      .as('routeCreateAction')
      .intercept('GET', '/api/patients/*/phones', req => {
        phonesRequests += 1;

        if (phones === 'error') {
          req.alias = 'routePhonesError';
          req.reply({ forceNetworkError: true });
          return;
        }

        const data = phones;
        const reply = () => req.reply({ body: { data, included: [] } });

        if (!gate) return reply();

        req.alias = gate.alias;
        gate.markRequested();

        return gate.released.then(reply);
      })
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Call us back.');

    cy
      .then(() => {
        phones = optedOut;
      });

    sendPhonesWs();

    cy
      .get('.messaging-composer')
      .should('have.class', 'messaging-composer--disabled')
      .find('.js-input')
      .should('be.disabled')
      .and('have.value', '')
      .and('have.attr', 'placeholder', 'Omar opted out of texts.');

    cy
      .get('.messaging-composer')
      .find('.messaging-composer__recipient')
      .should('not.exist');

    cy
      .get('.message-patient__opt-in')
      .should('contain', '(615) 555-0190')
      .find('.message-patient__opted-out')
      .should('have.text', 'Opted Out');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    cy
      .get('.message-patient__action')
      .should('have.length', 1)
      .and('contain', 'Message Nov 10');

    cy
      .get('.message-patient__action-link')
      .focus();

    cy
      .then(() => {
        phones = textsOn;
      });

    sendPhonesWs();

    cy
      .get('.messaging-composer')
      .should('not.have.class', 'messaging-composer--disabled')
      .find('.js-input')
      .should('not.be.disabled')
      .and('have.value', 'Call us back.');

    cy
      .get('.messaging-composer__recipient')
      .should('have.text', 'Omar Porter');

    cy
      .get('.messaging-composer')
      .should('contain', '(615) 555-0190');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On')
      .and('contain', '(615) 555-0190');

    // The open actions stay in place, so the focused action keeps its focus.
    cy
      .focused()
      .should('have.class', 'message-patient__action-link')
      .and('contain', 'Message Nov 10');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled');

    // Texts move to the patient's other number.
    cy
      .then(() => {
        phones = [
          getPatientPhone({ attributes: { number: '+16155550190', texting: 'off' } }),
          getPatientPhone({ attributes: { number: '+16155550142' } }),
        ];
      });

    sendPhonesWs();

    cy
      .get('.messaging-composer__header')
      .should('contain', 'To Omar Porter (615) 555-0142')
      .and('not.contain', '(615) 555-0190');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('not.be.disabled')
      .and('have.value', 'Call us back.');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On')
      .find('.message-patient__phone')
      .should('have.text', '(615) 555-0142');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled');

    cy
      .then(() => {
        phonesRequests = 0;
        phones = textsOff;
      });

    // Frames are handled in order, so the frame that follows proves that these two loaded nothing.
    sendPhonesWs({ patient: otherPatient });
    sendPhonesWs({ category: 'NameChanged' });
    sendPhonesWs();

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Texting Omar is turned off.');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts Off')
      .find('.message-patient__phone')
      .should('not.exist');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    expectPhonesRequests(1);

    cy
      .then(() => {
        phones = 'error';
      });

    sendPhonesWs();

    cy
      .wait('@routePhonesError');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Texting Omar is turned off.');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts Off');

    // A change during a load loads again after it.
    cy
      .then(() => {
        phonesRequests = 0;
        phones = optedOut;
        holdPhones('routeHeldPhones');
      });

    sendPhonesWs();
    sendPhonesWs();

    cy
      .then(() => gate.requested)
      .then(() => {
        const held = gate;

        phones = textsOn;
        gate = null;
        held.release();
      });

    cy
      .wait('@routeHeldPhones');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('not.be.disabled')
      .and('have.value', 'Call us back.');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On');

    expectPhonesRequests(2);

    // The button stays disabled while a new message action saves, whatever the texting.
    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .click();

    cy
      .get('.message-patient')
      .find('.js-message-patient', { timeout: 1000 })
      .should('be.disabled');

    cy
      .then(() => {
        phones = textsOff;
      });

    sendPhonesWs();

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts Off');

    cy
      .then(() => {
        phones = textsOn;
      });

    sendPhonesWs();

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On');

    cy
      .get('.message-patient')
      .find('.js-message-patient', { timeout: 1000 })
      .should('be.disabled');

    cy
      .then(() => {
        phones = textsOff;
      });

    sendPhonesWs();

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts Off')
      .then(() => releaseCreate());

    cy
      .wait('@routeCreateAction');

    // Texts are off when the save ends, so the button stays disabled until texts are on again.
    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    cy
      .then(() => {
        phones = textsOn;
      });

    sendPhonesWs();

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled');

    // A change during a load that ends after leaving loads nothing more.
    cy
      .routeActions()
      .routeFlows()
      .then(() => {
        phonesRequests = 0;
        phones = optedOut;
        holdPhones('routeLeftPhones');
      });

    sendPhonesWs();
    sendPhonesWs();

    cy
      .then(() => gate.requested);

    cy
      .get('[data-worklists-region] .app-nav__link')
      .first()
      .click();

    cy
      .location('pathname')
      .should('equal', '/one/worklist/owned-by');

    cy
      .get('.messaging-composer')
      .should('not.exist')
      .then(() => {
        const held = gate;

        gate = null;
        held.release();
      });

    cy
      .wait('@routeLeftPhones')
      .wait('@routeActions');

    expectPhonesRequests(1);

    cy
      .then(() => {
        phones = textsOn;
      })
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.value', 'Call us back.');

    cy
      .then(() => {
        phones = optedOut;
      });

    sendPhonesWs();

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('have.attr', 'placeholder', 'Omar opted out of texts.');

    cy
      .get('.message-patient__opted-out')
      .should('have.text', 'Opted Out');
  });

  specify('expanding the form hides messages', function() {
    const text = getText({ time: getDayTs(1, 9), body: 'See you soon.', action: testAction });
    const formAction = getAction({
      attributes: { name: 'Message with form', tags: ['message'] },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship(), form: getRelationship(testForm) },
    });

    routeOrganizationMessaging(true);
    routeMessageAction([text], formAction);

    cy
      .routeFormByAction()
      .routeForm()
      .routeFormDefinition()
      .routeFormActionFields()
      .routeFormFields()
      .routeLatestFormResponse()
      .visit(`/patient/${ testPatient.id }/action/${ formAction.id }`)
      .wait('@routeAction');

    cy
      .get('.patient-action__messages')
      .should('be.visible')
      .and('contain', 'See you soon.');

    cy
      .get('.patient-action')
      .scrollTo('bottom');

    cy
      .get('.patient-action__header')
      .should($header => {
        const viewportTop = $header.closest('.patient-action')[0].getBoundingClientRect().top;
        expect($header[0].getBoundingClientRect().top).to.be.below(viewportTop - 1);
      });

    cy
      .get('.patient-action .js-expand-button')
      .click();

    cy
      .get('.patient-action')
      .should('have.class', 'patient-action--form-expanded');

    cy
      .get('.patient-action__messages')
      .should('not.be.visible');
  });

  specify('earlier messages', function() {
    const texts = _.times(30, index => getText({
      time: `2026-11-${ String(index + 1).padStart(2, '0') }T15:00:00Z`,
      body: `Text ${ index + 1 }`,
      action: testAction,
    }));
    let olderFails = true;

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('GET', '/api/patients/*/phones', { forceNetworkError: true })
      .as('routePhonesError');

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (!isOlderMessagesRequest(req) || !olderFails) return;
        req.reply({ forceNetworkError: true });
      })
      .as('routeOlderMessages');

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 25)
      .first()
      .should('contain', 'Text 6');

    cy
      .get('.messaging-history')
      .find('.js-beginning')
      .should('not.exist');

    cy
      .get('.messaging-composer')
      .should('not.exist');

    cy
      .get('.messaging-history')
      .find('.js-older')
      .should('be.visible')
      .click();

    cy
      .wait('@routeOlderMessages');

    cy
      .get('.messaging-history')
      .should('contain', 'Earlier messages could not be loaded. Try again.')
      .find('.messaging-card')
      .should('have.length', 25);

    cy
      .get('.messaging-history')
      .find('.js-older')
      .should('not.be.disabled')
      .then(() => {
        olderFails = false;
      });

    cy
      .get('.messaging-history')
      .find('.js-older')
      .click();

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should('have.length', 30)
      .first()
      .should('contain', 'Text 1');

    cy
      .get('.messaging-history')
      .should('not.contain', 'Earlier messages could not be loaded.')
      .find('.js-older')
      .should('not.exist');

    cy
      .get('.messaging-history')
      .find('.js-beginning')
      .should('be.visible')
      .and('have.text', 'Beginning of messages with Omar Porter')
      .then(() => {
        // The viewer's draft is listed first, but not shown.
        texts.push(getText({ status: 'drafted', time: '2026-12-01T15:00:00Z', body: 'Draft 1' }));
      });

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (isNewestMessagesRequest(req)) req.alias = 'routeRefresh';
      });

    sendTextWs('StateChanged', getText({}));

    cy
      .wait('@routeRefresh')
      .then(() => {
        texts.push(getText({ time: '2026-12-02T15:00:00Z', body: 'After the drafts', action: testAction }));
      });

    // A second refresh shows its text only after the first one has been applied.
    sendTextWs('StateChanged', getText({}));

    cy
      .get('.messaging-history .messaging-card')
      .last()
      .should('contain', 'After the drafts');

    cy
      .get('.messaging-history')
      .should('not.contain', 'Draft 1')
      .find('.messaging-card')
      .should('have.length', 31);
  });

  specify('jumping to a date', function() {
    const texts = _.times(30, index => getText({
      time: dayjs(`2026-11-${ String(index + 1).padStart(2, '0') }T12:00:00`).format(),
      body: `Text ${ index + 1 }`,
      action: testAction,
    }));

    let olderFails = true;
    let olderRequests = 0;
    let releaseOlder;
    const olderMessages = new Cypress.Promise(resolve => {
      releaseOlder = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (!isOlderMessagesRequest(req)) return;
        olderRequests++;
        req.alias = 'routeOlderMessages';
        if (olderFails) {
          // Fail the HTTP response, not the connection, which the browser can retry itself.
          req.reply({ statusCode: 400, body: { errors: [{ detail: 'Unable to load earlier messages' }] } });
          return;
        }
        return olderMessages;
      })
      .intercept('POST', `/api/actions/${ testAction.id }/messages`, req => {
        const saved = getSavedText(req.body.data, testAction);
        texts.push(saved);
        req.reply({ statusCode: 201, body: { data: saved } });
      })
      .as('routePostMessage');

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`, {
        onBeforeLoad(win) {
          const nativeMatchMedia = win.matchMedia.bind(win);
          cy.stub(win, 'matchMedia').callsFake(query => {
            if (query === '(prefers-reduced-motion: reduce)') return { matches: true };

            return nativeMatchMedia(query);
          });
          cy.spy(win.Element.prototype, 'scrollBy').as('scrollHistory');
        },
      })
      .wait('@routeAction')
      .wait('@routePatientMessages');

    cy
      .get('@scrollHistory')
      .should('have.been.calledWithMatch', { behavior: 'auto' });

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 25)
      .last()
      .should('contain', 'Text 30')
      .and($card => {
        const viewport = $card.closest('.patient-action')[0].getBoundingClientRect();
        const composer = $card.closest('.messaging-history').find('.messaging-composer')[0].getBoundingClientRect();

        expect($card[0].getBoundingClientRect().top).to.be.at.least(viewport.top);
        expect(composer.bottom).to.be.at.most(viewport.bottom + 1);
      });

    cy
      .get('.patient-action__header')
      .should($header => {
        const viewportTop = $header.closest('.patient-action')[0].getBoundingClientRect().top;
        expect($header[0].getBoundingClientRect().top).to.be.closeTo(viewportTop, 1);
      });

    cy
      .get('.messaging-history__header-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^20$/)
      .click();

    cy
      .get('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(texts[19].attributes.created_at))
      .then(() => {
        expect(olderRequests, 'requests for older messages').to.equal(0);
      });

    cy
      .get('.messaging-history__header-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Today')
      .click();

    cy
      .contains('.messaging-card', 'Text 30')
      .should($card => {
        const viewport = $card.closest('.patient-action')[0].getBoundingClientRect();
        const header = $card.closest('.messaging-history').find('.messaging-history__header')[0].getBoundingClientRect();
        const card = $card[0].getBoundingClientRect();

        expect(card.top).to.be.at.least(header.bottom);
        expect(card.bottom).to.be.at.most(viewport.bottom);
      });

    cy
      .get('.messaging-history__day .js-date-button')
      .last()
      .click();

    cy
      .contains('.js-picklist-item', 'The very beginning')
      .click();

    cy
      .wait('@routeOlderMessages')
      .its('response.statusCode')
      .should('eq', 400);

    cy
      .get('.messaging-history')
      .should('contain', 'Earlier messages could not be loaded. Try again.')
      .find('.messaging-card')
      .should('have.length', 25)
      .then(() => {
        olderFails = false;
      });

    cy
      .get('.messaging-history__day .js-date-button')
      .last()
      .click();

    cy
      .contains('.js-picklist-item', 'The very beginning')
      .click();

    cy
      .get('.messaging-history', { timeout: 1000 })
      .should('not.contain', 'Earlier messages could not be loaded.')
      .find('.js-older', { timeout: 1000 })
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Sent while jumping');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click();

    cy
      .wait('@routePostMessage')
      .then(() => releaseOlder());

    cy
      .wait('@routeOlderMessages');

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 31);

    cy
      .contains('.messaging-card', 'Sent while jumping')
      .should('contain', 'Sending…')
      .then(() => {
        markSent(_.last(texts));
      });

    sendTextWs('StateChanged', () => _.last(texts));

    cy
      .contains('.messaging-card', 'Sent while jumping')
      .should('not.contain', 'Sending…');

    cy
      .contains('.messaging-history__day', getDateLabel(texts[0].attributes.created_at))
      .should($day => {
        const header = $day.closest('.messaging-history').find('.messaging-history__header')[0];
        expect($day[0].getBoundingClientRect().top).to.be.closeTo(header.getBoundingClientRect().bottom, 1);
      });

    cy
      .get('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(texts[0].attributes.created_at));

    // Cypress's scroll before the click changes the current day, which rerenders the button and closes its menu.
    cy
      .get('.messaging-history__header-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^20$/)
      .click();

    cy
      .contains('.messaging-history__day', getDateLabel(texts[19].attributes.created_at))
      .should($day => {
        const header = $day.closest('.messaging-history').find('.messaging-history__header')[0];
        expect($day[0].getBoundingClientRect().top).to.be.closeTo(header.getBoundingClientRect().bottom, 1);
      });

    cy
      .get('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(texts[19].attributes.created_at));

    cy
      .get('@routeOlderMessages.all')
      .should('have.length', 2);
  });

  specify('keeps the empty history when the last message is deleted with the calendar open', function() {
    const text = getText({ time: '2026-11-30T15:00:00Z', body: 'Last remaining text', action: testAction });

    routeOrganizationMessaging(true);
    routeMessageAction([text]);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history__header-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('be.visible');

    sendTextWs('ResourceDeleted', text);

    cy
      .get('.messaging-history')
      .should('contain', 'No messages yet.');

    cy
      .get('.patient-interactions__calendar-modal .datepicker__days a')
      .contains(/^20$/)
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .should('not.exist');

    cy
      .get('.messaging-history')
      .should('contain', 'No messages yet.');
  });

  specify('jumping to a date after a failed scheduled text', function() {
    const texts = _.times(30, index => getText({
      time: `2026-11-${ String(index + 1).padStart(2, '0') }T15:00:00Z`,
      body: `Text ${ index + 1 }`,
      action: testAction,
    }));
    // The server lists it with the newest texts, but it shows before all of them.
    const failed = getText({ status: 'scheduled', time: '2026-10-15T15:00:00Z', body: 'Failed before sending', action: testAction });
    failed.attributes.status = 'failed';
    texts.push(failed);

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 25)
      .first()
      .should('contain', 'Failed before sending');

    // Bring November messages into view before opening the sticky date control.
    cy
      .contains('.messaging-card', 'Text 30')
      .scrollIntoView();

    cy
      .get('.messaging-history__header-date .js-date-button')
      .click({ scrollBehavior: false });

    cy
      .contains('.js-picklist-item', 'Jump to a specific date')
      .click();

    cy
      .get('.patient-interactions__calendar-modal')
      .within(() => {
        cy
          .get('.datepicker__nav > span')
          .should('have.text', 'Nov 2026');

        cy
          .contains('.datepicker__days a', /^3$/)
          .click();
      });

    cy
      .contains('.messaging-history__day', getDateLabel(texts[2].attributes.created_at))
      .should('contain', 'Text 3');

    cy
      .get('.messaging-history__header-date .js-date-label')
      .should('have.text', getDateLabel(texts[2].attributes.created_at));
  });

  specify('opening a section from the flow page', function() {
    const sectionAction = getAction({
      attributes: { name: 'Text follow-up', tags: ['message'] },
      meta: { messages: { total: 30, latest: 'Text 30' } },
      relationships: {
        patient: getRelationship(testPatient),
        flow: getRelationship(testFlow),
        state: getRelationship(stateTodo),
        files: getRelationship([getFile()]),
        comments: getRelationship([getComment()]),
      },
    });
    const texts = _.times(30, index => getText({ time: getDayTs(30 - index, 9), body: `Text ${ index + 1 }`, action: sectionAction }));
    let releaseMessages;

    function releaseHeldMessages() {
      cy
        .wrap(null)
        .should(() => {
          expect(releaseMessages).to.be.a('function');
        })
        .then(() => {
          releaseMessages();
          releaseMessages = null;
        });
    }

    function assertScrollKept(section) {
      cy
        .get(section)
        .should('be.focused')
        .closest('.patient-action')
        .then($viewport => {
          const scrollTop = $viewport[0].scrollTop;

          releaseHeldMessages();

          cy
            .get('.messaging-history .messaging-card')
            .should('have.length', 25);

          cy
            .wrap($viewport)
            .should($el => {
              expect($el[0].scrollTop).to.equal(scrollTop);
            });
        });
    }

    routeOrganizationMessaging(true);
    routeMessageAction(texts, sectionAction);

    cy
      .routeFlowActions(fx => {
        fx.data = [sectionAction];

        return fx;
      })
      .intercept('GET', '/api/patients/*/messages*', () => {
        return new Cypress.Promise(resolve => {
          releaseMessages = resolve;
        });
      });

    cy
      .visit(`/flow/${ testFlow.id }`)
      .wait('@routeFlowActions');

    cy
      .get('.patient-flow__action-item .js-attachments')
      .click()
      .wait('@routeAction');

    assertScrollKept('[data-attachments-region]');

    cy
      .go('back')
      .wait('@routeFlowActions');

    cy
      .get('.patient-flow__action-item .js-comments')
      .click()
      .wait('@routeAction');

    assertScrollKept('[data-activity-region]');

    cy
      .go('back')
      .wait('@routeFlowActions');

    cy
      .get('.patient-flow__action-item .js-messages')
      .click()
      .wait('@routeAction');

    releaseHeldMessages();

    cy
      .get('[data-messages-region]')
      .should('be.focused')
      .find('.messaging-card')
      .should('have.length', 25)
      .last()
      .should('contain', 'Text 30')
      .and($card => {
        const viewport = $card.closest('.patient-action')[0].getBoundingClientRect();
        const composer = $card.closest('.messaging-history').find('.messaging-composer')[0].getBoundingClientRect();

        expect($card[0].getBoundingClientRect().top).to.be.at.least(viewport.top);
        expect(composer.bottom).to.be.at.most(viewport.bottom + 1);
      });
  });

  specify('opening a text from Interactions', function() {
    const texts = _.times(40, index => getText({ time: getDayTs(40 - index, 9), body: `Text ${ index + 1 }`, action: testAction }));
    const oldText = texts[2];
    const nearText = texts[11];
    const recentText = texts[38];
    const groupedText = getText({ time: getDayTs(2, 9, 1), body: 'Grouped follow-up', action: testAction });
    const replyText = getText({ direction: 'inbound', time: getDayTs(2, 9, 2), body: 'Same-day reply' });
    const deletedText = getText({ time: getDayTs(20, 10), body: 'Deleted text', action: testAction });
    const linked = [oldText, nearText, recentText, deletedText];
    const rows = _.map(linked, text => getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: text.attributes.created_at, expected_at: null, metadata: { message_id: text.id } },
      relationships: { action: getRelationship(testAction), flow: getRelationship(), message: getRelationship(text) },
    }));
    let olderFails = false;
    let olderRequests = 0;
    const messageQueries = [];

    texts.splice(39, 0, groupedText, replyText);

    function assertSelected(body) {
      cy
        .contains('.messaging-history .messaging-card', body)
        .should('have.class', 'messaging-card--selected')
        .and('be.focused')
        .and($card => {
          const viewport = $card.closest('.patient-action')[0].getBoundingClientRect();
          const header = $card.closest('.messaging-history').find('.messaging-history__header')[0].getBoundingClientRect();
          const card = $card[0].getBoundingClientRect();

          expect(card.top).to.be.at.least(header.bottom);
          expect(card.bottom).to.be.at.most(viewport.bottom);
        });
    }

    function openFromInteractions(body) {
      cy
        .contains('.messaging-card', body)
        .find('.js-work')
        .click()
        .wait('@routeAction');
    }

    routeOrganizationMessaging(true);
    routeMessageAction(texts, testAction, textsOn, rows);

    cy
      .routePatientInteractions(fx => {
        fx.data = rows;
        fx.included = [...linked, testAction];

        return fx;
      })
      .intercept('GET', '/api/patients/*/messages*', req => {
        messageQueries.push(decodeURIComponent(new URL(req.url).search));
        if (!isOlderMessagesRequest(req)) return;
        olderRequests += 1;
        req.alias = 'routeOlderMessages';
        if (olderFails) req.reply({ forceNetworkError: true });
      });

    cy
      .visit(`/patient/${ testPatient.id }/interactions`)
      .wait('@routePatientInteractions');

    // The page around Text 12 reaches the newest texts, so no older page is needed.
    openFromInteractions('Text 12');

    cy
      .get('.messaging-history')
      .should(() => {
        expect(messageQueries).to.include(`?include=actions,author&page[at]=${ nearText.id }&page[limit]=25`);
      });

    assertSelected('Text 12');

    cy
      .contains('.messaging-history .messaging-card__body', /^Text 1$/)
      .should(() => {
        expect(olderRequests).to.equal(0);
      });

    cy
      .go('back')
      .wait('@routePatientInteractions');

    // The page around Text 3 is older than the newest texts; an older page fills the gap.
    openFromInteractions('Text 3');

    cy
      .get('.messaging-history')
      .should(() => {
        expect(messageQueries).to.include(`?include=actions,author&page[at]=${ oldText.id }&page[limit]=25`);
      });

    assertSelected('Text 3');

    cy
      .contains('.messaging-history .messaging-card__body', /^Text 1$/)
      .should(() => {
        expect(olderRequests).to.equal(1);
      });

    cy
      .go('back')
      .wait('@routePatientInteractions');

    openFromInteractions('Text 39');

    assertSelected('Text 39');

    cy
      .contains('.messaging-history .messaging-card', 'Grouped follow-up')
      .should('have.class', 'messaging-card--continuation')
      .and('have.class', 'messaging-card--selected');

    cy
      .contains('.messaging-history .messaging-card', 'Same-day reply')
      .should('not.have.class', 'messaging-card--continuation')
      .and('not.have.class', 'messaging-card--selected');

    cy
      .go('back')
      .wait('@routePatientInteractions');

    openFromInteractions('Deleted text');

    cy
      .get('.messaging-history .messaging-card')
      .last()
      .should('contain', 'Text 40')
      .and($card => {
        const viewport = $card.closest('.patient-action')[0].getBoundingClientRect();
        const composer = $card.closest('.messaging-history').find('.messaging-composer')[0].getBoundingClientRect();

        expect($card[0].getBoundingClientRect().top).to.be.at.least(viewport.top);
        expect(composer.bottom).to.be.at.most(viewport.bottom + 1);
      });

    cy
      .go('back')
      .wait('@routePatientInteractions')
      .then(() => {
        olderFails = true;
      });

    // Instant scrolling lets the next check see the final position, not the start of a smooth scroll.
    cy
      .window()
      .then(win => {
        const nativeMatchMedia = win.matchMedia.bind(win);

        cy.stub(win, 'matchMedia').callsFake(query => {
          if (query === '(prefers-reduced-motion: reduce)') return { matches: true };

          return nativeMatchMedia(query);
        });
      });

    openFromInteractions('Text 3');

    cy
      .wait('@routeOlderMessages');

    cy
      .get('[data-messages-region]')
      .should('contain', 'Earlier messages could not be loaded. Try again.')
      .and('be.focused')
      .and($region => {
        const actionHeader = $region.closest('.patient-action').find('.patient-action__header')[0].getBoundingClientRect();
        expect($region[0].getBoundingClientRect().top).to.be.closeTo(actionHeader.bottom, 1);
      });
  });

  specify('live updates', function() {
    const oldest = getText({ time: getDayTs(20, 9), body: 'Oldest text', action: testAction });
    const fillers = _.times(22, index => getText({ time: getDayTs(10, 8, index), body: `Filler ${ index + 1 }`, action: testAction }));
    const sent = getText({ time: getDayTs(1, 9), body: 'See you Tuesday.', action: testAction });
    const mistake = getText({ time: getDayTs(1, 10), body: 'Wrong patient, sorry.', action: testAction });
    const scheduled = getText({ status: 'scheduled', time: '2099-11-20T15:00:00Z', body: 'Monthly check-in', action: testAction });
    const firstReply = getText({ direction: 'inbound', time: getDayTs(0, 0, 2), body: 'Is Tuesday at 2 ok?' });
    const secondReply = getText({ direction: 'inbound', time: getDayTs(0, 0, 3), body: 'Or Wednesday?' });
    const thirdReply = getText({ direction: 'inbound', time: getDayTs(0, 0, 4), body: 'Thursday works too.' });
    const lastReply = getText({ direction: 'inbound', time: dayjs().add(1, 'minute').format(), body: 'Great, thanks!' });
    const lostReply = getText({ direction: 'inbound', time: dayjs().add(2, 'minute').format(), body: 'Are you there?' });
    const nextReply = getText({ direction: 'inbound', time: dayjs().add(3, 'minute').format(), body: 'Hello?' });
    const otherPatient = getPatient();
    const texts = [oldest, ...fillers, sent, mistake, scheduled];
    let newestRequests = 0;
    let newestFails = false;
    let holdNewest;
    let releaseNewest;
    let markHeld;
    const held = new Cypress.Promise(resolve => {
      markHeld = resolve;
    });
    let releaseSend;
    const send = new Cypress.Promise(resolve => {
      releaseSend = resolve;
    });
    let markSaved;
    const saved = new Cypress.Promise(resolve => {
      markSaved = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (!isNewestMessagesRequest(req)) return;
        newestRequests += 1;

        if (newestRequests === 2) req.alias = 'routeAttachedMessages';
        if (newestRequests === 3) req.alias = 'routeMovedMessages';

        if (newestFails) {
          req.alias = 'routeNewestMessagesError';
          req.reply({ forceNetworkError: true });
          return;
        }

        if (!holdNewest) return;

        // The response holds the texts saved when the request arrived.
        const data = getMessagePage(texts, getQuery(req));
        markHeld();
        return holdNewest.then(() => {
          req.reply({ body: { data, included: [] } });
        });
      });

    cy
      .intercept('POST', `/api/actions/${ testAction.id }/messages`, req => {
        // The server saves the text before it responds.
        const text = getSavedText(req.body.data, testAction);
        texts.push(text);
        markSaved();
        return send.then(() => {
          req.reply({ statusCode: 201, body: { data: text } });
        });
      });

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .find('.js-older')
      .click();

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should('have.length', 26)
      .first()
      .should('contain', 'Oldest text');

    cy
      .contains('.messaging-card', 'Wrong patient, sorry.')
      .should('have.class', 'messaging-card--continuation');

    // Each update is saved on the server first, so a load it starts returns it.
    cy
      .then(() => {
        sent.attributes.status = 'failed';
        sent.attributes.failed_at = getDayTs(0, 0, 1);
      });

    sendTextWs('StateChanged', sent);

    cy
      .contains('.messaging-card', 'Wrong patient, sorry.')
      .should('not.have.class', 'messaging-card--continuation');

    cy
      .contains('.messaging-card', 'See you Tuesday.')
      .find('.messaging-card__error')
      .should('have.text', 'Not delivered to (615) 555-0190.');

    cy
      .contains('.messaging-card', 'Monthly check-in')
      .should('have.class', 'messaging-card--scheduled');

    cy
      .then(() => {
        _.extend(scheduled.attributes, { status: 'sent', phone: '+16155550190', created_at: getDayTs(0, 0, 1), send_at: null });
      });

    sendTextWs('StateChanged', scheduled);

    cy
      .contains('.messaging-card', 'Monthly check-in')
      .should('not.have.class', 'messaging-card--scheduled')
      .and('not.contain', 'Scheduled');

    cy
      .get('.messaging-history__day')
      .last()
      .should('contain', getDateLabel(getDayTs(0, 0, 1)))
      .and('contain', 'Monthly check-in');

    cy
      .get('.messaging-history')
      .should('not.contain', getDateLabel('2099-11-20T15:00:00Z'))
      .then(() => {
        scheduled.relationships.actions = getRelationship([testAction, otherAction]);
      });

    sendTextWs('MetadataUpdated', scheduled, { action: otherAction });

    cy.wait('@routeAttachedMessages');

    cy
      .contains('.messaging-card', 'Monthly check-in')
      .find('.js-work')
      .should('not.exist')
      .then(() => {
        scheduled.relationships.actions = getRelationship([otherAction]);
      });

    sendTextWs('MetadataUpdated', scheduled, { action: testAction });

    cy
      .contains('.messaging-card', 'Monthly check-in')
      .find('.js-work .messaging-card__link-text')
      .should('have.text', 'Message Nov 1');

    cy
      .get('.messaging-history')
      .should(() => {
        expect(newestRequests).to.equal(3);
      });

    // The moved text's load returns the texts saved before the delete; let it land first.
    cy
      .wait('@routeMovedMessages')
      .then(() => {
        texts.splice(texts.indexOf(mistake), 1);
      });

    sendTextWs('ResourceDeleted', mistake);

    cy
      .get('.messaging-history')
      .should('not.contain', 'Wrong patient, sorry.')
      .and('contain', 'Oldest text')
      .find('.messaging-card')
      .should('have.length', 25)
      .then(() => {
        texts.push(firstReply);
      });

    // Another patient's texts and interaction frames don't load texts; the request count below checks it.
    sendTextWs('ResourceCreated', getText({ direction: 'inbound' }), { patient: otherPatient });

    cy
      .sendWs({
        category: 'ResourceCreated',
        resource: { type: 'interactions', id: firstReply.id },
        payload: { patient: { type: 'patients', id: testPatient.id }, attributes: { channel: 'message', direction: 'inbound' } },
      });

    sendTextWs('ResourceCreated', firstReply);

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should($cards => {
        expect($cards).to.have.length(26);
        expect($cards.last()).to.contain('Is Tuesday at 2 ok?');
      })
      .then(() => {
        texts.push(secondReply);
        holdNewest = new Cypress.Promise(resolve => {
          releaseNewest = resolve;
        });
      });

    sendTextWs('ResourceCreated', secondReply);

    cy
      .then(() => held)
      .then(() => {
        texts.push(thirdReply);
        texts.splice(texts.indexOf(sent), 1);
        texts.splice(texts.indexOf(secondReply), 1);
      });

    // These arrive while the held load is open; one more load follows it.
    sendTextWs('ResourceCreated', thirdReply);

    sendTextWs('ResourceDeleted', sent);

    sendTextWs('ResourceDeleted', secondReply);

    cy
      .then(() => {
        holdNewest = null;
        releaseNewest();
      });

    cy
      .get('.messaging-history .messaging-card')
      .last()
      .should('contain', 'Thursday works too.')
      .and('have.class', 'messaging-card--continuation');

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 26);

    cy
      .contains('.messaging-card', 'Is Tuesday at 2 ok?')
      .should('have.class', 'messaging-card--continues');

    cy
      .get('.messaging-history')
      .should('not.contain', 'Or Wednesday?')
      .and('contain', 'Oldest text')
      .and('not.contain', 'Wrong patient, sorry.')
      .and('not.contain', 'See you Tuesday.')
      .then(() => {
        // The first visit, the moved text, the first reply, the held load, and the load after it.
        expect(newestRequests).to.equal(6);
      });

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .type('Tuesday at 2 works.');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .click();

    cy
      .then(() => saved)
      .then(() => {
        texts.push(lastReply);
      });

    sendTextWs('ResourceCreated', lastReply);

    cy
      .contains('.messaging-card', 'Tuesday at 2 works.')
      .should('contain', 'Sending…')
      .then(() => {
        markSent(_.find(texts, text => text.attributes.body === 'Tuesday at 2 works.'));
      });

    // The job queue can send the text before the POST responds.
    sendTextWs('StateChanged', () => _.find(texts, text => text.attributes.body === 'Tuesday at 2 works.'));

    cy
      .then(() => releaseSend());

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should($cards => {
        expect($cards).to.have.length(28);
        expect($cards.last()).to.contain('Great, thanks!');
      });

    cy
      .get('.messaging-history')
      .find('.messaging-card:contains("Tuesday at 2 works.")')
      .should('have.length', 1);

    cy
      .contains('.messaging-card', 'Tuesday at 2 works.')
      .should('not.contain', 'Sending…')
      .then(() => {
        newestFails = true;
        texts.push(lostReply);
      });

    sendTextWs('ResourceCreated', lostReply);

    cy
      .wait('@routeNewestMessagesError')
      .then(() => {
        newestFails = false;
        texts.push(nextReply);
      });

    sendTextWs('ResourceCreated', nextReply);

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should($cards => {
        expect($cards).to.have.length(30);
        expect($cards.last()).to.contain('Hello?');
      })
      .then(() => {
        texts.splice(texts.indexOf(oldest), 1);
      });

    // A deleted text older than the newest page leaves too.
    sendTextWs('ResourceDeleted', oldest);

    cy
      .get('.messaging-history')
      .should('not.contain', 'Oldest text')
      .find('.messaging-card')
      .should('have.length', 29);
  });

  specify('leaving while new messages load', function() {
    const reply = getText({ direction: 'inbound', time: getDayTs(0, 0, 1), body: 'Running late' });
    const texts = [];
    let releaseNewest;
    const newest = new Cypress.Promise(resolve => {
      releaseNewest = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .should('contain', 'No messages yet.');

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (!isNewestMessagesRequest(req)) return;
        return newest.then(() => {
          req.reply({ body: { data: [reply], included: [] } });
        });
      })
      .as('routeNewestMessages');

    sendTextWs('ResourceCreated', reply);

    cy
      .get('.patient__context-trail')
      .contains('Omar Porter')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/workflow`)
      .then(() => releaseNewest());

    cy
      .wait('@routeNewestMessages')
      .then(() => {
        texts.push(reply);
      });

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .find('.messaging-card')
      .should('have.length', 1)
      .and('contain', 'Running late');
  });

  specify('leaving while earlier messages load', function() {
    const texts = _.times(30, index => getText({
      time: `2026-11-${ String(index + 1).padStart(2, '0') }T15:00:00Z`,
      body: `Text ${ index + 1 }`,
      action: testAction,
    }));

    let releaseOlderMessages;
    const olderMessages = new Cypress.Promise(resolve => {
      releaseOlderMessages = resolve;
    });

    routeOrganizationMessaging(true);
    routeMessageAction(texts);

    cy
      .intercept('GET', '/api/patients/*/messages*', req => {
        if (!isOlderMessagesRequest(req)) return;
        return olderMessages.then(() => {
          req.reply({ body: { data: [], included: [] } });
        });
      })
      .as('routeOlderMessages');

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history .js-older')
      .click()
      .should('be.disabled');

    cy
      .get('.patient__context-trail')
      .contains('Omar Porter')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/workflow`)
      .then(() => releaseOlderMessages());

    cy
      .wait('@routeOlderMessages');

    cy
      .get('.messaging-history')
      .should('not.exist');

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .get('.messaging-history .messaging-card')
      .should('have.length', 25);

    cy
      .get('.messaging-history')
      .should('not.contain', 'Earlier messages could not be loaded.');

    cy
      .get('.messaging-history')
      .find('.js-older')
      .should('be.visible')
      .and('not.be.disabled');
  });

  specify('no messages and load error', function() {
    const call = getInteraction({
      attributes: { channel: 'voice', direction: 'outbound', occurred_at: '2026-11-10T16:00:00Z', expected_at: null, metadata: { note: 'Called the patient' } },
      relationships: { action: getRelationship(testAction), flow: getRelationship() },
    });

    routeOrganizationMessaging(true);
    routeMessageAction([], testAction, optedOut, [call]);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .should('contain', 'No messages yet.')
      .find('.js-older')
      .should('not.exist');

    cy
      .get('.messaging-history')
      .find('.js-beginning')
      .should('not.exist');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Omar opted out of texts.');

    cy
      .get('.messaging-composer')
      .find('.js-send')
      .should('be.disabled');

    cy
      .get('.messaging-composer')
      .should('not.contain', 'To Omar Porter');

    routeMessageAction([], testAction, textsOff, [call]);

    cy
      .reload()
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Texting Omar is turned off.');

    routeMessageAction([], testAction, [], [call]);

    cy
      .reload()
      .wait('@routeAction');

    cy
      .get('.messaging-composer')
      .find('.js-input')
      .should('be.disabled')
      .and('have.attr', 'placeholder', 'Omar has no texting number.');

    cy
      .get('.messaging-history__header')
      .find('.js-interactions')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/interactions`);

    cy
      .go('back')
      .wait('@routeAction');

    cy
      .intercept('GET', '/api/patients/*/messages*', { forceNetworkError: true });

    cy
      .reload()
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .should('contain', 'Messages could not be loaded.');

    cy
      .get('.patient-action__activity')
      .should('contain', 'Called the patient');
  });

  specify('messaging off and untagged actions', function() {
    const text = getText({ body: 'Texts stay in history', action: testAction });
    const regularAction = getAction({
      attributes: { name: 'Call patient', details: _.times(15, index => `Call note ${ index + 1 }`).join('\n') },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });
    const regularText = getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: '2026-11-10T15:00:00Z', expected_at: null, metadata: { message: 'Regular action text' } },
      relationships: { action: getRelationship(regularAction), flow: getRelationship() },
    });

    const renameActivity = getActivity({
      event_type: 'ActionNameUpdated',
      source: 'system',
      value: 'Message Mar 3 - Urgent',
      previous: 'Message Mar 3',
      reason: 'Urgent keyword match: "infected"',
    });

    routeMessageAction([text]);

    cy
      .routeActionActivity(fx => {
        fx.data = [renameActivity];

        return fx;
      });

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .should('contain', 'Texts stay in history');

    cy
      .get('.patient-action__activity')
      .should('not.contain', 'Texts stay in history')
      .and('contain', 'Action name updated from Message Mar 3 to Message Mar 3 - Urgent due to Urgent keyword match: "infected"');

    cy
      .get('.patient-action__title')
      .find('.js-messages')
      .should('be.visible');

    cy
      .get('.messaging-composer')
      .should('not.exist');

    routeOrganizationMessaging(true);
    routeMessageAction([text]);

    cy
      .routeWorkspaces(fx => {
        fx.data[0].attributes.settings = { messaging_enabled: false };

        return fx;
      });

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.messaging-history')
      .should('contain', 'Texts stay in history');

    cy
      .get('.messaging-composer')
      .should('not.exist');

    routeOrganizationMessaging(true);
    const linkedMessage = getMessage({ attributes: { direction: 'outbound', status: 'sent', body: 'Linked activity text', phone: '+16155550190' } });
    const linkedText = getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: '2026-11-10T16:00:00Z', expected_at: null, metadata: { message_id: linkedMessage.id } },
      relationships: { action: getRelationship(regularAction), flow: getRelationship(), message: getRelationship(linkedMessage) },
    });
    // A scheduled text's interaction is expected at its send time.
    const scheduledMessage = getText({ status: 'scheduled', time: '2099-11-20T15:00:00Z', body: 'Scheduled activity text' });
    const scheduledText = getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: null, expected_at: scheduledMessage.attributes.send_at, metadata: { message_id: scheduledMessage.id } },
      relationships: { action: getRelationship(regularAction), flow: getRelationship(), message: getRelationship(scheduledMessage) },
    });
    // Activity shows no "Sending…": a text past its send time shows the plain time.
    const dueMessage = getText({ status: 'scheduled', time: '2026-11-10T17:00:00Z', body: 'Due activity text' });
    const dueText = getInteraction({
      attributes: { channel: 'message', direction: 'outbound', occurred_at: null, expected_at: dueMessage.attributes.send_at, metadata: { message_id: dueMessage.id } },
      relationships: { action: getRelationship(regularAction), flow: getRelationship(), message: getRelationship(dueMessage) },
    });

    routeMessageAction([], regularAction, textsOn, [regularText, linkedText]);

    cy
      .routePatientInteractions(fx => {
        fx.data = [regularText, linkedText, scheduledText, dueText];
        fx.included = [linkedMessage, scheduledMessage, dueMessage];

        return fx;
      });

    cy
      .routeWorkspaces();

    cy
      .routeActionActivity(fx => {
        fx.data = [renameActivity];

        return fx;
      });

    cy
      .visit(`/patient/${ testPatient.id }/action/${ regularAction.id }`)
      .wait('@routeAction');

    cy
      .get('.patient-action__activity')
      .should('contain', 'Regular action text')
      .and('contain', 'Linked activity text')
      .and('contain', 'Action name updated from Message Mar 3 to Message Mar 3 - Urgent')
      .and('not.contain', 'due to');

    cy
      .get('.patient-action__activity')
      .contains('.patient-interactions__item', 'Scheduled activity text')
      .should('have.class', 'patient-interactions__item--scheduled')
      .find('.patient-interactions__time')
      .should('contain', `Scheduled ${ formatDate(scheduledMessage.attributes.send_at, 'AT_TIME') }`);

    cy
      .get('.patient-action__activity')
      .contains('.patient-interactions__item', 'Linked activity text')
      .should('not.have.class', 'patient-interactions__item--scheduled')
      .find('.patient-interactions__time')
      .should('not.contain', 'Scheduled');

    cy
      .get('.patient-action__activity')
      .contains('.patient-interactions__item', 'Due activity text')
      .should('not.have.class', 'patient-interactions__item--scheduled')
      .find('.patient-interactions__time')
      .should('contain', formatDate(dueMessage.attributes.send_at, 'AT_TIME'))
      .and('not.contain', 'Scheduled')
      .and('not.contain', 'Sending…');

    cy
      .get('.messaging-history')
      .should('not.exist');

    cy
      .get('.patient-action__title')
      .find('.js-messages')
      .should('not.exist');

    cy
      .get('.patient-action')
      .scrollTo('bottom');

    cy
      .get('.patient-action__header')
      .should($header => {
        const viewportTop = $header.closest('.patient-action')[0].getBoundingClientRect().top;
        expect($header[0].getBoundingClientRect().top).to.be.below(viewportTop - 1);
      });
  });

  specify('message patient widget', function() {
    const today = dayjs().format('YYYY-MM-DD');
    const later = dayjs().add(3, 'day').format('YYYY-MM-DD');
    const urgentAction = getAction({
      attributes: { name: 'Message Mar 3 - Urgent', tags: ['message'], due_date: today, due_time: '14:15:00' },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });
    const earlyAction = getAction({
      attributes: { name: 'Message Feb 28', tags: ['message'], due_date: today, due_time: '09:30:00' },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateInProgress), flow: getRelationship() },
    });
    const laterAction = getAction({
      attributes: { name: 'Message Mar 1', tags: ['message'], due_date: later, due_time: '09:00:00' },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateInProgress), flow: getRelationship() },
    });
    const undatedAction = getAction({
      attributes: { name: 'Message Feb 20', tags: ['message'], due_date: null, due_time: null },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });
    const callAction = getAction({
      attributes: { name: 'Call Patient', tags: [] },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });
    const createdAction = getAction({
      attributes: { name: 'Message Patient', tags: ['message'], due_date: null, due_time: null },
      relationships: { patient: getRelationship(testPatient), state: getRelationship(stateTodo), flow: getRelationship() },
    });
    let releaseField;
    const field = new Cypress.Promise(resolve => {
      releaseField = resolve;
    });
    let releaseCreate;
    const create = new Cypress.Promise(resolve => {
      releaseCreate = resolve;
    });
    let createFails = true;

    routeOrganizationMessaging(true);
    routeMessageAction([]);

    cy
      .intercept('GET', '/api/patients/*/phones', req => {
        return field.then(() => {
          req.reply({ body: { data: textsOn, included: [] } });
        });
      })
      .routePatientActions(fx => {
        fx.data = [undatedAction, laterAction, callAction, urgentAction, earlyAction];
        fx.included = [testPatient];

        return fx;
      })
      .intercept('POST', '/api/actions', req => {
        if (createFails) {
          return create.then(() => {
            req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid' }] } });
          });
        }

        req.reply({ statusCode: 201, body: { data: createdAction } });
      })
      .as('routeCreateAction')
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__loading')
      .should('have.attr', 'role', 'status')
      .and('contain', 'Loading messaging details…')
      .then(() => releaseField());

    cy
      .wait('@routePatientActions')
      .then(({ request }) => {
        expect(new URL(request.url).searchParams.get('filter[states]')).to.equal(`${ stateTodo.id },${ stateInProgress.id }`);
      });

    cy
      .get('.message-patient')
      .find('.widgets__heading')
      .first()
      .should('have.text', 'Texting');

    cy
      .get('.message-patient__opt-in')
      .should('contain', '(615) 555-0190')
      .and('contain', 'Texts On');

    cy
      .get('.message-patient__actions')
      .find('.widgets__heading')
      .should('have.text', 'Open Message Actions');

    cy
      .get('.message-patient__action')
      .should('have.length', 4)
      .then($actions => {
        expect(_.map($actions, action => action.querySelector('.message-patient__action-name').textContent)).to.deep.equal([
          'Message Feb 28',
          'Message Mar 3 - Urgent',
          'Message Mar 1',
          'Message Feb 20',
        ]);
        expect(_.map($actions, action => action.querySelector('.message-patient__action-details').textContent)).to.deep.equal([
          'In Progress · 9:30 AM',
          'To Do · 2:15 PM',
          `In Progress · ${ dayjs(later).format('MMM D') }`,
          'To Do',
        ]);
      });

    cy
      .routeAction(fx => {
        fx.data = urgentAction;
        fx.included.push(testPatient);

        return fx;
      });

    cy
      .contains('.message-patient__action-link', 'Message Mar 3 - Urgent')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/action/${ urgentAction.id }`);

    cy
      .wait('@routeAction')
      .routeAction(fx => {
        fx.data = testAction;
        fx.included.push(testPatient);

        return fx;
      })
      .go('back')
      .wait('@routeAction');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled')
      .and('contain', 'New Message Action')
      .click();

    cy
      .get('.message-patient')
      .find('.js-message-patient', { timeout: 1000 })
      .should('be.disabled')
      .then(() => releaseCreate());

    cy
      .wait('@routeCreateAction')
      .then(({ request }) => {
        expect(request.body.data.relationships['program-action'].data.id).to.equal(messageProgramAction.id);
        expect(request.body.data.relationships.patient.data.id).to.equal(testPatient.id);
      });

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled')
      .then(() => {
        createFails = false;
      });

    cy
      .routeAction(fx => {
        fx.data = createdAction;
        fx.included.push(testPatient);

        return fx;
      })
      .intercept('PATCH', `/api/actions/${ createdAction.id }`, {
        statusCode: 204,
        body: {},
      })
      .as('routePatchAction');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .click();

    cy
      .location('pathname')
      .should('equal', `/one/patient/${ testPatient.id }/action/${ createdAction.id }`);

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.be.disabled');

    cy
      .get('.message-patient__action')
      .should('have.length', 5);

    cy
      .contains('.message-patient__action', 'Message Patient')
      .find('.message-patient__action-details')
      .should('have.text', 'To Do');

    cy
      .get('.patient-action')
      .find('[data-due-date-region]')
      .find('.due-component')
      .click();

    cy
      .get('.datepicker')
      .contains('Today')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .get('.message-patient__action-name')
      .should($names => {
        expect(_.map($names, name => name.textContent)).to.deep.equal([
          'Message Feb 28',
          'Message Mar 3 - Urgent',
          'Message Patient',
          'Message Mar 1',
          'Message Feb 20',
        ]);
      });

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('To Do')
      .click();

    cy
      .get('.picklist')
      .contains('In Progress')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .contains('.message-patient__action', 'Message Patient')
      .find('.message-patient__action-details')
      .should('have.text', `In Progress · ${ dayjs().format('MMM D') }`);

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('In Progress')
      .click();

    cy
      .get('.picklist')
      .find('.js-picklist-item')
      .contains('Done')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .get('.message-patient__action')
      .should('have.length', 4)
      .and('not.contain', 'Message Patient');

    let releaseLeftCreate;
    const leftCreate = new Cypress.Promise(resolve => {
      releaseLeftCreate = resolve;
    });

    cy
      .intercept('POST', '/api/actions', req => {
        return leftCreate.then(() => {
          req.reply({ statusCode: 400, body: { errors: [{ detail: 'Invalid' }] } });
        });
      })
      .as('routeLeftCreateAction')
      .routeActions()
      .routeFlows();

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .click();

    cy
      .get('[data-worklists-region] .app-nav__link')
      .first()
      .click();

    cy
      .get('.message-patient')
      .should('not.exist')
      .then(() => releaseLeftCreate());

    cy
      .wait('@routeLeftCreateAction');

    cy
      .location('pathname')
      .should('equal', '/one/worklist/owned-by');
  });

  specify('message patient widget opt-in states', function() {
    routeOrganizationMessaging(true);
    routeMessageAction([], testAction, optedOut);

    cy
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('contain', '(615) 555-0190')
      .find('.message-patient__opted-out')
      .should('have.text', 'Opted Out');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    cy
      .get('.message-patient')
      .find('.message-patient__actions')
      .should('not.exist');

    routeMessageAction([], testAction, textsOff);

    cy
      .reload()
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts Off')
      .find('.message-patient__phone')
      .should('not.exist');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    routeMessageAction([], testAction, []);

    cy
      .routePatientActions(fx => {
        fx.data = [testAction];
        fx.included = [testPatient];

        return fx;
      })
      .intercept('PATCH', `/api/actions/${ testAction.id }`, {
        statusCode: 204,
        body: {},
      })
      .as('routePatchAction')
      .reload()
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('have.text', 'No texting number');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('be.disabled');

    cy
      .get('.message-patient__action')
      .should('have.length', 1)
      .and('contain', 'Message Nov 10');

    cy
      .get('.patient-action')
      .find('[data-state-region]')
      .contains('To Do')
      .click();

    cy
      .get('.picklist')
      .find('.js-picklist-item')
      .contains('Done')
      .click();

    cy
      .wait('@routePatchAction');

    cy
      .get('.message-patient')
      .find('.message-patient__actions')
      .should('not.exist');
  });

  specify('message patient widget failed load', function() {
    routeOrganizationMessaging(true);
    routeMessageAction([]);

    cy
      .routeCurrentClinician(fx => {
        fx.data = getCurrentClinician({ relationships: { role: getRelationship(roleAdmin) } });

        return fx;
      })
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.exist');

    routeMessagePatientWidget({});

    cy
      .routeCurrentClinician()
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.exist');

    routeMessagePatientWidget();

    cy
      .intercept('GET', `/api/program-actions/${ messageProgramAction.id }`, { statusCode: 404, body: { errors: [{ title: 'Not Found' }] } })
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__opt-in')
      .should('contain', 'Texts On');

    cy
      .get('.message-patient')
      .find('.js-message-patient')
      .should('not.exist');

    cy
      .intercept('GET', '/api/patients/*/phones', { forceNetworkError: true })
      .visit(`/patient/${ testPatient.id }/action/${ testAction.id }`)
      .wait('@routeAction');

    cy
      .get('.message-patient__error')
      .should('have.text', 'Messaging details could not be loaded.');
  });
});
