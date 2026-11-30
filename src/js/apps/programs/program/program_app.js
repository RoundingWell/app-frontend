import { Radio } from 'marionette';

import { PROGRAM_BEHAVIORS } from 'js/static';

import RouteApp from 'js/base/route-app';

import WorkflowsApp from 'js/apps/programs/program/workflows/workflows_app';
import ActionApp from 'js/apps/programs/program/action/action_app';
import ProgramSidebarApp from 'js/apps/programs/sidebar/program/program-sidebar_app';
import FlowSidebarApp from 'js/apps/programs/sidebar/flow/flow-sidebar_app';

import { LayoutView } from 'js/apps/programs/program/program_views';
import { SidebarView } from 'js/apps/programs/program/sidebar/sidebar-views';
import { LoadingView } from 'js/regions/preload_region';

export default RouteApp.extend({
  routes: {
    '': {
      name: 'program:details',
      handler: 'showWorkflows',
    },
    'action/:actionId': {
      name: 'program:action',
      handler: 'startProgramAction',
    },
    'action': {
      name: 'program:action:new',
      handler: 'startProgramAction',
    },
    'flow': {
      name: 'programFlow:new',
      handler: 'startFlowSidebar',
    },
  },

  childApps: {
    action: ActionApp,
    workflows: WorkflowsApp,
    programSidebar: ProgramSidebarApp,
    flowSidebar: FlowSidebarApp,
  },

  onBeforeStart() {
    this.showView(new LoadingView({ variant: 'generic' }));
  },

  prepareStart({ programId }, { signal }) {
    return Radio.request('entities', 'fetch:programs:model', programId, { signal });
  },

  onStart(app, options, program) {
    this.program = program;

    this.setView(new LayoutView({ model: program }));

    this.showSidebar();

    this.showView();
  },

  onBeforeRoute() {
    this.getChildApp('action').stop();
  },
  handleRouteError(error, match) {
    this.getChildApp('action').handleStartFailure();
    return this.showWorkflows(match);
  },

  showWorkflows({ signal }) {
    return this.switchTo('workflows', {
      signal,
      restart: true,
      options: {
        program: this.program,
        region: this.getView().getRegion('content'),
      },
    }).catch(error => {
      Radio.trigger('event-router', 'unknownError', error?.response?.status);
    });
  },

  async startProgramAction({ params: { programId, actionId }, signal }) {
    const actionApp = this.getChildApp('action');

    const started = await actionApp.start({
      actionId,
      programId,
    });

    if (!started || signal.aborted) return;

    this.editList(actionApp.action, signal);
  },

  // Triggers event on started workflow for marking the edited item
  editList(item, signal) {
    const workflows = this.getChildApp('workflows');

    if (!workflows.isRunning()) {
      this.showWorkflows({ signal }).then(current => {
        if (signal.aborted) return;
        current?.triggerMethod('edit:item', item);
      });
      return;
    }

    workflows.triggerMethod('edit:item', item);
  },

  async startFlowSidebar({ params: { programId }, signal }) {
    const flow = Radio.request('entities', 'programFlows:model', {
      _program: { id: programId, type: 'programs' },
      _owner: null,
      published_at: null,
      archived_at: null,
      behavior: PROGRAM_BEHAVIORS.STANDARD,
    });

    const flowSidebar = this.getChildApp('flowSidebar');

    const started = await Radio.request('sidebar', 'start', flowSidebar, { flow });

    if (!started || signal.aborted) return;

    this.editList(flow, signal);
  },

  showSidebar() {
    const sidebarView = new SidebarView({ model: this.program });

    this.listenTo(sidebarView, {
      'edit': this.onEdit,
    });

    this.getView().showChildView('sidebar', sidebarView);
  },

  onEdit() {
    const programSidebar = this.getChildApp('programSidebar');
    Radio.request('sidebar', 'start', programSidebar, { program: this.program });
  },
});
