import { Radio } from 'marionette';

import flows from './flows';

const INCLUDE = 'program-flow,program-flow.program,program-flow.program-actions';

context('Flow service request options', function() {
  specify('accepts omitted options and returns the model fetch promise', function() {
    const model = { id: 'flow-id' };
    const fetchModel = cy.stub(flows, 'fetchModel').resolves(model);
    let request;

    expect(() => {
      request = Radio.request('entities', 'fetch:flows:model', model.id);
    }).not.to.throw();

    expect(fetchModel).to.have.been.calledOnceWithExactly(model.id, {
      data: {
        include: INCLUDE,
      },
    });
    expect(request).to.equal(fetchModel.firstCall.returnValue);

    cy.wrap(request).should('equal', model);
  });

  specify('preserves caller options while adding the required includes', function() {
    const controller = new AbortController();
    const data = {
      fields: 'name',
    };
    const options = {
      signal: controller.signal,
      data,
    };
    const fetchModel = cy.stub(flows, 'fetchModel').resolves();

    Radio.request('entities', 'fetch:flows:model', 'flow-id', options);

    expect(fetchModel).to.have.been.calledOnceWithExactly('flow-id', {
      signal: controller.signal,
      data: {
        fields: 'name',
        include: INCLUDE,
      },
    });
    expect(options.data).to.equal(data);
    expect(data).to.deep.equal({ fields: 'name' });
  });
});
