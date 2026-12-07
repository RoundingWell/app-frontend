import BaseEntity from 'js/base/entity-service';
import { _Model, Model, Collection } from './entities/patient-phones';

const Entity = BaseEntity.extend({
  Entity: { _Model, Model, Collection },
  radioRequests: {
    'fetch:patientPhones:collection': 'fetchPatientPhones',
  },
  // The Messages app and the Message Patient widget load the same phones at once; share the request instead of aborting it.
  fetchPatientPhones(patientId, options) {
    const url = `/api/patients/${ patientId }/phones`;

    return this.fetchCollection({ abort: false, ...options, url });
  },
});

export default new Entity();
