# Tier One Orders app

The existing staff console is now an installable Progressive Web App (PWA).
It uses the same staff accounts, orders, inventory, dealer pages, payment
workflow, shipping, and PrintNode setup as the website.

## Install

### iPhone or iPad

1. Open **Safari** and visit **https://www.tierone.bio/admin/orders**.
2. Sign in with your existing staff account.
3. Tap **Share**, then **Add to Home Screen**. You may need to scroll through
   the Share menu to find it.
4. Leave **Open as Web App** enabled if shown, then tap **Add**.
5. Open the new **T1 Orders** icon. Sign in again if asked: an installed app
   may have its own sign-in session.

### Android

1. Open **Chrome** and visit **https://www.tierone.bio/admin/orders**.
2. Sign in with your staff account.
3. Tap **Install app** on the page if it opens the installation prompt.
   Otherwise use Chrome's **⋮** menu → **Install app** or **Add to Home screen**.
4. Open **T1 Orders** from your home screen.

### Computer

Open the same address in Chrome or Edge and use the browser's install icon in
the address bar. On a Mac in Safari, use **File → Add to Dock**.

## Daily use

- For Shippo shipments, **Orders** shows **Shipped** after a carrier transit
  update and **Delivered** after delivery confirmation. Tap **Refresh** to
  load the latest saved results. Filter by **Delivered** to see completed
  orders, including local handoffs. In **Fulfillment**, check the carrier,
  delivery time when available, and last check time. **Track** opens the
  carrier page. The last check time is when the app looked up the shipment.
- New labels normally get checked within five minutes. Active shipments are
  checked about every 30 minutes, and labels over 60 days old are checked
  daily. Carrier scans may take longer to appear. If tracking is unavailable,
  the order keeps its last known status.
- For multi-lot orders, open **Details** after payment and any required stock
  allocation. The app fills quantities from the oldest receipts first, splitting
  across lots if needed. Edit the quantities or tap **Use oldest first** to
  restore the suggestion. Tap **Save Lot Assignment** to confirm and queue
  the packing slip. Preparing the slip locks the selected lots.
- In **Orders**, search by order number, name, email or phone. Tap **Status**
  to filter the list on your phone. **Clear filters** returns to all orders.
- Tap the customer name or arrow to open an order. **Details** holds items,
  lots, contact information and delivery method. **Payment** holds totals,
  corrections and unpaid cancellation. **Fulfillment** holds packing slips,
  pickup labels, postage and tracking. You can switch sections without losing
  unfinished entries. Finish edits before refreshing or filtering the list.
- The app opens **Orders**. Use **Orders**, **Inventory**, and **Dealers** to
  switch between existing staff tools. **Account** includes the existing
  sign-out control.
- **Install app** includes installation instructions when the browser does not
  provide an in-page installation prompt. It disappears in the installed app.
- An internet connection is required. If a connection drops, the open console
  pauses interaction. After reconnecting, tap **Reload current data** before
  working again. An offline launch displays a generic reconnect screen.
- If the connection failed during a save, check the order's current saved
  state after reloading before repeating the action. A network error cannot
  establish whether the server completed an in-flight operation.
- No order changes are queued offline. The app never places customer orders,
  payment responses, documents, or authenticated pages in its offline cache.
- Website releases load on the next online launch/reload. If an offline-worker
  update is waiting, **Update app** appears. Finish open work before tapping it;
  the app never forces a reload over an open payment or fulfillment form.
- Printing still uses the configured PrintNode computer and printers. Installing
  the app on a phone does not replace that connection.

## New order alerts on iPhone

1. On iOS 16.4 or newer, open **T1 Orders** from your Home Screen and sign in
   with your staff account. Finish any open work and tap **Update app** if shown.
2. Tap **Enable alerts** and choose **Allow**. Only do this on a personal device.
3. Tap **Send test**. Look for “Order alerts are working.” You can repeat this
   under **Alerts on**. Check **Settings → Notifications → T1 Orders** and
   Focus settings if you don't see it.
4. Tap a new order notification to open the app. If you were already working
   in it, finish your edits and tap **View new orders** for a fresh list.

Each installed device opts in separately. Alerts stay on after sign-out. Tap
**Alerts on → Turn off alerts** before handing the device to anyone else.
Only a new order triggers an alert. The alert contains no customer or payment
details. Delivery depends on your phone and network. Existing email alerts
continue independently.

## Implementation and verification

The manifest starts at `/admin/orders`; its `/` display scope keeps the existing
`/login` and account pages inside the installed window. Installation metadata is
advertised only on staff routes and their login/signup redirects. The service
worker's narrower `/admin/` scope handles staff navigations and push events and caches only
`/admin/offline.html`. API requests and mutations go straight to the network.
If an Orders, Inventory, Dealers or Finance page fails to open because of a
temporary connection or server failure, the installed app retries the page once.
A persistent failure shows **Try again** to reopen Orders. This never repeats
a payment, label purchase, print job or other action. The worker also retries
failed downloads of the initial JS and CSS once. If the application never
renders, an independent retry link appears after eight seconds. A server's Retry-After
directive suppresses the automatic retry.

The worker and staff responses use `Cache-Control: no-store`. The offline file
is deliberately stored through the Cache API, rather than an HTTP cache. Bump
the worker's offline-cache version when changing the generic offline document.

Run `npm run verify` before release. It includes worker/cache privacy tests,
installation and update lifecycle checks, a rendered staff installation/offline
journey, existing fulfillment journeys, and build checks for the manifest/icons.
After release, check a real iPhone/Android installation, sign-in, offline launch,
and reconnection. Installation dialogs and standalone OS windows require a real
device/browser check; jsdom cannot verify those OS interfaces.

Browser installation reference:
[MDN: Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).
