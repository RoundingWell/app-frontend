import Store from 'backbone.store';
import dayjs from 'dayjs';
import { contains, findKey, has, map, omit } from 'underscore';
import { Radio } from 'marionette';

import { addError } from 'js/datadog';

import BaseCollection from 'js/base/collection';
import BaseModel from 'js/base/model';

const TYPE = 'interactions';

export function compareInteractions(left, right) {
  return dayjs(left.getTimestamp()).diff(right.getTimestamp());
}

export function getInteractionAttributes(attributes) {
  const relationships = {};
  if (has(attributes, 'action_id')) relationships._action = attributes.action_id ? { id: attributes.action_id, type: 'patient-actions' } : null;
  if (has(attributes, 'flow_id')) relationships._flow = attributes.flow_id ? { id: attributes.flow_id, type: 'flows' } : null;
  return { ...omit(attributes, 'action_id', 'flow_id'), ...relationships };
}

// Evaluations still write the legacy `sms` channel; it shows as `message` until the backend cleanup.
export const TEXT_CHANNELS = ['message', 'sms'];

export const CHANNEL_GROUPS = {
  messages: [...TEXT_CHANNELS, 'email', 'mail', 'fax', 'portal'],
  calls: ['voice', 'voicemail', 'video'],
  appointments: ['appointment'],
  visits: ['visit'],
};

const _Model = BaseModel.extend({
  type: TYPE,
  messages: {
    MetadataUpdated({ attributes }) {
      this.set(getInteractionAttributes(attributes));
      const requests = [];
      if (attributes.action_id) requests.push(Radio.request('entities', 'fetch:actions:model', attributes.action_id, { abort: false }));
      if (attributes.flow_id) requests.push(Radio.request('entities', 'fetch:flows:model', attributes.flow_id, { abort: false }));
      if (requests.length) {
        // Responses enrich the Store; they never replace the current link IDs.
        Promise.all(map(requests, request => request.catch(addError)))
          .then(() => this.trigger('change', this)).catch(addError);
      }
    },
    InteractionScheduled({ attributes }) {
      this.set(attributes);
    },
    InteractionCompleted({ attributes }) {
      this.set(attributes);
    },
    InteractionCancelled({ attributes }) {
      this.set(attributes);
    },
    ResourceDeleted() {
      this.destroy({ isDeleted: true });
    },
  },
  getTimestamp() {
    return this.get('occurred_at') || this.get('expected_at');
  },
  hasDuration() {
    const duration = this.get('metadata')?.duration_minutes;
    const minutes = typeof duration === 'string' && duration.trim() ? Number(duration) : duration;
    return Number.isFinite(minutes) && minutes >= 0;
  },
  getAppointmentStatus() {
    const metadata = this.get('metadata');
    if (this.get('cancelled_at')) return 'cancelled';
    if (metadata?.status === 'cancelled') return;
    return metadata?.status;
  },
  getChannelGroup() {
    return findKey(CHANNEL_GROUPS, channels => contains(channels, this.get('channel')));
  },
  getAction() {
    return this.getRelationship('_action');
  },
  getFlow() {
    return this.getRelationship('_flow');
  },
  getMessage() {
    return this.getRelationship('_message');
  },
  getClinician() {
    return this.getRelationship('_clinician');
  },
  isTextingChange() {
    return this.get('channel') === 'message' && !!this.get('metadata')?.texting;
  },
});

const Model = Store(_Model, TYPE);
const Collection = BaseCollection.extend({ model: Model });

export { _Model, Model, Collection };
