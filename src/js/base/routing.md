# Application routing

Use the published `@mnjs/router` package with this app's Marionette runtime.
Read its installed [README](../../../node_modules/@mnjs/router/readme.md) and
[design/API reference](../../../node_modules/@mnjs/router/DESIGN.md) for library
contracts. This document covers application policy.

## Ownership

- `router.js` creates the shared Router and declares root, error and workspace
  URLs. Features declare their own `routes` alongside `childApps`.
- `areas.js` lists feature permissions, navigation identities and loaders. It
  loads permitted feature classes in the established stylesheet order and
  compiles their native route tables without constructing UI instances.
- AppFrame owns that session registration. It survives UI stop/restart and is
  unmounted by owner destruction. Workspace changes do not replace the table.
- Root installs the routing observers and owns History, Latest List and Router
  Radio before starting AppFrame. AppFrame selects the workspace and updates
  its Nav child. Reading the current workspace does not select or persist one.
- WorkspaceApp borrows the content Region and owns area selection and sidebar
  cleanup. It fetches workspace data before constructing area apps, because
  they capture workspace-specific stores and filters. Switching workspaces
  destroys those area instances.
- Native `mount` entries then select resource shells and call their local leaf
  handlers. The patient mount supplies the `patient` namespace. Aliases that
  introduce patient IDs stay outside that mount.
- Restricted features are not loaded or registered. Their direct URLs show
  not-found; their absent names are ignored by the event bridge. Server-side
  authorization remains independent.

`RouteApp` only supplies the app's cleanup-error reporter. Use the published
`switchTo` API directly for ordinary page selection. Keep domain loading,
sidebar operations and failure presentation in the owning feature.

## Startup, completion and errors

Use native Navigation only when it exposes `NavigateEvent.signal`; Safari
26.0–26.2 uses the History driver. If `URLPattern` is absent, the main
entrypoint loads its polyfill before importing the app. Browsers with native
`URLPattern` and formservice do not request it. The other shared router APIs
are not polyfilled.

Workspace preparation must run while an initial legacy resource lookup may
still be pending. AppFrame observes the initial workspace selection and Router
activation together. Initial Matches share that exact selection promise and keep
its rejection. Root owns its startup failure; independent navigation failures
use the routing reporter.

Workspace fetches overlap permitted feature imports. The startup-only
`routingReady` promise resolves to the area types after area registration,
Router activation and replay of the narrow startup error handoff, so the first
route joins the initial workspace preparation. Later routes pass the prepared
`areaTypes` directly and retain the same awaited checkpoint. Fetch's existing
global error event is held only during this startup interval and presented before
workspace failure reaches root; aborted or failed imports discard that handoff.
Cached data can fulfill a workspace request while its background refresh still
fails, so this handoff also preserves those errors. When startup itself rejects
with a 5xx response, Root presents that response's status rather than a later
sibling event's status.
Do not wait for initial-dispatch completion: an initial legacy lookup may still
be pending. This handoff does not queue all pre-start navigation.

Return required work from route handlers, including detail/sidebar completion.
Keep match authority checks after awaited domain work. Handle mounted startup
failures through `handleRouteError` with `phase: 'start'`; unexpected detail
failures retain their rejection instead of entering startup recovery.

Patient Interactions is an independently retained child because it owns its
loading/error shell and refreshes itself. Selecting it does not wait for the
first filtered list to render. Other patient content uses normal selection.

Legacy flow lookup failures clear the current area and sidebar without starting
Patients solely to clear it. Root sends committed Matches to ErrorApp, which
claims the global error destinations. For those commits Root asks AppFrame to
clear only its current area and sidebar, without preparing a workspace. The
outgoing patients area releases its dialer context through its stop hook.

## Existing navigation callers

`Radio.trigger('event-router', name, ...args)` stays synchronous. The bridge
maps positional arguments to each registered route's parameter order, fills the
current workspace, and retains transient worklist/action/error options. It uses
manual focus/scroll because Views own pane focus and scrolling.

`Radio.request('router', 'navigate', name, params, options)` returns the original
completion promise. `navigate:event` observes fire-and-forget rejection using a
per-call reporting function. Root delegates routed errors to that function; the
completion observer handles failures that never reached routing. The function is
transient and never stored in browser history. Root observes the actual initial
workspace promise to leave its exact failure with startup reporting, preserving
the Router's rejection and reporting independent failures normally.

HistoryService calls the shared Router directly for Back, with the caller's
synchronous empty-history fallback. It observes completion and emits modal cleanup
when a changed URL commits, before awaiting destination readiness. Same-URL
refreshes keep overlays, and committed errors retain a deduplicated fallback. It
keeps no separate stack. LatestListService stores the committed list's name,
non-workspace parameters, query and transient options for Back to List. That
command opens the list in the current workspace; it is not browser Back.

Automatic notFound recovery uses replacement history to avoid retry loops on
Back. Ordinary navigation and unknownError retain their normal history behavior;
unknownError also represents background errors on otherwise valid pages.

## Compatibility

The three patient dashboard/archive aliases remain through September 2, 2027.
Use native named redirect objects; omitted parameters, query and hash are
forwarded by the package. Root/workspace and resolved legacy-flow redirects
explicitly clear query/hash to retain this app's default destinations.

The PDF formservice remains a separate Backbone-router entry point. The shared
Router uses native Navigation when available and otherwise dynamically imports
the official History driver. Other required browser APIs are checked before the
application import. The History-only chunk is excluded from eager preload and
service-worker precache; existing runtime script caching can retain it after use.
First offline use therefore requires a previously cached copy. Preserve
shared/domain stylesheet order when changing area loads.

The main app starts its manual Datadog view before auth, then the Root Application
forwards committed Router Matches before destination handlers fetch data. Both
drivers use changed pathnames as view boundaries and stable route names for later
views. Query, fragment and same-URL refreshes keep the current view. Committed
legacy redirects retain their intermediate attribution, including failures.
Persisted pageshow renews the view and coalesces a matching routed restoration.
Shared forms retain automatic SDK tracking; PDF formservice initialization is
unchanged. HistoryService's full-href Radio notifications remain independent.
Query-only native URL context and Back destination duplicate reporting remain
separate limitations. Do not mirror history or add global error deduplication.

## Tests

Keep application URL/name/positional-argument checks beside area registration,
service adapter contracts beside their services, and existing user journeys in
feature E2E specs. Router matching, keys, redirects and driver conformance are
owned by the upstream package; this repository has no separate router test suite.
