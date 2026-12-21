import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import 'scss/modules/buttons.scss';
import 'scss/modules/forms.scss';
import 'scss/modules/sidebar.scss';

import trim from 'js/utils/formatting/trim';

import intl from 'js/i18n';

import { WorkspacesComponent, TeamComponent, RoleComponent, StateComponent } from 'js/apps/clinicians/shared/clinicians_views';

import ClinicianSidebarTemplate from './clinician-sidebar.hbs';

import './clinician-sidebar.scss';

const headingText = intl.clinicians.sidebar.clinicianSidebarViews.headingText;
const npiErrorText = intl.clinicians.sidebar.clinicianSidebarViews.npiView.error;

const NameView = View.extend({
  className: 'pos--relative',
  template: hbs`
    <input class="form-input form-input--primary w-100 js-input{{#if error}} has-error{{/if}}" placeholder="{{ @intl.clinicians.sidebar.clinicianSidebarViews.nameView.placeholder }}" value="{{ name }}" {{#unless canEdit}}disabled{{/unless}} />{{~ remove_whitespace ~}}
    {{#unless canEdit}}<span class="clinician-sidebar__locked-icon">{{far "lock"}}</span>{{/unless}}
    {{#if error}}<div class="form-error u-margin--b-4">{{ error }}</div>{{/if}}
  `,
  templateContext() {
    return {
      canEdit: this.model.isEditable(),
      error: this.getOption('error'),
    };
  },
  ui: {
    input: '.js-input',
  },
  events: {
    'input @ui.input': 'onInput',
  },
  onInput(evt) {
    this.model.set('name', evt.target.value);
  },
});

const EmailView = View.extend({
  className: 'pos--relative',
  template: hbs`
    <input class="form-input form-input--primary w-100 js-input{{#if error}} has-error{{/if}}" placeholder="{{ @intl.clinicians.sidebar.clinicianSidebarViews.emailView.placeholder }}" value="{{ email }}" {{#unless canEdit}}disabled{{/unless}} />{{~ remove_whitespace ~}}
    {{#unless canEdit}}<span class="clinician-sidebar__locked-icon">{{far "lock"}}</span>{{/unless}}
    {{#if error}}<div class="form-error u-margin--b-4">{{ error }}</div>{{/if}}
  `,
  templateContext() {
    return {
      canEdit: this.model.isEditable(),
      error: this.getOption('error'),
    };
  },
  ui: {
    input: '.js-input',
  },
  events: {
    'input @ui.input': 'onInput',
  },
  onInput(evt) {
    this.model.set('email', evt.target.value);
  },
});

const NpiView = View.extend({
  className: 'pos--relative',
  template: hbs`
    <input class="form-input form-input--primary w-100 js-input" id="clinician-sidebar-npi" value="{{ npi }}" />
    <div class="form-error u-margin--b-4 js-error" hidden></div>
  `,
  ui: {
    input: '.js-input',
    error: '.js-error',
  },
  events: {
    'input @ui.input': 'onInput',
  },
  onInput(evt) {
    const value = trim(evt.target.value);

    this.model.set('npi', value || null);
  },
  onRender() {
    this.showError(this.getOption('error'));
  },
  showError(error) {
    const input = this.getUI('input')[0];
    const errorEl = this.getUI('error')[0];

    input.classList.toggle('has-error', !!error);
    errorEl.hidden = !error;
    errorEl.textContent = error || '';
  },
});

const SaveView = View.extend({
  className: 'u-margin--t-8 sidebar__save',
  template: hbs`
    <button class="button button--positive js-save" type="button">{{ @intl.clinicians.sidebar.clinicianSidebarViews.saveView.saveBtn }}</button>
    <button class="button button--text u-margin--r-4 js-cancel" type="button">{{ @intl.clinicians.sidebar.clinicianSidebarViews.saveView.cancelBtn }}</button>
  `,
  triggers: {
    'click .js-cancel': 'cancel',
    'click .js-save': 'save',
  },
});

const DisabledSaveView = View.extend({
  className: 'u-margin--t-8 sidebar__save',
  template: hbs`<button class="button button--positive" type="button" disabled>{{ @intl.clinicians.sidebar.clinicianSidebarViews.disabledSaveView.saveBtn }}</button>`,
});

const InfoView = View.extend({
  className: 'clinician-sidebar__info',
  template: hbs`
    {{fas "circle-info"}}{{ @intl.clinicians.sidebar.clinicianSidebarViews.infoView.workspaceTeamInfo }}
  `,
});

const WorklistView = View.extend({
  className: 'clinician-sidebar__worklist',
  template: hbs`
    <h3 class="sidebar__heading">
      {{formatHTMLMessage (intlGet "clinicians.sidebar.clinicianSidebarViews.worklistView.workspaceName") name=workspaceName}}
    </h3>
    <button class="button button--outline w-100 u-margin--t-8 js-button" type="button">
      {{far "list"}}<span>{{formatHTMLMessage (intlGet "clinicians.sidebar.clinicianSidebarViews.worklistView.worklistBtn") name=clinicianName}}</span>
    </button>
    <div class="clinician-sidebar__worklist-info">
      {{ @intl.clinicians.sidebar.clinicianSidebarViews.worklistView.workspacesInfo }}
    </div>
  `,
  initialize({ clinician, workspace }) {
    this.clinician = clinician;
    this.workspace = workspace;
  },
  templateContext() {
    return {
      clinicianName: this.clinician.get('name'),
      workspaceName: this.workspace.get('name'),
    };
  },
  triggers: {
    'click .js-button': 'click:button',
  },
  onClickButton() {
    Radio.request('router', 'navigate:event', 'worklist', { worklistId: 'owned-by' }, {
      info: {
        worklist: { clinicianId: this.clinician.id },
      },
    });
  },
});

