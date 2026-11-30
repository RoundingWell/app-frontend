import { Radio } from 'marionette';

import RouteApp from 'js/base/route-app';

import ProgramsAllApp from 'js/apps/programs/programs-all/programs-all_app';
import ProgramApp from 'js/apps/programs/program/program_app';
import ProgramFlowApp from 'js/apps/programs/program/flow/flow_app';

export default RouteApp.extend({
  childApps: {
    programsAll: ProgramsAllApp,
    program: ProgramApp,
    programflow: ProgramFlowApp,
  },
  routes: {
    'programs': {
      name: 'programs:all',
      select: 'programsAll',
      restart: true,
      meta: {
        isList: true,
      },
    },
    'program/:programId': {
      mount: 'program',
    },
    'program-flow/:flowId': {
      mount: 'programflow',
    },
  },
  handleRouteError(error, match, { mount, phase }) {
    if (phase !== 'start') throw error;
    if (mount === 'programflow') {
      Radio.request('router', 'navigate:event', 'notFound', {}, { history: 'replace' });
      return;
    }
    Radio.request('app', 'show:unknownError', error?.response?.status);
  },
});
