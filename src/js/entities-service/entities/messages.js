import Store from 'backbone.store';
import dayjs from 'dayjs';
import { Radio } from 'marionette';

import BaseCollection from 'js/base/collection';
import BaseModel from 'js/base/model';

const TYPE = 'messages';
const WRITABLE_ATTRIBUTES = [
  'body',
  'status',
];

export function compareMessages(left, right) {
  const diff = dayjs(left.getTimestamp()).diff(right.getTimestamp());
  if (diff) return diff;
  if (left.isNew() !== right.isNew()) return left.isNew() ? -1 : 1;

  return String(left.id).localeCompare(String(right.id));
}

// On MetadataUpdated, `action` is the action that gained or lost the text, not the text's relationship.
function setFrame({ attributes, actions, author }) {
  this.set({ ...attributes, _actions: actions, _author: author });
}

const _Model = BaseModel.extend({
  writableAttributes: WRITABLE_ATTRIBUTES,
  type: TYPE,
  messages: {
    // Each frame carries the whole message.
    ResourceCreated: setFrame,
    StateChanged: setFrame,
    MetadataUpdated: setFrame,
    ResourceDeleted() {
      this.destroy({ isDeleted: true });
    },
  },
  // Only new texts are saved.
  urlRoot() {
    return `/api/actions/${ this.get('_actions')[0].id }/messages`;
  },
  // A text with a send time shows at it, a failed scheduled text too; any other text shows at its creation time.
  getTimestamp() {
    return this.get('send_at') || this.get('created_at');
  },
  getAuthor() {
    return this.getRelationship('_author');
  },
  getActions() {
    return Radio.request('entities', 'actions:collection', this.get('_actions'));
  },
});

const Model = Store(_Model, TYPE);
const Collection = BaseCollection.extend({
  model: Model,
});

export {
  _Model,
  Model,
  Collection,
};
