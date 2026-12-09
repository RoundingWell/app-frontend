import dayjs from 'dayjs';
import { contains, isEmpty, pick, reject, some } from 'underscore';

import { getUrl } from 'js/base/fetch';
import BaseEntity from 'js/base/entity-service';

import { _Model, Model, Collection, compareMessages } from './entities/messages';

function getShown(collection) {
  return collection.reject(model => model.get('status') === 'drafted');
}

const Entity = BaseEntity.extend({
  Entity: { _Model, Model, Collection },
  radioRequests: {
    'messages:model': 'getModel',
    'messages:collection': 'getCollection',
    'fetch:messages:window:initial': 'fetchInitialWindow',
    'fetch:messages:window:older': 'fetchOlderWindow',
    'fetch:messages:window:toDate': 'fetchWindowToDate',
    'fetch:messages:window:at': 'fetchWindowAt',
  },
  fetchByPatient({ patientId, before, at, limit }, options) {
    const data = { include: 'actions,author' };
    const page = pick({ before, at, limit }, Boolean);
    if (!isEmpty(page)) data.page = page;
    const url = getUrl(`/api/patients/${ patientId }/messages`, data);

    return this.fetchCollection({ ...options, url });
  },
  async fetchInitialWindow(query, options) {
    const collection = await this.fetchByPatient(query, options);

    return {
      // The server lists scheduled texts after sent ones, even when their time is earlier.
      models: getShown(collection).sort(compareMessages),
      oldest: collection.last(),
      hasOlder: collection.length === query.limit,
    };
  },
  async fetchOlderWindow(query, window, options) {
    const collection = await this.fetchByPatient({ ...query, before: window.oldest.id }, options);
    const older = reject(getShown(collection), model => contains(window.models, model));

    return {
      models: [...older.reverse(), ...window.models],
      oldest: collection.last() || window.oldest,
      hasOlder: collection.length === query.limit,
    };
  },
  async fetchWindowToDate(query, window, date, options) {
    while (window.hasOlder) {
      options.signal.throwIfAborted();
      // The last text in server order, not the first shown: a failed scheduled text can show older than it.
      if (dayjs(window.oldest.getTimestamp()).format('YYYY-MM-DD') < date) break;
      window = await this.fetchOlderWindow(query, window, options);
    }

    return window;
  },
  // The page around the text is oldest first. Older pages fill the gap to it, so the window stays whole.
  async fetchWindowAt(query, window, messageId, options) {
    const around = await this.fetchByPatient({ ...query, at: messageId }, options);
    if (!around.get(messageId)) return window;

    const reaches = ({ models, oldest }) => some(around.models, model => model === oldest || contains(models, model));

    while (window.hasOlder && !reaches(window)) {
      options.signal.throwIfAborted();
      window = await this.fetchOlderWindow(query, window, options);
    }

    const older = reject(getShown(around), model => contains(window.models, model) || model === window.oldest);
    if (!older.length) return window;

    return { ...window, models: [...older, ...window.models], oldest: around.first() };
  },
});

export default new Entity();
