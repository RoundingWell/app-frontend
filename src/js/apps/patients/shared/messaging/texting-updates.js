import { Radio } from 'marionette';

import { addError } from 'js/datadog';

// The patient frame the backend sends when a phone of the patient changes: a new number, texts turned on or off, or an opt-out or opt-in.
const PHONES_CHANGED = 'PhonesChanged';

// Calls onTexting with the patient's texting each time the patient's phones change, until the returned function is called.
// A failed load keeps the current texting. A load that ends after the stop still calls onTexting,
// so each owner gives it state that belongs to the current run only.
function watchTexting(patientId, onTexting) {
  const channel = Radio.channel('ws');
  let isLoading = false;
  let hasPending = false;
  let isStopped = false;

  // Phones requests are shared with other watchers rather than aborted, so a change during a load loads again after it.
  function loadTexting() {
    if (isLoading) {
      hasPending = true;
      return;
    }

    isLoading = true;
    hasPending = false;

    Radio.request('entities', 'fetch:patientPhones:collection', patientId)
      .then(phones => onTexting(phones.getTexting()))
      .catch(addError)
      .finally(() => {
        isLoading = false;
        if (hasPending && !isStopped) loadTexting();
      });
  }

  function onPatientFrame({ category, resource }) {
    if (category !== PHONES_CHANGED || resource.id !== patientId) return;

    loadTexting();
  }

  channel.on('message:patients', onPatientFrame);

  return () => {
    isStopped = true;
    channel.off('message:patients', onPatientFrame);
  };
}

export default watchTexting;
