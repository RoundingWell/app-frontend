import Backbone from 'backbone';
import { Radio, Region, View } from 'marionette';
import { testScope } from '@mnjs/test/cypress';
import { version } from 'uuid';

import App from 'js/base/app';

import 'js/entities-service/entities/flows';

import WSService from './ws';

let service;
const clientKey = 'clientKey';
const workspace = 'workspaceId';
const endpoint = 'ws://cypress-websocket/ws';

function deferred() {
  let resolve;
  let reject;
  const promise = new Cypress.Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function getWsResponse(token, options = {}) {
  return {
    statusCode: 200,
    body: {
      data: {
        is_enabled: true,
        endpoint,
        authentication: {
          type: 'connect-token',
          token,
          query_parameter: 'connect_token',
          expires_in: 60,
        },
        ...options,
      },
    },
  };
}

Cypress.Commands.add('startService', () => {
  const startStub = cy.stub().as('startService');

  service.on('start', startStub);

  // Return a promise that resolves when the service starts
  return new Cypress.Promise(resolve => {
    service.once('start', () => service.ws.addEventListener('open', () => resolve(), { once: true }));
    service.send({ name: 'ping' });
  });
});

context('WS Service', function() {
  let scope;
  let workspaceId;

  beforeEach(function() {
    scope = testScope();
    scope.reply(Radio, 'bootstrap', 'currentUser', { clientKey });
    workspaceId = workspace;
    scope.reply(Radio, 'workspace', 'current', () => ({ id: workspaceId }));
    scope.reply(Radio, 'auth', 'getToken', () => 'Bearer token');

    let tokenId = 0;

    cy
      .intercept('GET', '/api/websockets', req => {
        tokenId += 1;
        req.reply(getWsResponse(`connect-token-${ tokenId }`));
      })
      .as('websocketsApi');

    cy.mockWs(endpoint);
    service = scope.own(new WSService());
  });

  specify('Constructing the websocket', function() {
    const testNotConnected = { name: 'SendTest', data: 'NOTCONNECTED' };

    service.send({ name: 'ping' });

    service.on('start', () => {
      const channel = Radio.channel('ws');

      service.ws.readyState = WebSocket.CONNECTING;
      channel.request('send', testNotConnected);
    });

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', testNotConnected);
  });

  specify('reports failed startup and preserves queued messages for another send', function() {
    const message = { name: 'SendAfterFailure' };

    cy.spy(console, 'error').as('startupError');
    cy.intercept('GET', '/api/websockets', { forceNetworkError: true });
    cy.then(() => service.send(message));

    cy
      .get('@startupError')
      .should('have.been.calledOnce')
      .its('firstCall.args.0.message')
      .should('match', /Failed to fetch|NetworkError when attempting to fetch resource\./);

    cy.then(() => {
      expect(service.isRunning()).to.be.false;
    });

    cy.intercept('GET', '/api/websockets', getWsResponse('recovered-start'));
    cy.startService();
    cy
      .get('@wsHandleMessage')
      .should('have.been.calledWith', message);
  });

  specify('reports failed closed-socket restart and preserves queued messages', function() {
    const message = { name: 'SendAfterRestartFailure' };

    cy.startService();
    cy.spy(console, 'error').as('restartError');
    cy.intercept('GET', '/api/websockets', { statusCode: 503, body: { errors: [{ status: '503' }] } });
    cy.then(() => {
      service.ws.readyState = WebSocket.CLOSED;
      service.send(message);
    });

    cy
      .get('@restartError')
      .should('have.been.calledOnce')
      .its('firstCall.args.0.response.status')
      .should('equal', 503);

    cy.intercept('GET', '/api/websockets', getWsResponse('recovered-restart'));
    cy.startService();
    cy
      .get('@wsHandleMessage')
      .should('have.been.calledWith', message);
  });

  specify('Connecting the websocket', function() {
    const channel = Radio.channel('ws');
    const testConnecting = { name: 'SendTest', data: 'CONNECTING' };
    const testOpen = { name: 'SendTest', data: 'OPEN' };

    cy
      .wrap(service)
      .then(() => {
        expect(service.isRunning()).to.be.false;
        channel.request('send', testConnecting);
      });

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', testConnecting)
      .then(() => {
        expect(service.isRunning()).to.be.true;
        channel.request('send', testOpen);
      });

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', testOpen);
  });

  specify('Restarting a closed socket', function() {
    const channel = Radio.channel('ws');

    const closedTest = { id: 'foo', type: 'bar' };

    cy
      .startService()
      .then(() => {
        return new Cypress.Promise(resolve => {
          service.ws.addEventListener('close', () => {
            channel.request('subscribe', closedTest);
            resolve();
          });
          service.ws.close();
        });
      });

    cy
      .get('@startService')
      .should('be.calledTwice');

    cy.get('@wsHandleMessage').should(messages => {
      expect(messages).to.have.been.calledWith({
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources: [closedTest],
          subscriptionVersion: service.subscriptionVersion,
        },
      });
    });
  });

  specify('Message handling', function() {
    const channel = Radio.channel('ws');

    const handler = cy.stub();
    const handler2 = cy.stub();

    cy
      .startService()
      .then(() => {
        service.listenTo(channel, 'message', handler);
        service.listenTo(channel, 'message:flows', handler2);

        channel.request('subscribe', {});
      });

    cy
      .then(() =>
        cy.sendWs({
          category: 'Test',
          resource: { id: 'id', type: 'flows' },
          subscription_version: service.subscriptionVersion,
        }))
      .then(() => {
        expect(handler).to.be.calledOnce;
        const callArgs = handler.getCall(0).args;
        expect(callArgs[0].category).to.equal('Test');
        expect(callArgs[1].type).to.equal('flows');
        expect(handler2).to.be.calledOnce;
      });

    // subscription_version intentionally left undefined to test that message is still handled
    cy
      .then(() => {
        handler.reset();
        handler2.reset();

        cy.sendWs({ category: 'Test' });
      })
      .then(() => {
        expect(handler).to.be.calledOnce;
        expect(handler2).to.not.be.called;
      });

    // should not handle this message because subscription_version doesn't match
    cy
      .then(() => {
        handler.reset();
        handler2.reset();

        cy.sendWs({
          category: 'Test',
          subscription_version: 'stale-version',
        });
      })
      .then(() => {
        expect(handler).to.not.be.called;
        expect(handler2).to.not.be.called;
      });
  });

  specify('Replaces managed additions and keeps them through pending stop', function() {
    cy.then(async() => {
      const channel = Radio.channel('ws');
      const firstCollection = new Backbone.Collection();
      const collection = new Backbone.Collection();
      const model = new Backbone.Model({ id: 'flow-id' });
      const pendingModel = new Backbone.Model({ id: 'pending-flow-id' });
      const stoppedModel = new Backbone.Model({ id: 'stopped-flow-id' });
      const app = new Backbone.Model();

      model.type = 'flows';
      pendingModel.type = 'flows';
      stoppedModel.type = 'flows';
      app.isRunning = cy.stub().returns(true);
      cy.stub(model, 'fetch').resolves(model);
      cy.stub(pendingModel, 'fetch').resolves(pendingModel);
      cy.stub(stoppedModel, 'fetch').resolves(stoppedModel);

      service.manageAdd(app, firstCollection, 'flows');
      scope.defer(service.manageAdd(app, collection, 'flows'));
      channel.trigger('message:flows', { category: 'ResourceCreated' }, model);
      await Cypress.Promise.resolve();

      expect(firstCollection).to.have.length(0);
      expect(collection.get(model)).to.equal(model);

      app.trigger('before:stop');
      channel.trigger('message:flows', { category: 'ResourceCreated' }, pendingModel);
      await Cypress.Promise.resolve();

      expect(collection.get(pendingModel)).to.equal(pendingModel);

      app.trigger('stop');
      channel.trigger('message:flows', { category: 'ResourceCreated' }, stoppedModel);
      await Cypress.Promise.resolve();

      expect(stoppedModel.fetch).to.not.be.called;
    });
  });

  specify('Releases one managed result without canceling other owners or resource types', function() {
    cy.then(async() => {
      const channel = Radio.channel('ws');
      const app = scope.own(new App());
      const otherApp = scope.own(new App());
      const actions = new Backbone.Collection();
      const flows = new Backbone.Collection();
      const otherActions = new Backbone.Collection();
      const action = new Backbone.Model({ id: 'pending-action' });
      const flow = new Backbone.Model({ id: 'retained-flow' });
      const actionFetch = deferred();
      const otherActionFetch = deferred();
      scope.defer(() => {
        app.stop();
        otherApp.stop();
        actionFetch.resolve(action);
        otherActionFetch.resolve(action);
        return Promise.all([actionFetch.promise, otherActionFetch.promise]);
      });
      action.type = 'patient-actions';
      flow.type = 'flows';
      const fetchAction = cy.stub(action, 'fetch');
      fetchAction.onFirstCall().returns(actionFetch.promise);
      fetchAction.onSecondCall().returns(otherActionFetch.promise);
      cy.stub(flow, 'fetch').resolves(flow);
      cy.stub(service, '_subscribe');
      await app.start();
      await otherApp.start();

      const releaseActions = channel.request('manage:add', app, actions, 'patient-actions');
      channel.request('manage:add', app, flows, 'flows');
      channel.request('manage:add', otherApp, otherActions, 'patient-actions');
      channel.trigger('message:patient-actions', { category: 'ResourceCreated' }, action);
      const previousSignal = fetchAction.firstCall.args[0].signal;
      const otherOwnerSignal = fetchAction.secondCall.args[0].signal;

      releaseActions();
      releaseActions();
      expect(previousSignal.aborted).to.be.true;
      expect(otherOwnerSignal.aborted).to.be.false;
      actionFetch.resolve(action);
      await Cypress.Promise.resolve();
      expect(actions).to.have.length(0);
      expect(service.resources).to.have.length(0);

      channel.trigger('message:flows', { category: 'ResourceCreated' }, flow);
      otherActionFetch.resolve(action);
      await Cypress.Promise.resolve();
      expect(flows.get(flow)).to.equal(flow);
      expect(otherActions.get(action)).to.equal(action);
      expect(service.resources.pluck('id')).to.have.members([flow.id, action.id]);

      // An old release handle must not remove a newer same-type registration.
      const replacement = new Backbone.Collection();
      channel.request('manage:add', app, replacement, 'patient-actions');
      releaseActions();
      fetchAction.resolves(action);
      channel.trigger('message:patient-actions', { category: 'ResourceCreated' }, action);
      await Cypress.Promise.resolve();
      expect(replacement.get(action)).to.equal(action);
    });
  });

  specify('Aborts a pending managed addition synchronously on stop', function() {
    cy.then(async() => {
      const channel = Radio.channel('ws');
      const collection = new Backbone.Collection();
      const model = new Backbone.Model({ id: 'flow-id' });
      const fetch = deferred();
      const app = scope.own(new App());
      scope.defer(() => {
        app.stop();
        fetch.resolve(model);
        return Promise.allSettled([fetch.promise]);
      });

      model.type = 'flows';
      cy.stub(model, 'fetch').returns(fetch.promise);

      await app.start();
      service.manageAdd(app, collection, 'flows');

      channel.trigger('message:flows', { category: 'ResourceCreated' }, model);

      expect(model.fetch).to.be.calledOnce;
      expect(model.fetch.firstCall.args[0].signal.aborted).to.be.false;

      expect(app.stop()).to.equal(true);

      expect(model.fetch.firstCall.args[0].signal.aborted).to.be.true;

      fetch.reject(new DOMException('The operation was aborted', 'AbortError'));
      await Cypress.Promise.resolve();

      expect(collection.get(model)).to.be.undefined;
    });
  });

  specify('Heartbeat', function() {
    service.HEART_BEAT_INTERVAL = 10;

    cy
      .startService();

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', { name: 'ping' })
      .sendWs({ name: 'pong' });
  });

  specify('Clearing timers on stop', function() {
    const channel = Radio.channel('ws');
    const resource = { id: 'foo', type: 'bar' };

    cy
      .startService()
      .then(() => {
        service.HEART_BEAT_INTERVAL = 10;
        cy.spy(service, 'sendData').as('sendData');
      });

    cy.clock();
    cy
      .then(() => {
        channel.request('subscribe', resource);
      })
      .get('@sendData')
      .should('be.calledOnce')
      .then(() => {
        service.stop();
        service.sendData.resetHistory();
      });

    cy
      .tick(10)
      .get('@sendData')
      .should('not.be.called');
  });

  specify('Subscribing', function() {
    const notifications = [
      { id: 'foo', type: 'bar' },
      { id: 'foo2', type: 'bar2' },
      { id: 'foo3', type: 'bar3' },
      { id: 'foo4', type: 'bar4' },
    ];

    function testData(resources) {
      return {
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources,
          subscriptionVersion: Cypress.sinon.match.string,
        },
      };
    }

    const channel = Radio.channel('ws');

    const TestModel = Backbone.Model.extend({ type: 'bar' });

    channel.request('subscribe', new TestModel({ id: 'foo', foo: true }));

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', testData([notifications[0]]))

      .then(() => {
        expect(version(service.subscriptionVersion)).to.equal(7);
        channel.request('add', notifications[1]);
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', testData([notifications[0], notifications[1]]))

      .then(() => {
        channel.request('subscribe', notifications[2]);
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', testData([notifications[2]]))

      .then(messages => {
        messages.resetHistory();
        channel.request('unsubscribe', notifications[2]);
      })
      .get('@wsHandleMessage')
      .should('have.been.calledOnceWithExactly', testData([]))

      .then(() => {
        channel.request('subscribe', [notifications[3]]);
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', testData([notifications[3]]))

      .then(() => {
        channel.request('add', [notifications[0], notifications[1]]);
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', testData([notifications[3], notifications[0], notifications[1]]))

      .then(messages => {
        messages.resetHistory();
        channel.request('unsubscribe', [notifications[3]]);
      })
      .get('@wsHandleMessage')
      .should('have.been.calledOnceWithExactly', testData([notifications[0], notifications[1]]));
  });

  specify('keeps page filters and shared resources while Apps acquire and release their own subscriptions', function() {
    const channel = Radio.channel('ws');
    const pagePatient = { type: 'patients', id: 'page' };
    const nextPatient = { type: 'patients', id: 'next-page' };
    const shared = { type: 'interactions', id: 'shared' };
    const sameId = { type: 'flows', id: shared.id };
    const filters = { actions: { status: ['active'] } };
    const first = scope.own(new App());
    const second = scope.own(new App());
    let releaseFirst;
    let releaseSecond;

    function expectSubscription(resources, expectedFilters) {
      cy.get('@wsHandleMessage').should(messages => {
        const subscriptions = messages.args.map(([message]) => message)
          .filter(message => message.name === 'Subscribe');

        expect(subscriptions.at(-1)?.data).to.deep.equal({
          clientKey,
          workspace,
          resources,
          subscriptionVersion: service.subscriptionVersion,
          ...(expectedFilters && { filters: expectedFilters }),
        });
      });
    }

    cy.startService().then(async() => {
      await first.start();
      await second.start();
      channel.request('subscribe', pagePatient, { filters });
      releaseFirst = channel.request('subscribe:resources', first, [pagePatient, shared, sameId]);
      releaseSecond = channel.request('subscribe:resources', second, shared);
    });
    expectSubscription([pagePatient, shared, sameId], filters);

    cy.then(() => channel.request('subscribe', nextPatient, { filters }));
    expectSubscription([nextPatient, pagePatient, shared, sameId], filters);

    cy.then(() => first.stop());
    expectSubscription([nextPatient, shared], filters);

    cy.then(() => {
      releaseFirst();
      releaseSecond();
      releaseSecond();
    });
    expectSubscription([nextPatient], filters);
  });

  specify('releases a retained View when its Region detaches it', function() {
    const channel = Radio.channel('ws');
    const resource = { type: 'interactions', id: 'preview' };

    cy.startService().then(() => {
      const el = document.createElement('div');
      document.body.append(el);
      scope.defer(() => el.remove());
      const region = scope.own(new Region({ el }));
      const view = scope.own(new View({ template: false }));
      region.show(view);
      channel.request('subscribe:resources', view, resource);

      cy.get('@wsHandleMessage').should(messages => {
        expect(messages.lastCall.args[0].data.resources).to.deep.equal([resource]);
      });
      cy.then(() => {
        expect(region.detachView()).to.equal(view);
        expect(view.isDestroyed()).to.be.false;
      });
    });

    cy.get('@wsHandleMessage').should(messages => {
      expect(messages.lastCall.args[0].data.resources).to.deep.equal([]);
    });
  });

  specify('drops old workspace scopes without reviving them on return', function() {
    const channel = Radio.channel('ws');
    const app = scope.own(new App());
    const resource = { type: 'interactions', id: 'old-patient' };
    let release;

    cy.startService().then(async() => {
      await app.start();
      release = channel.request('subscribe:resources', app, resource);
    });
    cy.get('@wsHandleMessage').should(messages => {
      expect(messages.lastCall.args[0].data.resources).to.deep.equal([resource]);
    }).then(() => {
      workspaceId = 'another-workspace';
      Radio.channel('workspace').trigger('change:workspace', { id: workspaceId });
    });

    cy.get('@wsHandleMessage').should(messages => {
      const data = messages.lastCall.args[0].data;
      expect(data.workspace).to.equal('another-workspace');
      expect(data.resources).to.deep.equal([]);
    }).then(() => {
      workspaceId = workspace;
      Radio.channel('workspace').trigger('change:workspace', { id: workspaceId });
      release();
      channel.request('subscribe', []);
    });

    cy.get('@wsHandleMessage').should(messages => {
      const data = messages.lastCall.args[0].data;
      expect(data.workspace).to.equal(workspace);
      expect(data.resources).to.deep.equal([]);
    });
  });

  specify('reconnects when only a lifecycle resource is subscribed', function() {
    const channel = Radio.channel('ws');
    const app = scope.own(new App());
    const resource = { type: 'interactions', id: 'preview' };

    cy.startService().then(async() => {
      await app.start();
      channel.request('subscribe:resources', app, resource);
    });
    cy.get('@wsHandleMessage').should(messages => {
      expect(messages.lastCall.args[0].data.resources).to.deep.equal([resource]);
    }).then(() => service.ws.close());

    cy.get('@startService').should('be.calledTwice');
    cy.get('@websocketsApi.all').should('have.length', 2);
    cy.get('@wsHandleMessage').should(messages => {
      const subscriptions = messages.args.map(([message]) => message)
        .filter(message => message.name === 'Subscribe');

      expect(subscriptions).to.have.length(2);
      expect(subscriptions[1].data.resources).to.deep.equal([resource]);
      expect(subscriptions[1].data.subscriptionVersion).not.to.equal(subscriptions[0].data.subscriptionVersion);
    });
  });

  specify('Subscribing with filters and no resources', function() {
    const channel = Radio.channel('ws');
    const filters = {
      category: 'Action',
      status: ['active'],
    };

    channel.request('subscribe', [], { filters });

    cy
      .get('@wsHandleMessage')
      .should('be.calledWith', {
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources: [],
          subscriptionVersion: Cypress.sinon.match.string,
          filters,
        },
      });
  });

  specify('Resubscribing filter-only subscriptions after socket close', function() {
    const channel = Radio.channel('ws');
    const filters = {
      category: 'Flow',
      status: ['active'],
    };
    let subscriptionVersion;

    cy
      .startService()
      .then(() => {
        service.RECONNECT_BASE_DELAY = 1000;
        cy.stub(Math, 'random').returns(0);
        channel.request('subscribe', [], { filters });
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', {
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources: [],
          subscriptionVersion: Cypress.sinon.match.string,
          filters,
        },
      })
      .then(() => {
        subscriptionVersion = service.subscriptionVersion;
      });

    cy.clock();
    cy.then(() => {
      service.ws.readyState = WebSocket.CLOSED;
      service.onClose();
    });

    cy
      .get('@startService')
      .should('be.calledOnce')
      .tick(999)
      .get('@startService')
      .should('be.calledOnce')
      .tick(1);

    cy
      .get('@startService')
      .should('be.calledTwice')
      .then(() => {
        expect(service.pendingMessages).to.deep.equal([{
          name: 'Subscribe',
          data: {
            clientKey,
            workspace,
            resources: [],
            subscriptionVersion: service.subscriptionVersion,
            filters,
          },
        }]);
        expect(service.subscriptionVersion).to.not.equal(subscriptionVersion);
      });
  });

  specify('Skipping reconnect without active subscriptions', function() {
    const channel = Radio.channel('ws');

    cy
      .startService()
      .then(() => {
        service.RECONNECT_BASE_DELAY = 1000;
        channel.request('subscribe', []);
      });

    cy.clock();
    cy
      .then(() => {
        service.ws.readyState = WebSocket.CLOSED;
        service.onClose();
        // No subscription, so no reconnect was scheduled.
        expect(service.reconnect).to.be.null;
      })
      .tick(1000)
      .get('@startService')
      .should('be.calledOnce');
  });

  specify('Applying reconnect backoff and jitter', function() {
    service.RECONNECT_BASE_DELAY = 1000;
    service.RECONNECT_MAX_DELAY = 3000;

    // Jitter spans [0, RECONNECT_BASE_DELAY); 0.5 => +500.
    cy
      .stub(Math, 'random')
      .returns(0.5);

    service.reconnectAttempts = 0;
    expect(service._getReconnectDelay()).to.equal(1500);

    service.reconnectAttempts = 1;
    expect(service._getReconnectDelay()).to.equal(2500);

    // Backoff is capped at RECONNECT_MAX_DELAY.
    service.reconnectAttempts = 2;
    expect(service._getReconnectDelay()).to.equal(3500);

    service.reconnectAttempts = 8;
    expect(service._getReconnectDelay()).to.equal(3500);
  });

  specify('Resetting backoff and clearing a pending reconnect when the socket opens', function() {
    cy
      .startService()
      .then(() => {
        service.RECONNECT_BASE_DELAY = 1000;
        service.reconnectAttempts = 3;
        cy.spy(service, '_subscribe').as('_subscribe');
      });

    cy.clock();
    cy.then(() => {
      service.startReconnect();
      expect(service.reconnect).to.not.be.null;

      // A successful (re)open resets backoff and cancels the pending reconnect.
      service.onOpen();
      expect(service.reconnectAttempts).to.equal(0);
      expect(service.reconnect).to.be.null;
    });

    cy
      .tick(1000)
      .get('@_subscribe')
      .should('not.be.called');
  });

  specify('Ignoring empty filters without subscribed resources', function() {
    const channel = Radio.channel('ws');

    cy
      .startService()
      .then(() => {
        service.RECONNECT_BASE_DELAY = 1000;
        cy.stub(Math, 'random').returns(0);
        channel.request('subscribe', [], { filters: {} });
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', {
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources: [],
          subscriptionVersion: Cypress.sinon.match.string,
        },
      });

    cy.clock();
    cy.then(() => {
      cy.spy(service, 'restart').as('restartService');
      service.ws.addEventListener('close', cy.stub().as('socketClosed'), { once: true });
      service.ws.close();
    });

    // Observe the actual close before advancing through a full reconnect delay.
    cy
      .tick(1000)
      .get('@socketClosed')
      .should('have.been.calledOnce')
      .tick(1000)
      .get('@restartService')
      .should('not.have.been.called')
      .get('@startService')
      .should('be.calledOnce')
      .then(() => {
        expect(service.reconnect).to.be.null;
      });
  });

  specify('Clearing filters before reconnecting resource subscriptions', function() {
    const channel = Radio.channel('ws');
    const resource = { id: 'foo', type: 'bar' };

    cy
      .startService()
      .then(() => {
        channel.request('subscribe', [], {
          filters: {
            category: 'Action',
          },
        });
      })
      .get('@wsHandleMessage')
      .should('be.calledWith', {
        name: 'Subscribe',
        data: {
          clientKey,
          workspace,
          resources: [],
          subscriptionVersion: Cypress.sinon.match.string,
          filters: {
            category: 'Action',
          },
        },
      })
      .then(() => {
        channel.request('subscribe', resource);
      })
      .get('@wsHandleMessage')
      .should(spy => {
        expect(spy.lastCall.args[0]).to.deep.equal({
          name: 'Subscribe',
          data: {
            clientKey,
            workspace,
            resources: [resource],
            subscriptionVersion: service.subscriptionVersion,
          },
        });
      })
      .then(() => {
        service.ws.close();
      });

    cy
      .get('@startService')
      .should('be.calledTwice')
      .get('@wsHandleMessage')
      .should(messages => {
        expect(messages.lastCall.args[0]).to.deep.equal({
          name: 'Subscribe',
          data: {
            clientKey,
            workspace,
            resources: [resource],
            subscriptionVersion: service.subscriptionVersion,
          },
        });
      });
  });

  specify('websocket config request includes normal auth', function() {
    cy.startService();

    cy
      .wait('@websocketsApi')
      .then(({ request }) => {
        expect(request.headers.authorization).to.equal('Bearer token');
        expect(request.headers.workspace).to.equal(workspace);
        expect(request.headers['client-key']).to.equal(clientKey);
      });
  });

  specify('connect token added to websocket URL', function() {
    cy
      .startService()
      .then(() => {
        const url = new URL(service.ws.url);

        expect(url.searchParams.get('connect_token')).to.equal('connect-token-1');
        expect(url.toString()).to.not.include('Bearer');
      });
  });

  specify('reconnecting fetches a fresh connect token', function() {
    const channel = Radio.channel('ws');

    cy
      .startService()
      .then(() => {
        channel.request('subscribe', { id: 'foo', type: 'bar' });
        service.ws.close();
      });

    cy
      .get('@startService')
      .should('be.calledTwice')
      .then(() => {
        const url = new URL(service.ws.url);

        expect(url.searchParams.get('connect_token')).to.equal('connect-token-2');
      });

    cy
      .get('@websocketsApi.all')
      .should('have.length', 2);
  });

  specify('websocket auth does not use Sec-WebSocket-Protocol', function() {
    cy
      .startService()
      .then(() => {
        expect(service.ws.protocol).to.equal('');
      });
  });
});

/* eslint-disable-next-line */
context('WS Service - Disabled', function() {
  let scope;

  beforeEach(function() {
    scope = testScope();
    scope.reply(Radio, 'bootstrap', 'currentUser', { clientKey });
    scope.reply(Radio, 'workspace', 'current', { id: workspace });
    scope.reply(Radio, 'auth', 'getToken', () => 'Bearer token');

    cy
      .intercept('GET', '/api/websockets', getWsResponse('disabled-token', { is_enabled: false }))
      .as('websocketsApiDisabled');

    cy.mockWs(endpoint);
  });

  specify('settles disabled startup without constructing a socket', function() {
    cy.then(async() => {
      const disabledService = scope.own(new WSService());

      expect(await disabledService.start(), 'disabled startup settled').to.be.true;
      expect(disabledService.ws, 'disabled startup must not construct a socket').to.deep.equal({});

      Radio.request('ws', 'subscribe', { id: 'foo', type: 'bar' });

      expect(disabledService.ws, 'disabled subscription must not construct a socket').to.deep.equal({});

      disabledService.stop();
      expect(disabledService.isRunning()).to.be.false;

      expect(await disabledService.start(), 'disabled reentry settled').to.be.true;
      expect(disabledService.ws, 'disabled reentry must not construct a socket').to.deep.equal({});
    });

    cy
      .get('@websocketsApiDisabled.all')
      .should('have.length', 2);
  });

  specify('allows another managed addition after a fetch fails', function() {
    cy.then(async() => {
      const app = scope.own(new App());
      const collection = new Backbone.Collection();
      const model = new Backbone.Model({ id: 'retry-flow' });
      model.type = 'flows';
      const fetch = cy.stub(model, 'fetch');
      fetch.onFirstCall().rejects(new Error('Network unavailable'));
      fetch.onSecondCall().resolves(model);
      await app.start();
      const retryService = scope.own(new WSService());
      retryService.manageAdd(app, collection, 'flows');
      Radio.trigger('ws', 'message:flows', { category: 'ResourceCreated' }, model);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(collection).to.have.length(0);
      Radio.trigger('ws', 'message:flows', { category: 'ResourceCreated' }, model);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(collection.get(model)).to.equal(model);
    });
  });
});
