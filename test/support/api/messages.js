import { v7 as uuid } from 'uuid';
import { filter, findIndex, identity, sortBy, some } from 'underscore';

import { getResource, getRelationship, mergeJsonApi } from 'helpers/json-api';

import fxMessages from 'fixtures/collections/messages.json';

const TYPE = 'messages';

export function getMessage(data = {}) {
  const resource = getResource({ ...fxMessages[0], id: uuid() }, TYPE, {
    patients: getRelationship([]),
    action: getRelationship(),
    author: getRelationship(),
  });

  return mergeJsonApi(resource, data);
}

// Same order as the server: sent and received texts by `created_at`, then scheduled texts by `send_at`, then drafts.
function getPosition({ attributes }) {
  if (attributes.status === 'drafted') return [2, Date.parse(attributes.created_at)];
  if (attributes.send_at) return [1, Date.parse(attributes.send_at)];

  return [0, Date.parse(attributes.created_at)];
}

export function getMessagePage(data, query) {
  const sorted = sortBy(sortBy(sortBy(data, 'id'), message => getPosition(message)[1]), message => getPosition(message)[0]).reverse();
  const before = query.get('page[before]');
  const at = query.get('page[at]');
  const limit = Number(query.get('page[limit]')) || 25;

  if (at) {
    const index = findIndex(sorted, { id: at });
    if (index === -1) return [];

    // The older half is the smaller one; the page is oldest first.
    const older = Math.floor(limit / 2);
    const newer = limit - older;

    return sorted.slice(Math.max(index - newer + 1, 0), index + 1 + older).reverse();
  }

  if (!before) return sorted.slice(0, limit);

  const index = findIndex(sorted, { id: before });
  if (index === -1) return [];

  return sorted.slice(index + 1, index + 1 + limit);
}

Cypress.Commands.add('routePatientMessages', (mutator = identity) => {
  const body = mutator({ data: [], included: [] });

  cy
    .intercept('GET', '/api/patients/*/messages*', request => {
      const patientId = new URL(request.url).pathname.split('/')[3];
      const data = filter(body.data, message => {
        const patients = message.relationships.patients.data;

        return !patients.length || some(patients, { id: patientId });
      });

      request.reply({ body: { ...body, data: getMessagePage(data, new URL(request.url).searchParams) } });
    })
    .as('routePatientMessages');
});
