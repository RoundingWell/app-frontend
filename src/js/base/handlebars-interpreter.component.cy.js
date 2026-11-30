import Handlebars from 'handlebars/dist/cjs/handlebars';

import compileWithoutEval from 'js/base/handlebars-interpreter';

const intl = { greeting: 'Hello' };

function renderBoth(template, context, options = { data: { intl } }) {
  return {
    actual: compileWithoutEval(template)(context, options),
    expected: Handlebars.compile(template)(context, options),
  };
}

context('compileWithoutEval', function() {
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
      ['{{#with person}}{{ name }}{{/with}}', { person: { name: 'Pat' } }],
      ['{{#person}}{{ name }}{{/person}}|{{#list}}[{{ this }}]{{/list}}|{{^empty}}inverted{{/empty}}', { person: { name: 'Pat' }, list: [1, 2], empty: false }],
      ['{{lookup map key}}|{{ this }}', { map: { k: 'v' }, key: 'k' }],
      ['{{#if (isValue status "done")}}done{{/if}}|{{#if (isValue status "open")}}open{{/if}}', { status: 'done' }],
      ['{{formatPhoneNumber phone}}|{{formatPhoneNumber missing defaultHtml="<i>none</i>"}}', { phone: '6155551234' }],
      ['{{formatDateTime date "LONG" inputFormat="YYYY-MM-DD"}}|{{formatDateTime date "LONG" nowrap=false}}', { date: '2024-03-05' }],
      ['{{ @intl.greeting }} {{ "literal name" }} {{ 1 }} {{ true }}', { 'literal name': 'L', '1': 'one', 'true': 'T' }],
      ['{{!-- comment --}}{{! short }}  {{~ name ~}}  |\n{{#if name}}\n  standalone\n{{/if}}\n', { name: 'N' }],
      ['{{#if a}}{{#each b}}{{ ../../top }}{{/each}}{{/if}}', { top: 'T', a: true, b: [1] }],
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

  specify('never generates code', function() {
    cy
      .window()
      .then(win => {
        const spy = cy.spy(win, 'Function');
        const template = compileWithoutEval('{{#each items}}{{#if this}}{{formatPhoneNumber this}}{{/if}}{{/each}}');

        template({ items: ['6155551234', ''] });

        expect(spy).not.to.have.been.called;
      });
  });

  specify('parses on first render, as Handlebars.compile does', function() {
    const template = compileWithoutEval('{{#if}}');

    expect(() => template({})).to.throw();
  });

  specify('calls helpers inline or as blocks, as Handlebars.compile does', function() {
    expect(() => compileWithoutEval('{{intl}}')({})).to.throw('{{#intl}} must be invoked as a block helper');
    expect(() => Handlebars.compile('{{intl}}')({})).to.throw('{{#intl}} must be invoked as a block helper');
  });

  specify('throws for helpers that do not exist', function() {
    expect(() => compileWithoutEval('{{missingHelper name}}')({ name: 'x' })).to.throw('Missing helper: "missingHelper"');
    expect(() => compileWithoutEval('{{#if (missingHelper 1)}}x{{/if}}')({})).to.throw('Missing helper: "missingHelper"');
    expect(() => compileWithoutEval('{{#missingHelper 1}}x{{/missingHelper}}')({})).to.throw('Missing helper: "missingHelper"');
  });

  specify('throws for syntax it does not support', function() {
    expect(() => compileWithoutEval('{{> partial}}')({})).to.throw('Unsupported Handlebars syntax: PartialStatement');
    expect(() => compileWithoutEval('{{#each items as |item|}}{{ item }}{{/each}}')({ items: [1] })).to.throw('Unsupported Handlebars syntax: BlockParams');
  });
});
