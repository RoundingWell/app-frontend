import Handlebars from 'handlebars/dist/cjs/handlebars';

import compileWidgetTemplate from './widget-template';

const intl = { greeting: 'Hello' };

function renderBoth(template, context, options = { data: { intl } }) {
  return {
    actual: compileWidgetTemplate(template)(context, options),
    expected: Handlebars.compile(template)(context, options),
  };
}

context('compileWidgetTemplate', function() {
  specify('renders the same output as Handlebars.compile', function() {
    const cases = [
      ['{{ name }} & {{{ name }}}', { name: '<b>"Tom" & \'Jerry\'</b>' }],
      ['{{ missing }}|{{ missing.deep }}|{{{ missing }}}', {}],
      ['{{ a.b.c }}|{{ a.toString }}|{{ list.length }}', { a: { b: { c: 0 } }, list: ['x', 'y'] }],
      ['{{#if value}}yes{{else}}no{{/if}}', { value: 0 }],
      ['{{#if value includeZero=true}}yes{{else}}no{{/if}}', { value: 0 }],
      ['{{#if a}}A{{else if b}}B{{else}}C{{/if}}', { b: 'b' }],
      ['{{#unless value}}empty{{/unless}}', { value: '' }],
      ['{{#each items}}{{@index}}:{{ this }}{{#if @last}}.{{/if}}{{else}}none{{/each}}', { items: ['<x>', 'y'] }],
      ['{{#each items}}none{{else}}empty{{/each}}', { items: [] }],
      ['{{#each people}}{{ name }} of {{ ../team }}/{{ @root.team }};{{/each}}', { team: 'Ops', people: [{ name: 'Ann' }, { name: 'Bo' }] }],
      ['{{#each obj}}{{@key}}={{ this }},{{/each}}', { obj: { a: 1, b: 2 } }],
      ['{{#each rows}}{{#value}}yes{{else}}{{this}}{{/value}}{{/each}}', { rows: [null] }],
      ['{{#with person}}{{ name }}{{/with}}', { person: { name: 'Pat' } }],
      ['{{#person}}{{ name }}{{/person}}|{{#list}}[{{ this }}]{{/list}}|{{^empty}}inverted{{/empty}}', { person: { name: 'Pat' }, list: [1, 2], empty: false }],
      ['{{lookup map key}}|{{ this }}', { map: { k: 'v' }, key: 'k' }],
      ['{{#if (isValue status "done")}}done{{/if}}|{{#if (isValue status "open")}}open{{/if}}', { status: 'done' }],
      ['{{formatPhoneNumber phone}}|{{formatPhoneNumber missing defaultHtml="<i>none</i>"}}', { phone: '6155551234' }],
      ['{{formatDateTime date "LONG" inputFormat="YYYY-MM-DD"}}|{{formatDateTime date "LONG" nowrap=false}}', { date: '2024-03-05' }],
      ['{{#if @root.nested.name includeZero=true}}yes{{else}}no{{/if}}', { nested: 0 }],
      ['{{@root.nested.name}}|{{nested.name}}', { nested: false }],
      ['{{ @intl.greeting }} {{ "literal name" }} {{ 1 }} {{ true }}', { 'literal name': 'L', '1': 'one', 'true': 'T' }],
      ['{{!-- comment --}}{{! short }}  {{~ name ~}}  |\n{{#if name}}\n  standalone\n{{/if}}\n', { name: 'N' }],
      ['{{#if a}}{{#each b}}{{ ../../top }}{{/each}}{{/if}}', { top: 'T', a: true, b: [1] }],
      ['{{#each rows}}{{#each this}}{{#if this}}yes{{else}}no{{/if}}{{/each}}{{/each}}', { rows: [[0]] }],
      ['{{#each rows}}{{#each this}}{{this.length}}{{/each}}{{/each}}', { rows: [['ab']] }],
      ['{{this.helperMissing}}|{{this.blockHelperMissing}}', { helperMissing: 'a', blockHelperMissing: 'b' }],
      ['{{#each rows}}{{#each this}}{{@../index}}.{{@index}}={{ this }} {{/each}}{{/each}}', { rows: [[1, 2], [3]] }],
      ['{{#intl greeting="Hi"}}{{ @intl.greeting }}{{/intl}}', {}],
    ];

    cases.forEach(([template, context]) => {
      const { actual, expected } = renderBoth(template, context);

      expect(actual, template).to.equal(expected);
    });

    const noData = renderBoth('{{ @root.name }}', { name: 'root' }, {});
    expect(noData.actual).to.equal(noData.expected);

    const withRoot = renderBoth('{{ @root.name }}', { name: 'ignored' }, { data: { root: { name: 'given' } } });
    expect(withRoot.actual).to.equal('given');
    expect(withRoot.actual).to.equal(withRoot.expected);
  });

  specify('keeps root and locale data separate between renders', function() {
    const source = '{{#each rows}}{{@root.title}}:{{@intl.greeting}} {{this}}{{/each}}';
    const actual = compileWidgetTemplate(source);
    const expected = Handlebars.compile(source);

    const first = { title: 'First', rows: ['a'] };
    const firstOptions = { data: { intl: { greeting: 'Hello' } } };
    expect(actual(first, firstOptions)).to.equal(expected(first, firstOptions));

    const second = { title: 'Second', rows: ['b', 'c'] };
    const secondOptions = { data: { intl: { greeting: 'Hi' } } };
    expect(actual(second, secondOptions)).to.equal(expected(second, secondOptions));
  });

  specify('keeps scoped data names separate from bare helpers', function() {
    const env = Handlebars.create();
    env.registerHelper('name', () => 'helper');
    const source = '{{name}}|{{this.name}}|{{./name}}';
    const context = { name: 'data' };

    expect(compileWidgetTemplate(source, env)(context)).to.equal('helper|data|data');
    expect(env.compile(source)(context)).to.equal('helper|data|data');
  });

  specify('preserves null paths passed to helpers', function() {
    const env = Handlebars.create();
    env.registerHelper('isValue', (left, right) => left === right);
    const source = '{{#each rows}}{{#if (isValue field ../target)}}match{{/if}}{{/each}}';
    const context = { rows: [null, {}], target: null };

    expect(compileWidgetTemplate(source, env)(context)).to.equal('match');
    expect(env.compile(source)(context)).to.equal('match');
  });

  specify('does not read inherited properties from templates or helpers', function() {
    const env = Handlebars.create();
    const inherited = Object.create({
      get hidden() {
        throw new Error('inherited getter must not be read');
      },
    });
    const source = '{{inherited.hidden}}{{lookup inherited "hidden"}}';
    expect(compileWidgetTemplate(source, env)({ inherited })).to.equal('');
  });

  specify('never generates code', function() {
    cy
      .window()
      .then(win => {
        const spy = cy.spy(win, 'Function');
        const template = compileWidgetTemplate('{{#each items}}{{#if this}}{{formatPhoneNumber this}}{{/if}}{{/each}}');

        template({ items: ['6155551234', ''] });

        expect(spy).not.to.have.been.called;
      });
  });

  specify('calls helpers inline or as blocks, as Handlebars.compile does', function() {
    expect(() => compileWidgetTemplate('{{intl}}')({})).to.throw('{{#intl}} must be invoked as a block helper');
    expect(() => Handlebars.compile('{{intl}}')({})).to.throw('{{#intl}} must be invoked as a block helper');
  });

  specify('throws for helpers that do not exist', function() {
    expect(() => compileWidgetTemplate('{{missingHelper name}}')({ name: 'x' })).to.throw('Missing helper: "missingHelper"');
    expect(() => compileWidgetTemplate('{{#if (missingHelper 1)}}x{{/if}}')({})).to.throw('Missing helper: "missingHelper"');
    expect(() => compileWidgetTemplate('{{#missingHelper 1}}x{{/missingHelper}}')({})).to.throw('Missing helper: "missingHelper"');
  });

  specify('keeps fallback hooks internal', function() {
    const env = Handlebars.create();
    const template = '{{helperMissing}}';

    expect(() => compileWidgetTemplate(template, env)({})).to.throw('Unsupported Handlebars syntax: helperMissing');
    expect(() => env.compile(template)({})).to.throw();
  });

  specify('throws for syntax it does not support', function() {
    expect(() => compileWidgetTemplate('{{> partial}}')({})).to.throw('Unsupported Handlebars syntax: PartialStatement');
    expect(() => compileWidgetTemplate('{{#each items as |item|}}{{ item }}{{/each}}')({ items: [1] })).to.throw('Unsupported Handlebars syntax: BlockParams');
  });
});
