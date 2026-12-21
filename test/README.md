# Cypress

Read [the agent validation policy](../AGENTS.md#validation) when authoring or
reviewing tests. This document describes how to collect evidence for that policy.

## Browsers

Cypress 16 uses Chrome by default through `defaultBrowser` in
[`cypress.config.mjs`](../cypress.config.mjs). This applies to interactive runs,
coverage scripts, focused specs, and the component shard runner. Install Chrome
locally and use `npx cypress info` to check that Cypress detects it. A Chromium
installation is a separate browser; select it explicitly with
`npx cypress run --browser chromium` if that is what your machine provides.

Use `--browser firefox` or `--browser edge` for another installed browser.
CircleCI's primary runs select Chrome explicitly; nightly runs retain Chrome,
Firefox, and Edge for both component and E2E suites. Keep assertions independent
of Chrome-only APIs and timing. See [the runner image requirements](../.circleci/README.md#cypress-workers-and-coverage).

Run one E2E spec with `npm run test:e2e:spec -- src/js/apps/dashboards/dashboards-all/dashboards-all.e2e.cy.js`.
This rebuilds the test app and closes its own preview on port 8090 when Cypress exits.

## Coverage

Use `npm run coverage` for both suites, `npm run coverage:component` for components,
or `npm run coverage:e2e` for app flows. Headless runs collect every spec's coverage
and generate HTML, text, and LCOV reports once at run completion. Interactive
`npm test` runs retain per-spec reports.

Local component runs use one process. CircleCI splits component specs across four
isolated workers without recording to Cypress Cloud and combines their coverage
with E2E coverage in Coveralls. See [the CI documentation](../.circleci/README.md#cypress-workers-and-coverage).

**Note** You will want to make sure no other build processes are run/running that may overwrite the instrumented files for the coverage reports.

Reports can be found in `coverage/`.

The configured source scope comes from [`.nycrc.json`](../.nycrc.json), shared
through [`config/coverage.cjs`](../config/coverage.cjs) with Vite instrumentation.
Component collection drops `src/js/apps/**` and `src/js/entities-service/**` in
[`scripts/cypress-coverage-events.js`](../scripts/cypress-coverage-events.js),
except for the pure `widget-template.js` interpreter and the colocated
`close-request.js` manager. Their component specs cover the template language
and manager teardown independently of application flows. Widget rendering
and other application flows, and entity services, still get their coverage from
E2E. Full coverage combines both reports. Neither an executed branch nor 100%
coverage proves a meaningful assertion.

For full local verification, start with clean coverage output and run
`npm run coverage`, which clears `.nyc_output` and `coverage`, runs both suites,
and generates reports. Do not mix partial runs, stale data, or different source
revisions into a full-coverage claim. Inspect the complete configured aggregate
report, including covered/total lines and branches and uncovered locations;
require 100% of both, not just the changed files. The current NYC configuration
and report commands do not enforce a numeric 100% threshold automatically.
Do not narrow the scope or add ignores to reach that result without explicit
maintainer approval as required by `AGENTS.md`.

Distinguish focused iteration from full local verification and remote results.
Record the exact tested commit, any uncommitted changes, commands, suite/spec
scope, test results, and coverage counts. For remote verification, match the
current PR head to the pipeline SHA and confirm all required component/E2E
workers, coverage uploads, and the combined finalizer succeeded. A nonempty LCOV
upload or an older green pipeline alone does not establish full coverage or
validation of the current head.

Related scenarios may share a `specify`, including multiple visits. The coverage
plugin retains coverage from each loaded window and merges it after each test.
Reset scenario-specific intercepts, clocks, and exception handlers when reusing a
test. Keep a separate `specify` when a scenario needs independent isolation.

## What is a Cypress Test?

E2E specs exercise the built app through its user interface with stubbed server
data; they do not verify integration with the live backend. Component specs mount
isolated reusable units. Use E2E for behavior users can exercise through the UI.

Both runners register an app-origin fallback for `/api` and `/api/**` before endpoint
stubs. An unmatched request fails with its method, path, and instructions to add
a matching `cy.intercept()` response stub before triggering the request.
Query values, origins, headers, and bodies are omitted from the error.

## Organization

Cypress specs live beside the source they exercise:

- `*.component.cy.js` runs with Cypress component testing and is not recorded.
- `*.e2e.cy.js` runs against the built app and is recorded in branch CI.

App-owned specs live under the owning `src/js/apps/<domain>/<app>/**` directory.
Service, component, utility, and other cross-cutting specs live beside their production module.
For cross-domain E2E flows, use the primary entry route and behavior under assertion as the owner.

Before adding E2E coverage for shared UI, trace the pages that render it and search
existing `*.e2e.cy.js` specs for the control's text, selector, or stubbed endpoint.
Extend the scenario that exercises the behavior, even if it lives in a page's spec
rather than beside the shared module.

Keep the `.cy.js` ending for both test types because ESLint test rules and NYC coverage exclusions depend on it.
Fixtures, Cypress support, plugins, and reports remain under `test/`.

## Writing Tests

Use the shared `cy.mount(callback)` for Views. Its [app shell](support/component.js)
supplies popup regions and user-activity listeners, passes the root View to the
callback, and yields the jQuery `#root` subject. The callback's second argument is
the mount scope: register shell-bound services with `scope.own(service)` so they
are released before that shell is replaced or destroyed.

Call `testScope()` from `@mnjs/test/cypress` synchronously inside `beforeEach` or
the test for fixtures that survive remounts. Register Radio replies with
`scope.reply(Radio, channelName, requestName, handler)` and other cleanup with
`scope.own(resource)` or `scope.defer(dispose)`. The adapter releases these fixtures
after the final mount.
Release and await held work before disposing its dependencies. Cypress already
cleans up its spies, intercepts and clocks. Import
[component hooks](support/component-hooks.js) before other support modules.
Within each scope, cleanup runs in reverse registration order.

Service fixtures can own `mountRegion(...)` or `mountApplication(...)` handles;
use `start: false` when the scenario controls startup, otherwise await
`mounted.ready`. See the
[sidebar examples](../src/js/services/sidebar.component.cy.js) and
[@mnjs/test documentation](https://www.npmjs.com/package/@mnjs/test).

Keep specs focused on application behavior and lifecycle. Generic helper and
test tooling contracts belong in the library's own tests.

Tests should be organized as follows:
```js
context('Feature Name / App Section', function() {
  beforeEach(function() {
    // setup routes
    // init app and visit specific URL
  });

  afterEach(function() {
    // reset any variables after individual tests
  });

  specify('executing a data scenario', function() {
    // ...
  });

  specify('executing a different data scenario', function() {
    // ...
  });
});
```

## Code Style

Cypress was written by ruby/coffeescript people and follows chai-style chaining, perhaps to a fault.
This makes it difficult to understand what is the test assertion and what is test setup. Standards in unit tests such as using single assertions per `it` can't really apply in Cypress.

If groups of steps are not explicitly linked or dependent on each other, separate them into multiple lines:
```js
cy
  .get('@thingy') // Identifies the item or region this chunk is focusing on
  .find('.something')
  .last()
  .click() // Explicit action
  .wait('@forSomething'); // Another explicit action

cy
  .get('@thingy')
  .find('.something')
  .last()
  .should('contain', 'Expected result');

cy.routeFoo(fx => {
  fx.data.foo = '1';
  return fx;
});
```

A new `cy` should be added for new parent commands, as that is implicitly what is happening under-the-hood.
```js
cy
  .get('@thingy')
  .find('.something')
  .last()
  .click(); // Explicit action

// This `get` would reset the chain
// and nothing would know about `.something` or the click
cy
  .get('@thingy')
  .find('.foo');
```

## Testing Priorities

We should be testing the **business logic: how data (and interfaces) can be created, displayed, stored, and changed**.

It is important to test all various data scenarios. What does it do when no results are returned? When the logged in user is only in a single group? When a value is null?

## Behavior Evidence

For each new or changed regression test, identify the behavioral contract and
assert its result. Confirm a narrow controlled break of that behavior fails at
the intended assertion, then restore the implementation and confirm a passing
run. Record both results and remove the temporary break. A broad mutation
campaign requires its own agreed scope. Failures in setup or
unrelated assertions do not demonstrate detection. If removing a guard leaves
the test green, that shows the test did not detect its removal; it does not prove
the guard redundant. Trace supported callers and lifecycle ordering before
removing a path or requesting an ignore.

WebSocket `Subscribe` requests replace earlier pending subscriptions before the
socket opens. Assert the active subscription's resources and filters rather
than an exact startup message count. To verify parent ownership independently
of a child, hold child readiness and assert the patient subscription before
releasing the response.

Use realistic fixtures, actual controls, and sufficient content to reach the
state under test. For scrolling, overflow, and responsive behavior, use real
browser layout and a viewport appropriate to the scenario. Do not override
`scrollHeight`, `clientHeight`, bounding rectangles, or production layout solely
to hit a branch. Assert the functional result rather than incidental dimensions.
Cypress actions can scroll elements into view, and clicks can change
focus: capture and assert the application's automatic scroll or focus result
before a test action can produce it. When needed, disable the action's Cypress
scrolling and observe the owning scroll container and active element directly.

Before an asynchronous negative assertion, prove the operation that could cause
the forbidden effect has completed. Use an aliased response plus an observable
completion state, or an explicit response gate and completion signal; an initially
absent element or untouched spy may pass before the work runs. Avoid arbitrary
sleeps as completion evidence. For late-response races, hold the old response,
transition through the UI, release it, wait for completion, and assert both the
absence of stale effects and the presence of the correct current state.

Teardown must release held responses and await the actual background work and
persistence before resetting shared stores or replies, even when an assertion
fails. A cached replay promise or an intercepted response may settle before the
refresh, parsing, or write it started. Observe those completion promises or the
resulting state with existing scoped tools; do not build a general async harness
for one test. Keep fixtures complete for both sides of a guard, and record a
behavioral failure rather than an exception caused by missing fixture fields.

For lifecycle changes, exercise incoming startup, outgoing host teardown, and
reentry where those transitions affect the contract. Verify that delayed work
from the outgoing owner cannot commit after its host is lost, and that the new
or reentered owner still functions. Use the version-matched upstream Marionette
docs for framework contracts; test this application's reachable ownership flow.

## Fixtures

Add factories for generated entity collections under
[`test/fixtures/config/`](fixtures/README.md). Put static test data in
`test/fixtures/test/` only when a mutator can't cover the scenario.

## Composing APIs

Reuse the existing route commands in [`test/support/api/`](support/api/) when
stubbing a response. Import any new route support file in [`test/support/e2e.js`](support/e2e.js).
New route commands take a `mutator` (default `_.identity`) that receives and
returns the complete response body. Alias the intercept with the command name,
plus a variant suffix when needed (such as the slug in `routeFilter`).

For example, [`routeFilter`](support/api/filters.js) passes its complete response
body to a mutator. Change the data needed for the scenario and return the response
body so unrelated fields stay intact:

```js
import { getFilter } from 'support/api/filters';

// Inside the test, before the app requests the filter.
cy.routeFilter(fx => {
  fx.data = getFilter({
    attributes: {
      name: 'Team',
      slug: 'team',
      values: [
        { value: 'Coordinator', total: 2 },
        { value: 'Nurse', total: 1 },
      ],
    },
  });

  return fx;
}, 'team');
```

This stub can be awaited with `cy.wait('@routeFilterteam')`.

## State Colors

When checking for states like errors, rather than checking for the existence of a class, use stateColors.
The available state colors are defined in [`./helpers/state-colors.js`](./helpers/state-colors.js).

```js
import stateColors from 'helpers/state-colors';

context('Clinician Profile', function() {
  //...
  cy
    .get('@phoneInput')
    .parent()
    .contains('The phone number you entered does not match the expected phone number format for United States. Try re-entering the number.')
    .should('have.css', 'color', stateColors.error);
```

NOTE: When checking border colors, Firefox expects the most specific style property possible to be set. So instead of checking for the property `border-color`,
we need to check for `border-top-color`.
