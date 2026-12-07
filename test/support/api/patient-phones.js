import _ from 'underscore';
import { v7 as uuid } from 'uuid';

import { getResource, mergeJsonApi } from 'helpers/json-api';

const TYPE = 'patient-phones';

export function getPatientPhone(data = {}) {
  const resource = getResource({
    id: uuid(),
    number: '+16155550190',
    status: 'preferred',
    texting: 'on',
    opt_out: null,
    opt_in: '2026-11-01T15:00:00Z',
  }, TYPE);

  return mergeJsonApi(resource, data);
}

Cypress.Commands.add('routePatientPhones', (mutator = _.identity) => {
  cy
    .intercept('GET', '/api/patients/**/phones', {
      body: mutator({ data: [getPatientPhone()], included: [] }),
    })
    .as('routePatientPhones');
});
