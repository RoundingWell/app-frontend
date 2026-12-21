import { View } from 'marionette';

import 'scss/modules/buttons.scss';
import 'scss/modules/textarea-flex.scss';

import trim from 'js/utils/formatting/trim';

import ComposerTemplate from './composer.hbs';

import './composer.scss';

// Shows the texting in its state, a model with the status and the phone, which changes when the patient's phones change.
const ComposerView = View.extend({
  className: 'messaging-composer',
  template: ComposerTemplate,
  ui: {
    input: '.js-input',
    spacer: '.js-spacer',
    send: '.js-send',
  },
  triggers: {
    'input @ui.input': 'input',
    'click @ui.send': 'click:send',
  },
  modelEvents: {
    'change:body': 'onChangeBody',
  },
  stateEvents: {
    change: 'render',
  },
  // Without a phone, the box stays empty so the reason shows; a saved draft is kept for later.
  getBody() {
    return this.getState().get('phone') ? this.model.get('body') : '';
  },
  getPlaceholderKey() {
    if (this.getState().get('phone')) return 'placeholder';

    const status = this.getState().get('status');

    if (!status) return 'noTextingNumber';

    return status === 'opted_out' ? 'optedOut' : 'textsOff';
  },
  templateContext() {
    const patient = this.getOption('patient');

    return {
      patientName: `${ patient.get('first_name') } ${ patient.get('last_name') }`,
      firstName: patient.get('first_name'),
      phone: this.getState().get('phone'),
      placeholderKey: `patients.shared.messaging.composerView.${ this.getPlaceholderKey() }`,
      body: this.getBody(),
      canSend: !!trim(this.getBody()),
    };
  },
  onRender() {
    this.el.classList.toggle('messaging-composer--disabled', !this.getState().get('phone'));

    // Set in JS: the HTML parser drops a leading newline inside <textarea>.
    this.getUI('input')[0].value = this.getBody();
  },
  onInput() {
    this.model.set('body', this.getUI('input')[0].value);
  },
  onChangeBody(model, body) {
    // Skip when unchanged so typing doesn't move the cursor.
    if (this.getUI('input')[0].value !== body) this.getUI('input')[0].value = body;
    this.getUI('spacer')[0].textContent = `${ body } `;
    this.getUI('send')[0].disabled = !trim(body);
  },
  onClickSend() {
    const message = trim(this.model.get('body'));

    this.model.set('body', '');
    this.getUI('input')[0].focus();
    this.triggerMethod('send:message', message);
  },
});

export default ComposerView;
