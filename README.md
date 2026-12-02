# Wise Granola Goods — website + Square (sandbox)

Market-pickup ordering with a Monday 6:00 AM (California) order deadline, a
pickup calendar for your three markets, Wise Members (Square Subscriptions),
and Square payments. Sandbox = fake money only.

---

## What's in the folder

| Path | What it is |
|---|---|
| `public/index.html` | The website (one page, same look as your template) |
| `public/css/site.css` | All styles (your original colors and fonts) |
| `public/js/app.js` | Shop, bag drawer, Club helper, checkout |
| `public/js/schedule.js` | **All** deadline/calendar rules (Mon 6 AM PT cutoff, Thu/Fri pickup, Thu shipping) |
| `public/js/shipping.js` | Shipping fee ($9, free over $45) and US address rules, shared by site + server |
| `public/order.html` + `public/js/order.js` + `api/my-order.js` | **Change my order** page — customers change or cancel until the deadline |
| `api/capture.js` | Charges held cards after the Monday deadline (Vercel runs it every Monday) |
| `lib/email.js` | Optional order email (address + "Change my order" link) — needs Resend |
| `public/js/club.js` | Works out which Wise Member box the bag matches and what to add |
| `public/js/payments.js` | Square Web Payments SDK (card, Google Pay, Apple Pay, Cash App Pay, ACH, gift card) |
| `config/products.js` | **Edit prices, sizes, flavors, Wise Member boxes here** |
| `config/business.js` | **Edit markets, addresses, hours, on/off switches here** |
| `api/config.js` `api/order.js` `api/subscribe.js` | Server endpoints (talk to Square) |
| `lib/square.js` | The only file that calls Square |
| `scripts/locations.js` | Prints your Square location ID |
| `scripts/seed-catalog.js` | Creates products, photos and Member plans in Square |
| `server.js` | Runs everything on your computer |
| `public/admin.html` + `api/admin.js` | Owner Orders page (live, password-protected) |
| `public/js/admin-tools.js` + `api/admin-order.js` | Orders page: **add orders yourself**, mark paid / ready / picked up / cancel |
| `api/closures.js` + `lib/closures.js` | **Closed days** (holidays) you add live on the Orders page |
| `public/js/admin-prices.js` + `api/admin-prices.js` + `lib/prices.js` | Orders page → **Prices**: change bag prices, Club discounts and shipping. Updates Square first (product prices edited in place; Wise Member boxes get new plans because Square can't edit a plan's price), then the website. Existing Wise Members keep their price unless you tick "move existing members" (active members switch at their next charge; members whose first charge hasn't happened get a new subscription with the same card and start date). Saved prices sit on top of `config/products.js`, so they need storage like closed days (Upstash on Vercel) |
| `public/costs.html` + `public/js/costs.js` | Owner **Costs** page (`/costs`): this week's and next week's orders with estimated costs, Square fees and profit, plus a price playground with charts. Cost estimates live in `COSTS` in `config/business.js` — replace them with your real numbers |
| `public/js/preorder-addon.js` | **Preorder mode (until January 2027).** Turns every buy/checkout button into "Coming soon", adds the "Reserve your batch" section and a one-time popup, and sends signups to a Google Sheet. See [Preorders](#preorders-until-january-2027) |
| `lib/store.js` | Where live settings are saved (Upstash Redis online, a file on your computer) |
| `lib/orders.js` | Creates/updates pickup and shipping orders in Square, holds and charges payments |

No packages to install — it only needs Node.js.

---

## Setup on Windows (PowerShell)

### 1. Install Node.js
Download the **LTS** version from https://nodejs.org and install it. Then open
**PowerShell** and check:

```powershell
node -v
```
You should see `v20.6` or newer (v22 is ideal).

> If PowerShell later says *"running scripts is disabled on this system"* when you
> type `npm`, run this once and answer **Y**:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

### 2. Open the project folder
Unzip `wise-granola-goods.zip` somewhere easy, for example your Documents folder:

```powershell
cd $HOME\Documents\wise-granola-goods
```

### 3. Add your Square keys (private `.env` file)

```powershell
Copy-Item .env.example .env
notepad .env
```

In Notepad, fill in:

```
SQUARE_ENVIRONMENT=sandbox
SQUARE_APPLICATION_ID=sandbox-sq0idb-GXEFmW2Qudnadt9IdBAEyA
SQUARE_ACCESS_TOKEN=<paste your sandbox access token>
SQUARE_LOCATION_ID=<leave for now — step 4>
ADMIN_PASSWORD=<make up a long password for your Orders page>
```

Save and close. **Never share `.env` or upload it to GitHub** (it's already in `.gitignore`).
The access token lives only on the server; the website never sees it.

### 4. Get your location ID

```powershell
npm run locations
```
Copy the ACTIVE location's ID into `.env` as `SQUARE_LOCATION_ID=...`, then save.

### 5. (Optional) Add product photos
Put JPG/PNG files in `scripts\images\` named `original.jpg`, `pumpkin.jpg`,
`acai.jpg`, `golddust.jpg` (or per size, e.g. `original_bag12.jpg`).
You can also skip this and add photos later in the Square Dashboard.
Until then the site shows free stock photos from Unsplash (Unsplash License: free for
commercial use, no credit required), saved in `public\img\`. A Square photo always
replaces the stock one. To swap the hero/about/gallery photos, replace the files in
`public\img\` with your own, keeping the same names (best: photos of your actual granola).

### 6. Create your products and Member plans in Square

```powershell
npm run seed
```
This creates 4 products (Original Honey, Pumpkin Spice, Acai, Gold Dust) with
every size and price, plus Wise Members plan with 10 options
(5 boxes × every 2 weeks / monthly). It saves the Square IDs to
`config\square-ids.json`.

### 7. Start the website

```powershell
npm start
```
Open **http://localhost:3000**. Press `Ctrl+C` in PowerShell to stop it.

---

## Test a one-time order (sandbox)

1. Add a bag, open **Bag**, click **Checkout**.
2. Choose **Pay online now**, a market **or Ship to me**, a highlighted date, your name and email
   (and an address when shipping).
3. Tick the pickup-policy box and pay with a Square test value:

| Method | What to use |
|---|---|
| Card | `4111 1111 1111 1111`, any future date, CVV `111`, any ZIP |
| Bank (ACH) | In the Plaid window: username `user_good`, password `pass_good` |
| Cash App Pay | Scan the QR code with your **phone camera** (sandbox) |
| Google Pay | Use the test card Google Pay shows in test mode |
| Gift card | Use a sandbox gift card number from Square's test values page: https://developer.squareup.com/docs/testing/test-values |
| Apple Pay | Needs a real domain + Safari (see "Going live") |

4. Also try **Pay in person at pickup** — it creates the order in Square with
   "PAY IN PERSON AT PICKUP" in the note and no charge. (Shipping always pays online.)
5. On the confirmation, click **Change my order** — add or remove bags, change the
   date or address, or cancel. Adding bags asks for a card for just the extra.

**See it in Square:** go to https://developer.squareup.com/apps → **Sandbox test
accounts** → **Open in Square Dashboard**. Check **Orders** (pickup orders with
date and market), **Transactions**, **Customers** and **Items**.

## Test a Wise Members subscription

1. In **Wise Members** section click **Build this box** (or add 2 × 8 oz bags —
   the bag will say "Your bag is a Two-Flavor box").
2. Choose **Wise Members**, pick how often, and change one bag to Pumpkin Spice.
3. **Continue to member sign-up** → market → first pickup date → details → tick
   both boxes → card `4111 1111 1111 1111` → **Join — $XX per box**.
4. In the sandbox Square Dashboard check **Customers** (box details are in the
   customer note) and **Subscriptions**. Billing starts on the Monday of the
   first pickup week.

---

## How the rules work

- **Order deadline:** every Monday 6:00 AM `America/Los_Angeles` (daylight saving
  handled automatically). The site and the server use the same rule
  (`public/js/schedule.js`), so a late order can't sneak in.
- **Weekly rhythm:** buy ingredients Monday, bake Wednesday, ship Thursday morning.
- **Pickup dates:** Thursday (Market Thursday) and Friday (La Mesa Village Farmers
  Market), 3–7 PM, up to 4 weeks ahead.
- **Shipping:** customers pick any Thursday up to 12 weeks ahead (`SHIPPING.weeksAhead`) — that is the **ship** date; it arrives 2–10 days later depending on distance from San Diego (`SHIPPING.arrivalDays`). Shipped Thursday morning, $9, free when the granola adds up to $45 or more
  (`SHIPPING` in `config/business.js` explains the math). US addresses only.
  The address goes on the Square order (Shipment), the payment, the Orders page,
  the receipt and the email. Square shows the fee as a "Shipping" line.
- **Changing an order:** card, Google Pay and Apple Pay are **held** at checkout and
  **charged at the Monday 6 AM deadline**, so customers can change bags, date,
  market or address (or cancel, never charged) until then. Square holds a card
  for at most 7 days, so orders for later weeks are charged right away; those can
  still change date/address, or cancel for a full refund. Cash App, bank and gift
  card are charged right away too. Switching between pickup and shipping makes a
  new order code (Square allows one delivery per order) and releases the old hold.
- **Charging held cards:** `/api/capture` runs every Monday on Vercel (needs
  `CRON_SECRET`, see part B) and every time you open `/admin`. Marking an order
  **Shipped** or **Picked up** also charges it.
- **2-week policy:** shown on the site, required at checkout, and written into
  each Square order's pickup note.
- **Jars and refills:** listed as "In person only" and blocked by the server for
  online orders. They're still in your Square catalog for your market register.
- **Members-only flavors:** locked in the shop; selectable only inside a Wise Member box.
  The server re-checks this.

## Changing things later

| To change… | Edit | Then |
|---|---|---|
| Prices, sizes, flavors, Wise Member boxes | `config/products.js` | `npm run seed -- --force`, restart (`npm start`) |
| Market names, addresses, hours | `config/business.js` | restart |
| Shipping fee, free-shipping amount, ship day | `SHIPPING` in `config/business.js` | restart |
| Turn off shipping | `FEATURES.shipping = false` | restart |
| Payment methods shown | `FEATURES.paymentMethods` in `config/business.js` | restart |
| Turn off "pay in person" | `FEATURES.payInPerson = false` | restart |
| Product photos | Square Dashboard → **Items** → pick item → click the image | shows on the site within 5 minutes |

`--force` creates a fresh set of products in Square; delete the old ones in the
Square Dashboard if you want a clean list. Existing subscriptions keep their old price.

---

## What to set up in the Square Developer Dashboard

https://developer.squareup.com/apps → your app:

1. **Credentials (Sandbox):** Application ID + Access token → your `.env`.
2. **Locations:** your sandbox location ID (or `npm run locations`).
3. **Sandbox test accounts → Open in Square Dashboard:** where you see test
   orders, customers, items and subscriptions.
4. **Apple Pay (later, needs your real domain):** register the domain and put
   Square's verification file at
   `public/.well-known/apple-developer-merchantid-domain-association`.
5. **Webhooks (next phase):** `payment.updated`, `invoice.payment_made`,
   `subscription.updated` — used for confirmation emails/texts.

You don't need OAuth — this app only works for your own Square account.

## Closed days (holidays, vacations, rained-out markets)

Closed days can't be picked by customers. The calendar shows them striped with
"Closed", the Markets section shows an **Upcoming closures** box (whole weeks
grouped into one line), the market cards list the next ones, and the server
refuses orders for them.

There are two ways to close a day:

1. **Live, from the Orders page** (fastest): open `/admin` → **Closed days & weeks** →
   pick the **From** date, the market (or **All markets**, or **Shipping only**) and
   a reason → **Close**. To close a whole week or a vacation, also pick a **To**
   date (or press **Whole week**): every market and ship day in between is closed.
   **Reopen** / **Reopen all** removes them. If orders already exist on those days,
   the list says how many so you can contact those customers.
2. **Permanent, in `config/business.js`** → `CLOSED_DATES`. Thanksgiving
   (Nov 26), Christmas (Dec 25) and New Year's Day (Jan 1) are already there.
   Delete a line to reopen that day (then commit and push).

Where live closed days are saved:

| Running on… | Saved in | Setup |
|---|---|---|
| Your computer (`npm start`) | `data\store.json` | none |
| Vercel | Upstash for Redis (free) | see "C. Turn on live closed days" below |

Wise Members billing isn't paused by a closed day — Square still charges that
week. Tell members to pick up at another market or within the 2-week window.

## Owner Orders page (live)

Open **http://localhost:3000/admin** (or `/admin` on your online site) and enter
your `ADMIN_PASSWORD`. It checks Square every 15 seconds and shows:

- **What to bake & pack** — bag counts by flavor and size, plus total pounds
- **Pickup orders** — date, market, customer, items, paid vs. pay-at-pickup (new ones flash)
- **Wise Members** — box, frequency, status, flavor details

Filter by pickup date or market. Walk-up sales rung up on your Square register
at the market aren't pickup orders, so they show in the Square Dashboard, not here.

**Add an order yourself** (phone, text, Instagram DM…): click **+ Add an order**,
enter the name (email and phone optional), market, date, items — jars, refills and
Member flavors are allowed here — and how they're paying:

- **Pay at pickup** → shows "Pay at pickup" until you record the money
- **Paid cash already** → recorded in Square as a cash payment
- **Paid another way** → type Venmo, Zelle, etc.; recorded as an outside payment

Dates past their Monday 6 AM deadline need the **Allow after deadline** box.
These orders get references starting with `OWN-` and an "added by you" tag.

**Buttons on each order:**

| Button | What it does in Square |
|---|---|
| **Paid cash** / **Paid other…** | Records the payment on the order |
| **Ready** | Marks the pickup "ready" |
| **Picked up** | Completes the order (record the payment first) |
| **Cancel** | Cancels an unpaid order. Paid orders: refund in the Square Dashboard first |

---

## Put it online for testing (GitHub + Vercel)

You get a real web address (for example `https://wise-granola-goods.vercel.app`)
that you can open on your phone. Every time you save a change and "push" it,
the online site updates by itself in about a minute.

Do steps 1–6 of the setup first, so `config\square-ids.json` exists.

### A. Put the code on GitHub (private) — with GitHub Desktop

1. Open **GitHub Desktop** → **File → Add local repository** → **Choose…** →
   pick `Documents\wise-granola-goods` → **Add repository**.
2. It says "this directory does not appear to be a Git repository" → click
   **create a repository** → **Create repository** (leave the defaults).
3. In the left list, check that **`.env` is NOT listed** (it's blocked by
   `.gitignore`). `config/square-ids.json` **should** be listed.
4. Bottom-left: summary `First version` → **Commit to main**.
5. Top: **Publish repository** → keep **Keep this code private** ticked → **Publish**.

<details><summary>Or with Git in PowerShell instead</summary>

1. Install Git (then close and reopen PowerShell):
   ```powershell
   winget install --id Git.Git -e
   git config --global user.name "Joey"
   git config --global user.email "you@example.com"
   ```
2. On https://github.com/new create a repository named `wise-granola-goods`,
   choose **Private**, and don't add a README.
3. In the project folder:
   ```powershell
   cd $HOME\Documents\wise-granola-goods
   git init
   git add .
   git status
   ```
   Check that `.env` is **not** in the list (it's blocked by `.gitignore`). Then:
   ```powershell
   git commit -m "First version"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/wise-granola-goods.git
   git push -u origin main
   ```
   A browser window asks you to sign in to GitHub the first time.

</details>

### B. Connect Vercel

1. Go to https://vercel.com and sign up **with GitHub**.
2. **Add New → Project** → import `wise-granola-goods`. Framework: **Other**.
3. Open **Environment Variables** and add the same values as your `.env`:
   `SQUARE_ENVIRONMENT`, `SQUARE_APPLICATION_ID`, `SQUARE_ACCESS_TOKEN`,
   `SQUARE_LOCATION_ID`, `ADMIN_PASSWORD`.
   (Not `SQUARE_API_BASE` — that's only for testing.)
   Also add **`CRON_SECRET`** — any random text of 16+ characters. Vercel sends it
   when it runs the Monday charge (`crons` in `vercel.json`). Without it, held
   cards are only charged when you open `/admin`, and Square cancels a hold
   after 7 days.
4. Click **Deploy**. When it finishes, open your `.vercel.app` address, place a
   test order, then open `/admin` to watch it arrive.

### C. Turn on live closed days (Upstash for Redis, free)

Without this, the website still works and the closed days in
`config/business.js` still apply — only the **Close this day** button on the
online Orders page is turned off.

1. In Vercel, open your project → **Storage** tab → **Create Database** →
   **Upstash** → **Upstash for Redis** → **Continue**.
2. Pick the **Free** plan and a region near you (e.g. **us-west-1**) → name it
   `wgg-store` → **Create**.
3. **Connect** it to the `wise-granola-goods` project (all environments).
   Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or
   `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) for you.
4. **Deployments** → the top one → **⋯** → **Redeploy**.
5. Open `/admin` online → **Closed days**. The note should say days are
   "saved online".

### Order emails (optional, Resend)

Square emails its own receipt when a card is charged. For a confirmation right
away — with the items, the pickup or **shipping address**, and the **Change my
order** link — add a free Resend account:

1. Sign up at https://resend.com, add and verify your domain (**Domains**).
2. **API Keys** → **Create**. In `.env` and Vercel add
   `RESEND_API_KEY=re_...` and `EMAIL_FROM=Wise Granola Goods <orders@yourdomain.com>`.
3. Restart / redeploy. Emails go out on order, change and cancel. Until both are
   set, nothing is sent and orders work as normal.

### D. Update the site

Edit any file, then:
```powershell
git add .
git commit -m "Describe the change"
git push
```
Vercel rebuilds automatically (watch it under **Deployments**). If you change an
environment variable in Vercel, click **Redeploy** for it to take effect.

Vercel's free Hobby plan is for personal, non-commercial projects — fine for
testing. Before taking real orders, upgrade to Pro or move hosts.

## Preorders (until January 2027)

Ordering is paused until the January release. While preorder mode is on, the
site collects a free preorder list instead of taking orders.

**What's wired up**

- `public/js/preorder-addon.js` is loaded by one line near the end of
  `public/index.html`:
  ```html
  <script src="/js/preorder-addon.js" defer></script>
  ```
- The **"Reserve your batch"** section appears right below the hero, in the
  `<div id="wgg-preorder"></div>` slot in `index.html`.
- Every shop button (Add to bag, Build this box, member box buttons, add-ons,
  Checkout, Place order) reads **Coming soon**. Clicking one opens the preorder
  popup instead of checkout. That includes a bag a customer saved before
  preorders started.
- New visitors see a popup after 5 seconds, or when they move the mouse to
  leave. It shows once and then stays away for 7 days. It never shows again
  after someone signs up.
- The `Content-Security-Policy` in `index.html` allows `script.google.com` and
  `script.googleusercontent.com` in `connect-src`. Keep those, or signups get
  blocked.

**Turning ordering back on in January:** delete the `<script src="/js/preorder-addon.js">`
line from `public/index.html`, then commit and push. Buttons and checkout work
exactly as before. The empty `wgg-preorder` slot does nothing and can stay or go.

### Fine-tuning

Everything is in the `CONFIG` block at the top of `public/js/preorder-addon.js`:

| Want to… | Change |
|---|---|
| A buy button didn't switch | add its selector to `buySelectors`, or add `data-buy` to the button |
| A button switched that shouldn't have | add `data-wgg-ignore` to it |
| Change the launch month | `launchLabel` |
| Turn off the popup / section | `showPopup: false` / `showSection: false` |
| Change popup timing | `popupDelayMs`, `popupOnExitIntent`, `popupSnoozeDays` |
| Change colors | `colors: { ... }` (fonts already match the site) |
| Hide the live counter until the list is bigger | `showCounterMin` (default 10) |
| Open the popup from your own button | `<button onclick="WGGPreorder.open()">Preorder</button>` |

### The Google Sheet backend

Signups go to a Google Apps Script web app (`appsScriptUrl` in `CONFIG`). The
script (`signup-backend.gs`) lives in Google, not in this repo. To set it up
again or move it to a new sheet:

1. Go to sheets.google.com and create a blank sheet named **WGG Preorders**.
2. Open **Extensions → Apps Script**. Delete the sample code and paste in all of
   `signup-backend.gs`.
3. On the `ADMIN_KEY` line, put your own long phrase. Save (Ctrl+S).
4. Pick **setup** in the function dropdown, click **Run** and approve the
   permissions. A `Signups` tab appears.
5. Click **Deploy → New deployment**, then the gear icon → **Web app**. Set
   Execute as: **Me** and Who has access: **Anyone**. Click **Deploy** and copy
   the URL that ends in `/exec`.
6. Paste that URL into `appsScriptUrl` in `public/js/preorder-addon.js`, then
   commit and push.
7. Sign up on the site with a real email. A row should appear in the sheet
   within a couple of seconds.

> ⚠️ If you change the Apps Script code later, go to **Deploy → Manage
> deployments → ✏️ Edit → Version: New version → Deploy**. Otherwise the old
> code keeps running.

### Tracking signups

- **Google Sheet:** each signup is a row with time, email, bags, pickup, ZIP,
  newsletter yes/no, note and where the visitor came from.
- **Preorder tracker (`admin.html` from the preorder kit):** shows totals,
  today's count, newsletter opt-in rate, signups per day, top sources, bag
  demand, the pickup split and requests, plus CSV export. Open it from your
  computer and paste in the `/exec` URL and your `ADMIN_KEY`. **Don't put it in
  `public/`.** There's no reason to publish it, and it would replace the
  Orders page, which is also named `admin.html`.
- **Popup or section:** if the link had no UTM tags, `utm_medium` is set to
  `popup` or `section`, so the tracker can tell them apart.
- **Live counter:** "X neighbors already on the list" appears once the list
  reaches `showCounterMin`.
- **Analytics:** if you add Google Analytics 4, Plausible or a Meta Pixel, a
  `preorder_signup` event fires on its own.

Add UTM tags to every link you share, and the tracker groups signups by them:
```
yoursite.com/?utm_source=instagram&utm_medium=bio
yoursite.com/?utm_source=market&utm_medium=qr          ← QR code on the booth sign
yoursite.com/?utm_source=tiktok&utm_campaign=jan-teaser
```
The "Copy link for a friend" button after signup tags its link with
`utm_source=friend`, so you can see word-of-mouth signups too.

### Sending the newsletter and launch email

1. In the preorder tracker, click **Newsletter CSV** (people who opted in) or
   **Export CSV** (everyone on the preorder list).
2. Import the CSV into **Square Marketing**, Mailchimp or a similar service.
   These add the unsubscribe links the law requires on marketing emails.
3. Send the newsletter only to people with `newsletter = yes`. Everyone on the
   list can get the launch email, since that's what they signed up for.

## Going live with real payments (later)

1. In Square, use **Production** credentials.
2. Set `SQUARE_ENVIRONMENT=production` and the production token, application ID
   and location ID (locally and in Vercel).
3. Run `npm run seed` once against production (it saves production IDs to
   `config/square-ids.json`), commit, push.
4. Register your domain for Apple Pay in the Square Developer Dashboard.

## Not built yet (next phases)

- Customer accounts / login to view and change a Wise Member box (today: email to change or cancel)
- Sunday reminder, "order locked" and "shipped / ready for pickup" emails/texts
- Changing a Wise Member's ship address or pickup/ship choice online (members email you for now)
- Buying shipping labels from the Orders page (today: buy them in Square or Pirate Ship)
