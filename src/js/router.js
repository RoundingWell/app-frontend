import { Router } from '@mnjs/router';
import { Radio } from 'marionette';

import getNavigation from 'js/utils/get-navigation';

const driver = getNavigation() ?
  undefined :
  (await import('@mnjs/router/history')).historyDriver();

const defaultList = workspace => ({
  name: 'worklist',
  params: {
    workspace,
    worklistId: 'owned-by',
  },
  query: {},
  hash: '',
});

// The root and the user's workspaces. Anything else, such as paths the server
// owns, is neither intercepted nor claimed by not-found.
function isAppUrl(url) {
  const { pathname } = url;
  if (pathname === '/' || pathname === '/404' || pathname === '/unknown-error') return true;

  const [, slug] = pathname.split('/');
  return !!Radio.request('workspace', 'find', slug);
}

const router = new Router({
  driver,
  routes: [
    {
      name: 'notFound',
      path: '/404',
    },
    {
      name: 'unknownError',
      path: '/unknown-error',
    },
    {
      name: 'root',
      path: '/',
      redirect: () => defaultList(Radio.request('workspace', 'current').get('slug')),
    },
    // The anonymous scope retains workspace params on unmatched descendants.
    // Feature registrations still mount beneath the named workspace route.
    {
      path: '/:workspace',
      children: [
        {
          name: 'workspace',
          path: '',
          redirect: ({ params }) => defaultList(params.workspace),
        },
      ],
    },
  ],
  owns: isAppUrl,
  notFound: 'notFound',
});

// Match the other runtime exports exposed for console navigation/debugging.
window.router = router;

export default router;

export {
  isAppUrl,
};
