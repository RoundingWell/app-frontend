// Renders runtime Handlebars templates by walking the parsed AST.
//
// Handlebars.compile generates JavaScript with `new Function`, which a
// Content-Security-Policy without 'unsafe-eval' blocks. Templates in source are
// precompiled at build time (inline hbs tags and .hbs files); this is for templates that only
// exist at runtime, such as widget definitions from customer configuration.
//
// Helpers come from the Handlebars environment, so built-ins (if, unless, each, with,
// lookup) and registered app helpers run exactly as they do in compiled templates.
// Partials, decorators, and block params throw instead of rendering differently.
import Handlebars from 'handlebars/dist/cjs/handlebars';

const { escapeExpression, createFrame } = Handlebars.Utils;
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const noop = () => '';

// Compiled templates give helpers this sealed object as `this` when the context is null or undefined.
const nullContext = Object.seal({});

// Same rule as Handlebars' default prototype access control: own properties only.
function lookupProperty(parent, name) {
  if (parent != null && hasOwn(Object(parent), name)) return parent[name];
}

function unsupported(node) {
  throw new Error(`Unsupported Handlebars syntax: ${ node.type }`);
}

function currentContext(scope) {
  return scope.contexts[scope.contexts.length - 1];
}

function helperContext(scope) {
  const context = currentContext(scope);

  return context == null ? nullContext : context;
}

// Same rule as compiled programs for when a block's context starts a new depth for ../ lookups.
function nextContexts(scope, context) {
  const current = currentContext(scope);

  if (context === current || (context === nullContext && current === null)) return scope.contexts;

  return [...scope.contexts, context];
}

// @../index reads the parent frame, as Handlebars' lookupData does.
function dataFrame(data, depth) {
  let frame = data;

  for (let i = 0; i < depth && frame; i++) frame = frame._parent;

  return frame;
}

function resolvePath(path, scope) {
  if (path.data) return path.parts.reduce(lookupProperty, dataFrame(scope.data, path.depth));

  const context = scope.contexts[scope.contexts.length - 1 - path.depth];

  return path.parts.reduce(lookupProperty, context);
}

// {{"name"}} and {{1}} are names, not values, in mustache and block position (as in Handlebars' compiler).
function getPath({ path }) {
  if (path.type === 'PathExpression') return path;

  const name = String(path.original);

  return { type: 'PathExpression', data: false, depth: 0, parts: [name], original: name };
}

function createRenderer(helpers) {
  function evaluate(node, scope) {
    if (node.type === 'PathExpression') return resolvePath(node, scope);
    if (node.type === 'SubExpression') return callHelper(node, scope);

    // StringLiteral, NumberLiteral, BooleanLiteral, UndefinedLiteral, NullLiteral
    return node.value;
  }

  function evaluateHash(hash, scope) {
    const result = {};

    if (!hash) return result;

    hash.pairs.forEach(pair => {
      result[pair.key] = evaluate(pair.value, scope);
    });

    return result;
  }

  // Only a bare name ({{name}}, not {{this.name}}, {{../name}} or {{@name}}) can be a helper.
  function getHelper(node) {
    const path = getPath(node);

    if (path.parts.length !== 1 || path.data || path.depth || path.this) return;

    return lookupProperty(helpers, path.parts[0]);
  }

  function hasArguments(node) {
    return node.params.length > 0 || !!node.hash;
  }

  // Only block calls get fn and inverse; helpers such as {{#intl}} use that to tell them apart.
  function callHelper(node, scope, block) {
    const helper = getHelper(node) || helpers.helperMissing;
    const params = node.params.map(param => evaluate(param, scope));
    const options = {
      name: getPath(node).original,
      hash: evaluateHash(node.hash, scope),
      data: scope.data,
      loc: node.loc,
      lookupProperty,
      ...block,
    };

    return helper.call(helperContext(scope), ...params, options);
  }

  function renderMustache(node, scope) {
    const isHelperCall = getHelper(node) || hasArguments(node);
    const value = isHelperCall ? callHelper(node, scope) : resolvePath(getPath(node), scope);

    if (node.escaped) return escapeExpression(value);

    return value == null ? '' : String(value);
  }

  // Block helpers call this to render their body with a context, as compiled programs do.
  function programFn(program, scope) {
    if (!program) return noop;
    if (program.blockParams) unsupported({ type: 'BlockParams' });

    return (context, options = {}) => {
      return renderProgram(program, { contexts: nextContexts(scope, context), data: options.data || scope.data });
    };
  }

  function renderBlock(node, scope) {
    const fn = programFn(node.program, scope);
    const inverse = programFn(node.inverse, scope);

    if (getHelper(node) || hasArguments(node)) return callHelper(node, scope, { fn, inverse });

    // {{#value}}...{{/value}} with no helper of that name.
    const path = getPath(node);
    const options = { name: path.original, hash: {}, data: scope.data, fn, inverse, lookupProperty };

    return helpers.blockHelperMissing.call(helperContext(scope), resolvePath(path, scope), options);
  }

  const statements = {
    ContentStatement: node => node.value,
    CommentStatement: noop,
    MustacheStatement: renderMustache,
    BlockStatement: renderBlock,
  };

  function renderProgram(program, scope) {
    return program.body.map(node => {
      if (!hasOwn(statements, node.type)) return unsupported(node);

      return statements[node.type](node, scope);
    }).join('');
  }

  return renderProgram;
}

// Drop-in replacement for Handlebars.compile(source) that never evaluates code.
// Like Handlebars.compile, parsing waits until the first render.
export default function compileWithoutEval(source, env = Handlebars) {
  const renderProgram = createRenderer(env.helpers);
  let ast;

  return function template(context, options = {}) {
    ast = ast || env.parse(source);

    let data = options.data;

    if (!data || !hasOwn(data, 'root')) {
      data = data ? createFrame(data) : {};
      data.root = context;
    }

    return renderProgram(ast, { contexts: [context], data });
  };
}
