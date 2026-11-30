# Terminal route selection pilot

This evaluation branch starts from app-frontend #1916 at `ae2d2eff`. It does not change that PR or release the router.

| Route | Result |
| --- | --- |
| Programs List | `select: 'programsAll'` removes the handler and reuses the area's existing start-error handling. |
| Dashboards List and Detail | Both use `select`. The detail ID arrives as a start option without a forwarding handler. The area's error hook keeps list failures on the generic error path and shows the existing alert and list redirect for detail failures. |
| Schedule | Uses `select: 'schedule'`. The Patients area's before-route hook clears dialer context for Schedule and Worklist before the previous list stops. Schedule start failures keep their prior error policy. |
| Worklist | Keeps its handler. One public route name chooses among five children using the validated worklist ID and passes the resolved clinician. A fixed `select` does not replace that mapping. |
| Program Workflows and action/flow routes | Keep their handlers. A sibling sidebar route reuses the running Workflows list, or starts it only on a cold direct link. A `select` list would be stopped before the sidebar handler. The handlers also coordinate ready state and edited-item highlighting. |
| Patient detail, forms and Interactions | Keep their handlers. They coordinate the patient layout, subscriptions, context, custom startup failures, or a retained Interactions feed. |
| Clinicians, area boundaries, and nested patient/program/flow routes | Keep mounts; they have descendant routes. Sidebar handlers and legacy redirects are not terminal child starts. |

Use `select` for a fixed child page that should restart on each dispatch. A `select` route may still need local hooks for feature policy. The pilot uses the experimental `target` error-context field; naming it `select` would describe where it is populated without changing the existing `mount` field. The compiler currently permits sharing a name between `mount` and `select` in either order; that compatibility decision is separate from this app comparison.

## Verification

- The first Programs List pilot passed 891 router tests, targeted TypeScript source and consumer checks, ESM/CJS package smoke, and a matched DOM/lifecycle probe.
- The expanded pilot passed syntax checks and two matched DOM/lifecycle probes on the actual Marionette 5.2.0 and packed 0.3 router. The probes exercise the original and replacement feature shells with stubbed data/leaf Views: list metadata and Region, detail params, query navigation/refresh, detail alert and redirect, list failure, Schedule/patient/worklist transitions, dialer event ordering, and Schedule's previous error handling.
- No full application build or Cypress run. The focused browser follow-up is Programs List, Dashboards List, Dashboard detail and Schedule E2E.

## Experimental build

The local tarball is `@mnjs/router@0.3.0-select-pilot.0`, built from Marionette source at `4e5c36d9e8b19ee4dcab2842e3bca6182be0c5a6` with [the source patch](router-select-source.patch) and [the pilot build script](build-select-pilot.mjs). Apply the patch and run the script from that checkout's root with its build dependencies installed. The tar's SHA256 is `4c258553d3e1beb19e3eb067f8c8140e8e68308208622b20e708784306346541`. This package is only for the pilot.
