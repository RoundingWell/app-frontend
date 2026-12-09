import Store from 'backbone.store';
import BaseCollection from 'js/base/collection';
import BaseModel from 'js/base/model';

const TYPE = 'patient-phones';

const _Model = BaseModel.extend({
  type: TYPE,
});

const Model = Store(_Model, TYPE);
const Collection = BaseCollection.extend({
  model: Model,
  getTexting() {
    if (!this.length) return {};

    const phone = this.findWhere({ texting: 'on' });

    if (!phone) return { status: 'texts_off' };

    const status = phone.get('opt_out') ? 'opted_out' : 'texts_on';

    return { status, phone: phone.get('number') };
  },
});

export {
  _Model,
  Model,
  Collection,
};
