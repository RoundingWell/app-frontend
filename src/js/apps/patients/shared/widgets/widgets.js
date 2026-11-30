import { extend, isFunction, find, get } from 'underscore';
import hbs from 'handlebars-inline-precompile';
import { Radio, View } from 'marionette';

import dayjs from 'dayjs';

import 'scss/modules/buttons.scss';

import compileWidgetTemplate from './widget-template';
import InteractionsWidgetView from './recent-interactions/recent-interactions_view';
import MessagePatientWidgetView from './message-patient/message-patient_view';

import './widgets.scss';

function getWrapperTemplate(definition) {
  const template = get(definition, 'wrapperTemplate');

  if (!template) return;

  return { wrapperTemplate: compileWidgetTemplate(template) };
}

function getTemplate(definition) {
  const template = get(definition, 'template');

  return compileWidgetTemplate(template || '');
}

function getWidgetDefinition(widget, definition) {
  if (widget) return widget;

  return {
    template: getTemplate(definition),
  };
}

function getValues(slug, patientId) {
  const widgetValues = Radio.request('entities', 'get:widgetValues:model', slug, patientId);
  return widgetValues.get('values');
}

// NOTE: widget is a view or view definition
export function buildWidget(widgetModel, patient) {
  const widget = widgets[widgetModel.get('category')];
  const values = getValues(widgetModel.get('slug'), patient.id);
  const definition = widgetModel.get('definition');
  const wrapperTemplate = getWrapperTemplate(definition);
  const widgetDefinition = getWidgetDefinition(widget, definition);

  if (isFunction(widget)) return new widget(extend({ model: patient, values }, definition, wrapperTemplate));

  return new View(extend({ model: patient, values }, definition, wrapperTemplate, widgetDefinition));
}

// NOTE: These widgets are documented in ./README.md

const widgets = {
  widget: View.extend({
    className: 'widgets__value',
    initialize() {
      this.template = compileWidgetTemplate(this.template);
    },
    serializeData() {
      return this.getOption('values');
    },
  }),
  dob: {
    modelEvents: {
      'change:birth_date': 'render',
    },
    template: hbs`{{formatHTMLMessage (intlGet "patients.widgets.widgets.dob") dob=(formatDateTime dob "LONG" inputFormat="YYYY-MM-DD") age=age}}`,
    templateContext() {
      const dob = this.model.get('birth_date');

      const age = dayjs().diff(dayjs(dob, 'YYYY-MM-DD'), 'years');

      return { dob, age };
    },
  },
  sex: {
    modelEvents: {
      'change:sex': 'render',
    },
    template: hbs`{{formatMessage (intlGet "patients.widgets.widgets.sex") sex=sex}}`,
  },
  interactions: InteractionsWidgetView,
  messagePatient: MessagePatientWidgetView,
  status: View.extend({
    template: hbs`<span class="widgets__status-{{ status }}">{{formatMessage (intlGet "patients.widgets.widgets.status") status=status}}</span>`,
    initialize() {
      this.workspacePatient = this.model.getWorkspacePatient();

      this.listenTo(this.workspacePatient, 'change:status', this.render);
    },
    templateContext() {
      return {
        status: this.workspacePatient.get('status'),
      };
    },
  }),
  divider: {
    template: hbs`<div class="widgets__divider"></div>`,
  },
  workspaces: {
    modelEvents: {
      'change:_workspaces': 'render',
    },
    template: hbs`{{#each workspaces}}<div>{{ this }}</div>{{/each}}`,
    templateContext() {
      return {
        workspaces: this.model.getWorkspaces().map('name'),
      };
    },
  },
  patientIdentifiers: {
    className: 'widgets__value',
    template: hbs`{{ displayValue }}{{#unless displayValue}}{{{ defaultHtml }}}{{/unless}}`,
    templateContext() {
      const defaultHtml = this.getOption('default_html');
      const identifiersArray = this.model.get('identifiers');
      const identifierType = this.getOption('identifier_type');

      const identifier = find(identifiersArray, { type: identifierType });

      return {
        displayValue: identifier && identifier.value,
        defaultHtml,
      };
    },
  },
  formWidget: View.extend({
    className: 'button button--outline widgets__form-widget',
    tagName: 'button',
    attributes() {
      const attributes = {
        type: 'button',
      };

      if (this.getOption('is_modal')) attributes.disabled = 'disabled';

      return attributes;
    },
    template: hbs`
      {{far "square-poll-horizontal"}}
      <span class="u-text--overflow">{{formName}}</span>
      <span class="widgets__form-widget-expand-icon">{{fas "up-right-and-down-left-from-center"}}</span>`,
    templateContext() {
      return {
        formName: this.getOption('form_name'),
      };
    },
    initialize({ is_modal, form_id }) {
      if (is_modal) {
        const fetchForm = Radio.request('entities', 'fetch:forms:model', form_id);
        fetchForm.then(form => {
          this.form = form;
          this.el.disabled = false;
        });
      }
    },
    triggers: {
      'click': 'click',
    },
    onClick() {
      if (this.getOption('is_modal')) {
        Radio.request('modal', 'show:form', this.model, this.getOption('form_name'), this.form, this.getOption('modal_size'));
        return;
      }
      Radio.request('router', 'navigate:event', 'patient:form', {
        patientId: this.model.id,
        formId: this.getOption('form_id'),
      });
    },
  }),
};

export default widgets;
