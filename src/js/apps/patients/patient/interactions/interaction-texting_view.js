import { contains, has } from 'underscore';
import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import './interaction-texting.scss';

const DNC_VALUES = ['dnc_on', 'dnc_off'];
const KEYS = { opted_out: 'optedOut', opted_in: 'optedIn', off: 'turnedOff', on: 'turnedOn', dnc_on: 'dncOn', dnc_off: 'dncOff' };

export function hasTextingCopy(model) {
  return has(KEYS, model.get('metadata').texting);
}

function getKey({ texting, phone_number: phone, source }, clinician) {
  const parts = [KEYS[texting]];
  if (source) parts.push('Imported');
  if (texting === 'dnc_on' && !phone) parts.push('NoNumber');
  if (!clinician && contains(DNC_VALUES, texting)) parts.push('NoClinician');
  if (clinician && !clinician.hasTeam()) parts.push('NoTeam');
  return `patients.patient.interactions.interactionTextingView.${ parts.join('') }`;
}

function getNamedClinician(model) {
  const clinician = model.getClinician();
  return clinician?.get('name') ? clinician : undefined;
}

const InteractionTextingView = View.extend({
  tagName: 'li',
  className: 'patient-interactions-texting',
  template: hbs`
    <span class="patient-interactions-texting__marker" aria-hidden="true">{{far "mobile" classes="patient-interactions-texting__icon"}}</span>
    <p class="patient-interactions-texting__text">
      {{formatHTMLMessage (intlGet key) patient=patient clinician=clinician team=team phone=(formatPhoneNumber phone) source=source}}
      • <time datetime="{{ timestamp }}">{{formatDateTime timestamp "TIME"}}</time>
    </p>
  `,
  setGrouping() {},
  templateContext() {
    const metadata = this.model.get('metadata');
    const patient = Radio.request('entities', 'patients:model', this.getOption('patientId'));
    const clinician = getNamedClinician(this.model);

    return {
      key: getKey(metadata, clinician),
      patient: `${ patient.get('first_name') } ${ patient.get('last_name') }`,
      clinician: clinician?.get('name'),
      team: clinician?.hasTeam() && clinician.getTeam().get('name'),
      phone: metadata.phone_number,
      source: metadata.source,
      timestamp: this.model.getTimestamp(),
    };
  },
});

export default InteractionTextingView;