const SidebarView = View.extend({
  template: ClinicianSidebarTemplate,
  childViewTriggers: {
    'save': 'save',
    'cancel': 'cancel',
  },
  regions: {
    name: '[data-name-region]',
    email: '[data-email-region]',
    npi: '[data-npi-region]',
    save: '[data-save-region]',
    team: '[data-team-region]',
    workspaces: '[data-workspaces-region]',
    info: '[data-info-region]',
    role: '[data-role-region]',
    state: '[data-state-region]',
    worklist: '[data-worklist-region]',
  },
  modelEvents: {
    'change:enabled': 'onChangeEnabled',
    'change:_team': 'showInfo',
    'change:_workspaces': 'showInfo',
  },
  onChangeEnabled() {
    this.showState();
    this.showRole();
    this.showTeam();
    this.showWorkspaces();
    this.showWorklist();
  },
  onRender() {
    this.showForm();
    this.showState();
    this.showRole();
    this.showTeam();
    this.showWorkspaces();
    this.showInfo();
    this.showWorklist();
  },
  cloneClinician() {
    // NOTE: creates a new clone from the truth for cancelable editing
    if (this.clonedClinician) this.stopListening(this.clonedClinician);
    this.clonedClinician = this.model.clone();
  },
  showName(error) {
    this.showChildView('name', new NameView({
      model: this.clonedClinician,
      error,
    }));
  },
  showEmail(error) {
    this.showChildView('email', new EmailView({
      model: this.clonedClinician,
      error,
    }));
  },
  showNpi(error) {
    this.showChildView('npi', new NpiView({
      model: this.clonedClinician,
      error,
    }));
  },
  getNpiError() {
    if (this.clonedClinician.isValidNpi()) return;

    return npiErrorText;
  },
  showState() {
    const isActive = this.model.isActive();
    const selectedId = this.model.isEnabled() ? 'enabled' : 'disabled';

    const stateComponent = new StateComponent({ isActive, selectedId });

    this.listenTo(stateComponent, 'change:selected', selected => {
      this.model.save({ enabled: selected.id !== 'disabled' });
    });

    this.showChildView('state', stateComponent);
  },
  showRole() {
    const isDisabled = !this.model.isEnabled();
    const roleComponent = new RoleComponent({ role: this.model.getRole(), stateOptions: { isDisabled } });

    this.listenTo(roleComponent, 'change:role', role => {
      this.model.saveRole(role);
    });

    this.showChildView('role', roleComponent);
  },
  showTeam() {
    const isDisabled = !this.model.isEnabled();
    const teamComponent = new TeamComponent({ team: this.model.getTeam(), stateOptions: { isDisabled } });

    this.listenTo(teamComponent, 'change:team', team => {
      this.model.saveTeam(team);
    });

    this.showChildView('team', teamComponent);
  },
  showWorkspaces() {
    const workspacesManager = this.showChildView('workspaces', new WorkspacesComponent({
      member: this.model,
      workspaces: Radio.request('bootstrap', 'workspaces'),
      droplistOptions: {
        isDisabled: !this.model.isEnabled(),
      },
    }));

    this.listenTo(workspacesManager, {
      'add:member'(clinician, workspace) {
        workspace.addClinician(clinician);
      },
      'remove:member'(clinician, workspace) {
        workspace.removeClinician(clinician);
      },
    });
  },
  showSave() {
    const error = this.serverNpiError || this.getNpiError();

    this.getChildView('npi').showError(error);

    if (!this.clonedClinician.isValid() || error) {
      this.showDisabledSave();
      return;
    }

    this.showChildView('save', new SaveView({ model: this.clonedClinician }));
  },
  showDisabledSave() {
    this.showChildView('save', new DisabledSaveView());
  },
  onChangeNpi() {
    this.serverNpiError = null;
    this.showSave();
  },
  showForm() {
    this.serverNpiError = null;
    this.cloneClinician();
    this.listenTo(this.clonedClinician, 'change:name', this.showSave);
    this.listenTo(this.clonedClinician, 'change:email', this.showSave);
    this.listenTo(this.clonedClinician, 'change:npi', this.onChangeNpi);

    this.getRegion('save').empty();

    this.showName();
    this.showEmail();
    this.showNpi();
  },
  showInfo() {
    if (!this.model.hasTeam() || this.model.getWorkspaces().length === 0) {
      this.showChildView('info', new InfoView());
      return;
    }

    this.getRegion('info').empty();
  },
  showWorklist() {
    const currentWorkspace = Radio.request('workspace', 'current');

    this.showChildView('worklist', new WorklistView({
      clinician: this.model,
      workspace: currentWorkspace,
    }));
  },
  showErrors({ name, email, npi }) {
    this.serverNpiError = npi || null;
    this.showName(name);
    this.showEmail(email);
    this.showNpi(npi);
    this.showDisabledSave();
  },
  onSave() {
    this.getRegion('save').empty();
  },
  onCancel() {
    this.showForm();
  },
});

export {
  SidebarView,
  headingText,
};
