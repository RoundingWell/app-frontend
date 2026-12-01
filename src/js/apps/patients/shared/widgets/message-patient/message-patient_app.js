import { Radio } from 'marionette';

import { addError } from 'js/datadog';

import App from 'js/base/app';

import { MessagePatientView, MessagePatientLoadingView, MessagePatientErrorView } from './message-patient_views';

export default App.extend({
  onBeforeStart() {
    this.showView(new MessagePatientLoadingView());
  },
  prepareStart({ patient }, { signal }) {
    const states = Radio.request('workspace', 'current').getStates().groupByDone().notDone.getFilterIds();

    return Promise.all([
      Radio.request('entities', 'fetch:patientFields:model', {
        _patient: patient.getResource(),
        name: 'messaging',
      }, { signal }),
      Radio.request('entities', 'fetch:actions:collection:byPatient', {
        patientId: patient.id,
        filter: { states },
      }, { signal }),
    ]);
  },
  onStart(app, { patient }, [messaging, actions]) {
    this.showView(new MessagePatientView({
      messaging: messaging.get('value'),
      collection: Radio.request('entities', 'actions:collection', actions.filter(action => action.canHaveMessages())),
      patientId: patient.id,
    }));
  },
  handleStartFailure(error) {
    this.showView(new MessagePatientErrorView());
    addError(error);

    return false;
  },
});
