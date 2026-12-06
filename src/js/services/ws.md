# Lifecycle-owned websocket resources

The current route owns the existing `subscribe`, `add`, and `unsubscribe`
requests on the `ws` channel. Use them for the page's resource list and
filters. They do not manage ownership for independent children.

Use `subscribe:resources` when a child App or View needs events the page
does not already request:

```js
// Inside an App's onStart or a View's onAttach:
const release = Radio.request('ws', 'subscribe:resources', this, {
  type: 'patients',
  id: patient.id,
});
// Call release() if the child no longer needs it before teardown.
```

Accepts one existing server-supported resource or an array. A resource must
have an `id` and `type` (like the page subscription API). The service puts
page resources and live child requests into one subscription, deduplicated
by type and ID, and preserves the page's filters. A page subscription can
change without dropping its children's requests. Two children can request
the same resource without either one owning the other's subscription.

The returned release function is idempotent. The owner also releases on App
stop, View detach, or destruction. A retained View must acquire again on
reattach. A workspace change discards old child registrations; a child that
stays mounted must acquire again for the new workspace. Reconnect retains
the current workspace's live requests.

This method requests delivery. It doesn't register a message handler,
change server authorization, or add child-specific filters. Continue to use
the entity model or the `ws` channel to listen to events, scoped to the
specific resource and the same owner lifetime. If the page already gets the
events, listen to them without requesting another subscription.
