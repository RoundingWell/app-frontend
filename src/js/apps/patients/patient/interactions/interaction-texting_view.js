import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import './interaction-texting.scss';

const KEYS = { opted_out: 'optedOut', opted_in: 'optedIn', off: 'turnedOff', on: 'turnedOn' };

// A change to a number's texting shows as one line; it never groups with texts.
const InteractionTextingView = View.extend({
  tagName: 'li',
  className: 'patient-interactions-texting',
  template: hbs`
    <span class="patient-interactions-texting__marker" aria-hidden="true">{{far "paper-plane-top"}}</span>
    <p class="patient-interactions-texting__text">
      {{formatHTMLMessage (intlGet key) patient=patient clinician=clinician team=team phone=(formatPhoneNumber phone) source=source}}
      • <time datetime="{{ timestamp }}">{{formatDateTime timestamp "TIME"}}</time>
    </p>
  `,
  setGrouping() {},
  templateContext() {
    const { texting, phone_number: phone, source } = this.model.get('metadata');
    const patient = Radio.request('entities', 'patients:model', this.getOption('patientId'));
    const clinician = this.model.getClinician();
    // A clinician can have no team (null or the NIL team).
    const hasTeam = clinician?.hasTeam();

    return {
      key: `patients.patient.interactions.interactionTextingView.${ KEYS[texting] }${ source ? 'Imported' : '' }${ clinician && !hasTeam ? 'NoTeam' : '' }`,
      patient: `${ patient.get('first_name') } ${ patient.get('last_name') }`,
      clinician: clinician?.get('name'),
      team: hasTeam && clinician.getTeam().get('name'),
      phone,
      source,
      timestamp: this.model.getTimestamp(),
    };
  },
});

export default InteractionTextingView;
