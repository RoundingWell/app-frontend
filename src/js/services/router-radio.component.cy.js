import { Radio } from 'marionette';
import { testScope } from '@mnjs/test/cypress';
import { routeTable } from '@mnjs/router';

import router from 'js/router';

import PatientsApp from 'js/apps/patients/patients-main_app';

import RouterRadioService, { reportRouteError } from './router-radio';
import LatestListService from './latest-list';

function reportingFixture() {
  const browserReport = cy.stub(window, 'reportError');
  const customReport = cy.spy(console, 'error');
  const attempts = [];
  cy.stub(router, 'navigate').callsFake((name, params, options) => {
    const deferred = Promise.withResolvers();
    attempts.push({
      name,
      info: options.info,
      ...deferred,
    });
    return {
      finished: deferred.promise,
    };
  });
  return {
    browserReport,
    customReport,
    attempts,
  };
}

context('RouterRadioService', function() {
  let service;

  beforeEach(function() {
    const scope = testScope();
    router.on('route:error', reportRouteError);
    scope.defer(() => router.off('route:error', reportRouteError));
    scope.defer(router.mount(routeTable(PatientsApp), {
      parent: 'workspace',
      controller: {
        routeTo() {},
      },
    }));
    scope.reply(Radio, 'workspace', 'current', () => ({
      get: () => 'two',
    }));
    service = scope.own(new RouterRadioService());
  });

  specify('supplies the current workspace without changing explicit navigation options', async function() {
    const finished = Promise.resolve(true);
    const navigate = cy.stub(router, 'navigate').returns({ finished });

    expect(Radio.request('router', 'navigate', 'schedule')).to.equal(finished);
    expect(navigate).to.have.been.calledOnceWithExactly('schedule', {
      workspace: 'two',
    }, {
      focusReset: 'manual',
      scroll: 'manual',
    });

    await Radio.request('router', 'navigate:event', 'workspace', { workspace: 'one' });
    expect(navigate.lastCall.args[1]).to.deep.equal({ workspace: 'one' });

    const worklist = { clinicianId: 'clinician-id' };
    await Radio.request('router', 'navigate:event', 'worklist', { worklistId: 'owned-by' }, { info: { worklist } });
    expect(navigate.lastCall.args[1]).to.deep.equal({ workspace: 'two', worklistId: 'owned-by' });
    expect(navigate.lastCall.args[2].info).to.deep.equal({ worklist });

    await Radio.request('router', 'navigate:event', 'notFound', {}, { history: 'replace' });
    expect(navigate.lastCall.args[2].history).to.equal('replace');

    expect(Radio.request('router', 'navigate:event', 'unavailable')).to.equal(undefined);
    expect(navigate).to.have.callCount(4);
  });

  specify('observes Back to List failures once without losing list query or current workspace', async function() {
    testScope().own(new LatestListService());
    const { browserReport, customReport, attempts } = reportingFixture();
    const query = new URLSearchParams('filter=one&filter=two');
    const info = {
      worklist: {
        clinicianId: 'list-owner',
      },
    };
    router.triggerMethod('route', {
      name: 'worklist',
      params: {
        workspace: 'one',
        worklistId: 'owned-by',
      },
      query,
      info,
      meta: {
        isList: true,
      },
    });
    const error = new Error('Back to List failed');

    Radio.request('history', 'go:latestList');
    expect(router.navigate).to.have.been.calledOnce;
    expect(router.navigate.firstCall.args[1]).to.deep.equal({
      workspace: 'two',
      worklistId: 'owned-by',
    });
    expect(router.navigate.firstCall.args[2].query).to.equal(query);
    const attempt = attempts[0];
    expect(attempt.info.worklist).to.equal(info.worklist);
    router.triggerMethod('route:error', error, null, {
      info: attempt.info,
    });
    attempt.reject(error);
    await Promise.allSettled([attempt.promise]);
    expect(customReport).not.to.have.been.called;
    expect(browserReport).to.have.been.calledOnceWithExactly(error);

    Radio.request('history', 'go:latestList');
    attempts[1].reject(error);
    await Promise.allSettled([attempts[1].promise]);
    expect(customReport).to.have.been.calledOnceWithExactly(error);

    Radio.request('history', 'go:latestList');
    attempts[2].resolve(true);
    await Promise.allSettled([attempts[2].promise]);
    expect(customReport).to.have.been.calledOnce;
  });

  specify('reports handled event failures once and preserves later driver failures and public rejections', async function() {
    const { browserReport, customReport, attempts } = reportingFixture();
    const failure = new Error('event navigation failed');
    for (const [name, params] of [['schedule'], ['root'], ['workspace', { workspace: 'two' }]]) {
      const finished = Radio.request('router', 'navigate:event', name, params);
      const attempt = attempts.at(-1);
      const match = name === 'schedule' ?
        {
          name: 'schedule',
        } :
        null;
      router.triggerMethod('route:error', failure, match, {
        info: attempt.info,
      });
      attempt.reject(failure);
      await finished;
    }
    expect(customReport).not.to.have.been.called;
    expect(browserReport).to.have.been.calledThrice;

    const driver = service.navigateEvent('schedule');
    attempts.at(-1).reject(failure);
    await driver;
    expect(customReport).to.have.been.calledOnceWithExactly(failure);

    const success = service.navigateEvent('schedule');
    attempts.at(-1).resolve(true);
    await success;
    expect(customReport).to.have.been.calledOnce;

    const requested = Radio.request('router', 'navigate', 'schedule');
    const publicAttempt = attempts.at(-1);
    expect(requested).to.equal(publicAttempt.promise);
    router.triggerMethod('route:error', failure, null, {
      info: publicAttempt.info,
    });
    publicAttempt.reject(failure);
    await requested.catch(error => expect(error).to.equal(failure));
    expect(browserReport).to.have.callCount(4);
    expect(customReport).to.have.been.calledOnce;
  });

  specify('keeps concurrent event reports associated with their own attempts', async function() {
    const { browserReport, customReport, attempts } = reportingFixture();
    const failure = new Error('shared failure');
    const route = service.navigateEvent('schedule');
    const routeAttempt = attempts.at(-1);
    const driver = service.navigateEvent('schedule');
    const driverAttempt = attempts.at(-1);
    router.triggerMethod('route:error', failure, null, {
      info: routeAttempt.info,
    });
    driverAttempt.reject(failure);
    routeAttempt.reject(failure);
    await Promise.all([route, driver]);
    expect(customReport).to.have.been.calledOnceWithExactly(failure);
    expect(browserReport).to.have.been.calledOnceWithExactly(failure);
    expect(Reflect.ownKeys(routeAttempt.info), 'the transient report token is released').to.deep.equal([]);
    expect(Reflect.ownKeys(driverAttempt.info), 'the driver token is released').to.deep.equal([]);
  });

  specify('reports primitive route failures once and preserves driver and synchronous setup failures', async function() {
    const { browserReport, customReport, attempts } = reportingFixture();
    for (const failure of [undefined, NaN]) {
      const finished = service.navigateEvent('schedule');
      const attempt = attempts.at(-1);
      router.triggerMethod('route:error', failure, null, {
        info: attempt.info,
      });
      attempt.reject(failure);
      await finished;
    }
    expect(customReport).not.to.have.been.called;

    expect(browserReport).to.have.been.calledTwice;
    const driver = service.navigateEvent('schedule');
    attempts.at(-1).reject(undefined);
    await driver;
    expect(customReport).to.have.been.calledOnceWithExactly(undefined);

    const failure = new Error('route failed');
    const unreported = service.navigateEvent('schedule');
    const attempt = attempts.at(-1);
    let thrown;
    attempt.reject(failure);
    await unreported;
    expect(customReport).to.have.been.calledTwice;
    expect(customReport.lastCall.args[0]).to.equal(failure);

    const reportingFailure = new Error('Browser reporter failed');
    browserReport.callsFake(() => {
      throw reportingFailure;
    });
    const fallback = service.navigateEvent('schedule');
    const fallbackAttempt = attempts.at(-1);
    let reportingThrown;
    try {
      router.triggerMethod('route:error', failure, null, {
        info: fallbackAttempt.info,
      });
    } catch(error) {
      reportingThrown = error;
    }
    expect(reportingThrown).to.equal(reportingFailure);
    fallbackAttempt.reject(failure);
    await fallback;
    expect(customReport).to.have.been.calledThrice;
    expect(customReport.lastCall.args[0]).to.equal(failure);

    const setupFailure = new Error('setup failed');
    const navigate = router.navigate;
    navigate.resetBehavior();
    let setupInfo;
    navigate.callsFake((name, params, options) => {
      setupInfo = options.info;
      throw setupFailure;
    });
    try {
      Radio.request('router', 'navigate:event', 'schedule', {}, { info: { entryTarget: 'detail' } });
    } catch(error) {
      thrown = error;
    }
    expect(thrown).to.equal(setupFailure);
    expect(Reflect.ownKeys(setupInfo), 'failed setup releases its token').to.deep.equal(['entryTarget']);
    expect(customReport).to.have.been.calledThrice;
  });
});
