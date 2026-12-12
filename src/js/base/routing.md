# Application routing

Use the published `@mnjs/router` package with this app's Marionette runtime.
Read its installed [README](../../../node_modules/@mnjs/router/readme.md) and
[design/API reference](../../../node_modules/@mnjs/router/DESIGN.md) for library
contracts. This document covers application policy.

## Ownership

- `router.js` creates the shared Router and declares root, error and workspace
  URLs. WorkspaceService resolves explicit slugs against current clinician
  memberships. Only startup uses the stored or first workspace as a fallback
  for root or error recovery.
  Features declare their own `routes` alongside `childApps`.
- `areas.js` lists feature permissions, navigation identities and loaders. It
  loads permitted feature classes in the established stylesheet order and
  compiles their native route tables without constructing UI instances.
- AppFrame owns that session registration, which owner destruction unmounts.
  Root constructs a fresh AppFrame for startup; Retry reloads the page.
  Workspace changes do not replace the table.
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

`RouteApp` only supplies the app's cleanup-error reporter. Use `select` for
terminal pages, `mount` for nested route tables, and `switchTo` for explicit domain
operations. Programs List, Dashboard List/Detail and Schedule use `restart: true`
to refetch on dispatch. Region and path-parameter options come from
RouteApplication. Features own domain loading, sidebars and failure presentation.

PatientsApp announces the incoming patient ID, or null for a list, in
`onBeforeRoute` before outgoing patient teardown. This updates dialer patient-link
filtering immediately; it does not change calls or WebSocket subscriptions. Area
stop still clears the dialer context. Only patient-mount startup 410 errors map
to Not Found; Schedule keeps its ordinary error reporting.

## Startup, completion and errors

Use native Navigation only when it exposes `NavigateEvent.signal`; Safari
26.0–26.2 uses the History driver. If `URLPattern` is absent, the main
entrypoint loads the polyfill before importing the app. Native `URLPattern`
skips that import. The independent PDF formservice entry never requests the
polyfill. Other shared router APIs are not polyfilled.

AppFrame starts Nav in its start hook. Root awaits AppFrame's session startup:
AppFrame loads the permitted area classes, prepares the initial WorkspaceApp,
registers area routes, and starts the Router last. WorkspaceApp owns the data
fetch during startup and later navigation, and starts SidebarService with the
borrowed Region in its start hook. The first Match reuses the running workspace
by key. Legacy redirects do not delay application startup once routing is
active.

Feature import failure stops startup before workspace preparation. Root presents
an initial startup failure at the current URL using Account Setup
for 403 or Startup Retry otherwise. It does not start routing after a failed
preparation. Normal route failures keep their route or operation's error policy.

Return required route work explicitly and check Match authority after awaited
domain work. Program action sidebars and workflow lists have independent lifetimes;
route completion waits for the action model, not their presentation. Handle mounted startup
failures through `handleRouteError` with `phase: 'start'`; unexpected detail
failures retain their rejection instead of entering startup recovery.

Patient Interactions is an independently retained child because it owns its
loading/error shell and refreshes itself. Selecting it does not wait for the
first filtered list to render. Other patient content uses normal selection.

A legacy flow redirect looks up the flow with the destination workspace header
before AppFrame selects that workspace. A failed lookup clears the area and sidebar
without starting Patients solely to clear it. Root sends committed Matches to
ErrorApp, which claims the global error destinations. For those commits Root asks
AppFrame to clear the area and sidebar without preparing a workspace. The
outgoing patients area releases its dialer context through its stop hook.

## Navigation callers

Radio navigation takes a registered route name and named parameters. The shared
service fills the current workspace when the route needs one and the caller
omits it. Keep transient worklist and action context in `options.info`; use
`root` to choose the default destination and `notFound` with `history: 'replace'`
to replace an invalid URL. Focus and scroll are manual because Views own them.
`Radio.request('app', 'show:unknownError', status)` uses Root's existing app
channel, which is available before bootstrap. Root notifies `app-error` listeners
synchronously before requesting `unknownError` navigation with `info.status`.
The notification still runs when routing has not started; no commands are queued.

`Radio.request('router', 'navigate', name, params, options)` returns the original
completion promise. `navigate:event` ignores unavailable route names and
observes fire-and-forget rejection using a
per-call reporting function. Root delegates routed errors to that function; the
completion observer handles failures that never reached routing. The function is
transient and never stored in browser history. Startup failures never enter
the route error reporter.

HistoryService calls the shared Router directly for Back, with the caller's
synchronous empty-history fallback. It observes completion and emits modal cleanup
when a changed URL commits, before awaiting destination readiness. Same-URL
refreshes keep overlays. Only committed Matches emit those notifications; rejected
Back completion is still observed and reported. HistoryService keeps no separate
stack. LatestListService stores the committed list's name,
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

The PDF formservice remains a separate Backbone-router entry point. The main
app dynamically imports the official History driver only when needed and checks
other required APIs before importing the application. The History-only chunk is
excluded from eager preload and service-worker precache; runtime script caching
can retain it after use. First offline use requires a previously cached copy.
Preserve shared/domain stylesheet order when changing area loads.

The main app starts its manual Datadog view before auth, then the Root Application
forwards committed Router Matches before destination handlers fetch data. Both
drivers use changed pathnames as view boundaries and stable route names for later
views. Query, fragment and same-URL refreshes keep the current view. Committed
legacy redirects retain their intermediate attribution, including failures.
Persisted pageshow renews the view and coalesces a matching routed restoration.
Older shared bundles that return no view starter from `initRum` keep automatic
SDK tracking, as do shared forms. PDF formservice initialization is unchanged.
HistoryService's full-href Radio notifications remain independent.
Query-only native URL context and Back destination duplicate reporting remain
separate limitations. Do not mirror history or add global error deduplication.

## Tests

Keep service adapter contracts beside their services and user journeys in feature
E2E specs. Router matching, keys, redirects and driver conformance are
owned by the upstream package; this repository has no separate router test suite.
