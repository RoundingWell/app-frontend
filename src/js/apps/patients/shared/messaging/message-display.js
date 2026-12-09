import dayjs from 'dayjs';
import { isEqual, pluck } from 'underscore';
import { Radio } from 'marionette';

import i18n from 'js/i18n';

const intl = i18n.patients.shared.interactions.interactionItemView;
export const FAILURE_REASONS = {
  texts_off: intl.textsOff,
  opted_out: intl.optedOut,
  RECIPIENT_NOT_OPTED_IN: intl.optedOut,
  RECIPIENT_NOT_REACHABLE: intl.cantReceiveTexts,
};

export function getMessageSender(model, patient) {
  if (model.get('direction') === 'inbound') return `${ patient.get('first_name') } ${ patient.get('last_name') }`;

  return model.getAuthor()?.get('name') || Radio.request('bootstrap', 'organization').get('name');
}

export function getMessageFailure(model) {
  if (model.get('status') !== 'failed') return;

  // The text carries no reason; the Interactions page reads it from the interaction.
  return {};
}

// Automatic replies (BE `reason: auto_reply`) show muted and never group with other texts.
export function isAutoReply(model) {
  return model.get('reason') === 'auto_reply';
}

// A scheduled text whose time has come is being sent, such as a text sent now.
function isDue(model) {
  return model.get('status') === 'scheduled' && !dayjs(model.get('send_at')).isAfter(dayjs());
}

export function getSendStatus(model) {
  return model.get('send_status') || (isDue(model) ? 'sending' : undefined);
}

export function isScheduled(model) {
  return model.get('status') === 'scheduled' && !getSendStatus(model);
}

function getGroupKey(model, patient) {
  if (isScheduled(model) || isAutoReply(model)) return;

  return [model.get('direction'), getMessageSender(model, patient), pluck(model.get('_actions'), 'id').sort()];
}

export function canGroupMessages(left, right, patient) {
  if (!left || !right) return false;
  if (getSendStatus(left) === 'failed' || getMessageFailure(left)) return false;

  const key = getGroupKey(left, patient);

  return !!key && isEqual(key, getGroupKey(right, patient));
}
