import { Radio } from 'marionette';

import { addError } from 'js/datadog';

import App from 'js/base/app';

import watchTexting from 'js/apps/patients/shared/messaging/texting-updates';

import { MessagePatientView, MessagePatientLoadingView, MessagePatientErrorView } from './message-patient_views';

export default App.extend({
  viewEvents: {
    'click:messagePatient': 'onClickMessagePatient',
  },
  onBeforeStart() {
    this.showView(new MessagePatientLoadingView());
  },
  prepareStart({ patient, programActionId }, { signal }) {
    const states = Radio.request('workspace', 'current').getStates().groupByDone().notDone.getFilterIds();
    const canAddWork = Radio.request('bootstrap', 'currentUser').can('work:own');

    return Promise.all([
      Radio.request('entities', 'fetch:patientPhones:collection', patient.id, { signal }),
      Radio.request('entities', 'fetch:actions:collection:byPatient', {
        patientId: patient.id,
        filter: { states },
      }, { signal }),
      programActionId && canAddWork && Radio.request('entities', 'fetch:programActions:model', programActionId, { signal })
        .catch(error => {
          signal.throwIfAborted();
          addError(error);
        }),
    ]);
  },
  onStart(app, { patient }, [phones, actions, programAction]) {
    this.patient = patient;
    this.programAction = programAction;
    this.actions = Radio.request('entities', 'actions:collection', actions.filter(action => action.canHaveMessages()));

    const view = new MessagePatientView({
      messaging: phones.getTexting(),
      collection: this.actions,
      patientId: patient.id,
      canMessagePatient: !!programAction,
    });

    this.showView(view);

    this.stopTexting = watchTexting(patient.id, texting => view.setTexting(texting));
  },
  async onClickMessagePatient() {
    const action = this.programAction.createAction({ patient: this.patient });

    this.getView().setSaving(true);

    const isSaved = await action.saveAll().then(() => true, error => {
      addError(error);
      return false;
    });

    if (!this.isRunning()) return;

    this.getView().setSaving(false);

    if (!isSaved) return;

    this.actions.add(action);
    Radio.request('router', 'navigate:event', 'patient:action', {
      patientId: this.patient.id,
      actionId: action.id,
    });
  },
  onStop() {
    this.stopTexting?.();
    this.stopTexting = null;
  },
  handleStartFailure(error) {
    this.showView(new MessagePatientErrorView());
    addError(error);

    return false;
  },
});
