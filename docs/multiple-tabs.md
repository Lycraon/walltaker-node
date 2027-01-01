# Multiple browser tabs

Each page document now uses Turbo's Action Cable consumer for both live streams
and browser presence. Previously each document opened two sockets. Tabs retain
independent connections and viewing state; disconnecting one tab leaves other
tabs connected. Reconnection restores both the stream subscriptions and the
tab's desired viewing link.

Repeated username mentions now share an outstanding status request within their
document. Thirty simultaneous mentions of one username make one request instead
of thirty. Completed responses are not cached, failures allow retries, and Turbo
body navigation clears outstanding request sharing. Detached controllers ignore
late responses. Documents do not share status data with other tabs.

Notification, comment sidebar and newsroom controllers remove their document
event listeners when disconnected. The comment sidebar also cancels its pending
initial-load timer. This prevents controller replacements from accumulating
callbacks and references to detached elements.

## Verification

`apps/web/test/multiple-tabs.test.js` exercises three tabs, independent viewing
links, live updates, reconnection, closing one tab, repeated mentions and
repeated controller replacement. It uses the built frontend and a local
WebSocket server. Set `WALLTAKER_TEST_BROWSER` to a Chromium executable when
running the web suite to enable the browser tests:

```sh
WALLTAKER_TEST_BROWSER=/path/to/chromium npm test --prefix apps/web
```

`apps/web/test/user-status.test.js` also checks request sharing, fresh subsequent
lookups, HTTP and network failures, document isolation and navigation races
without a browser.

The browser regression checks fail against the previous frontend: three tabs
open six sockets, thirty mentions make thirty status requests, and fifteen
controller replacements invoke 480 retired callbacks. The updated frontend
uses three sockets, makes one initial status request per document, and invokes
no retired callbacks. These counts measure eliminated work, not an end-to-end
latency benchmark against the deployed site.
