import hbs from 'handlebars-inline-precompile';
import { View } from 'marionette';

import MessagePatientApp from './message-patient_app';

export default View.extend({
  template: hbs`<div data-message-patient-region></div>`,
  regions: { messagePatient: '[data-message-patient-region]' },
  initialize() {
    this.messagePatientApp = new MessagePatientApp();
  },
  onRender() {
    this.messagePatientApp.stop();
    this.messagePatientApp.start({
      patient: this.model,
      programActionId: this.getOption('program_action_id'),
      region: this.getRegion('messagePatient'),
    }).catch(error => this.messagePatientApp.handleStartFailure(error));
  },
  onBeforeDestroy() {
    this.messagePatientApp.destroy();
  },
});
