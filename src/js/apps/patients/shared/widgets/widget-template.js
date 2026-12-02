// Render runtime Handlebars without dynamic JavaScript generation.
// Use the Handlebars VM for data frames and block programs, not for data lookup
// or implicit function calls. Partials, decorators and block params are unsupported.
import Handlebars from 'handlebars/dist/cjs/handlebars';

const { escapeExpression } = Handlebars.Utils;

// This closure spec uses the revision 8 compiled-template format.
const compiler = [8, '>= 4.3.0'];

function lookupProperty(parent, name) {
  if (parent != null && Object.hasOwn(parent, name)) return parent[name];
}

function resolvePath(path, vm, context, data, depths) {
  // Compiled @data paths stop at any falsy value, not only null or undefined.
  if (path.data) return path.parts.reduce((value, name) => value && lookupProperty(value, name), vm.data(data, path.depth));

  const parent = path.depth ? depths[path.depth] : context;

  // Preserve null as compiled templates do when passing a path to a helper.
  return path.parts.reduce((value, name) => value == null ? value : lookupProperty(value, name), parent);
}

function unsupported(type) {
  throw new Error(`Unsupported Handlebars syntax: ${ type }`);
}

function getPath({ path }) {
  if (path.type === 'PathExpression') return path;

  // Mustache and block literals are names rather than values.
  const name = String(path.original);
  return { parts: [name], original: name, depth: 0, data: false };
}

function closureSpec(ast, env) {
  const { simpleId, helperExpression } = env.AST.helpers;
  const spec = { compiler: compiler, useData: true, useDepths: true };
  let id = 0;

  function compileProgram(program, programId = ++id) {
    const children = program.body.map(node => node.type !== 'BlockStatement' ?
      [] :
      [
        node.program && compileProgram(node.program),
        node.inverse && compileProgram(node.inverse),
      ]);
    spec[programId] = (vm, context, _helpers, _partials, data, _params, depths) => {
      // Runtime helper wrappers replace our own-property-first lookup.
      const helpers = env.helpers;

      const evaluate = node => {
        if (node.type === 'PathExpression') return resolvePath(node, vm, context, data, depths);
        if (node.type === 'SubExpression') return call(node, getPath(node));
        return node.value;
      };
      const findHelper = path => {
        if (path.data || !simpleId(path)) return;

        const [name] = path.parts;
        if (name === 'helperMissing' || name === 'blockHelperMissing') unsupported(name);
        return lookupProperty(helpers, name);
      };
      const helperContext = context == null ? vm.nullContext : context;
      function call(node, path, block) {
        const helper = findHelper(path) || helpers.helperMissing;
        const params = node.params.map(evaluate);
        const hash = {};
        for (const pair of node.hash?.pairs ?? []) hash[pair.key] = evaluate(pair.value);
        return helper.call(helperContext, ...params, {
          name: path.original,
          hash,
          data,
          loc: node.loc,
          lookupProperty,
          ...block,
        });
      }
      function child(node, childProgramId) {
        if (!node) return vm.noop;
        if (node.blockParams) unsupported('BlockParams');
        return vm.program(childProgramId, data, 0, undefined, depths);
      }

      function renderMustache(node) {
        const path = getPath(node);
        const value = findHelper(path) || helperExpression(node) ? call(node, path) : resolvePath(path, vm, context, data, depths);

        if (node.escaped) return escapeExpression(value);
        return value == null ? '' : String(value);
      }

      return program.body.map((node, statementIndex) => {
        switch (node.type) {
          case 'ContentStatement': return node.value;
          case 'CommentStatement': return '';
          case 'MustacheStatement': return renderMustache(node);
          case 'BlockStatement': {
            const path = getPath(node);
            const [body, fallback] = children[statementIndex];
            const block = { fn: child(node.program, body), inverse: child(node.inverse, fallback) };
            if (findHelper(path) || helperExpression(node)) return call(node, path, block);
            return helpers.blockHelperMissing.call(context, resolvePath(path, vm, context, data, depths), {
              name: path.original,
              hash: {},
              data,
              lookupProperty,
              ...block,
            });
          }
          default: return unsupported(node.type);
        }
      }).join('');
    };
    return programId;
  }

  compileProgram(ast, 'main');
  return spec;
}

export default function compileWidgetTemplate(source, env = Handlebars) {
  let render;

  return function template(context, { data } = {}) {
    render ??= env.template(closureSpec(env.parse(source), env));
    return render(context, { data });
  };
}
