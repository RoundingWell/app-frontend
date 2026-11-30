# Programs List terminal route pilot

This test-only branch starts from app-frontend #1916 `ae2d2eff`. The normal router PR and npm release are unchanged.

Programs List uses `select: 'programsAll'` instead of a handler that did the same stop/start and error forwarding. Query-only dispatch and refresh still fetch again, leaving the list stops its View, and a failed start still follows Programs' existing error policy. Program detail/flow mounts are unchanged.

The local tarball is `@mnjs/router@0.3.0-select-pilot.0`, built from Marionette source at `4e5c36d9e8b19ee4dcab2842e3bca6182be0c5a6` with [the source patch](router-select-source.patch) and [the pilot build script](build-select-pilot.mjs). On that repo's checkout, apply the patch and run the script from the repository root with its build dependencies installed. Packing is local only. The tar's SHA256 is `4c258553d3e1beb19e3eb067f8c8140e8e68308208622b20e708784306346541`. This is an evaluation package, not a release candidate certified by the upstream build.

Verified: 891 router unit tests, targeted TypeScript source and consumer checks, ESM/CJS package smoke, and one matched ProgramsApp DOM/lifecycle probe against the packed pilot with Marionette 5.2.0. The probe uses stubbed list/details template and data inputs; no Cypress run or full application build was performed.
