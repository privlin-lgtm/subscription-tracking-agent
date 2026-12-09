# INTENT.md

## What it is

A web app that finds the subscriptions a person pays for by reading invoices and receipts in their Gmail (read-only), then tracks renewals, price changes and what they spend per month.

## Who it is for

Someone whose subscription invoices and receipts arrive in a Gmail inbox and who wants one list of what they pay for. Each account sees only its own data. The repository names no narrower audience.

## The problem it solves

Subscriptions are easy to lose track of: they renew on their own, prices change by email, and the charges are spread over many vendors and currencies. The evidence is already in the inbox. The app reads it and keeps the list, the renewal dates, the price history and the monthly total up to date.

## In scope

- Sign-in with email and password or Google; read-only Gmail connection (`gmail.readonly`).
- Finding billing emails and extracting vendor, price, currency, billing cycle and renewal date with an LLM.
- A review queue for anything the app is not sure about, and adding or editing subscriptions by hand.
- History per subscription: renewals, price changes, cancellations.
- Monthly spend per currency, with an approximate combined total in a display currency.
- A renewal calendar, an iCalendar download and a CSV export.
- In-app notifications: renewal reminders, price increases, subscriptions that have gone quiet.
- Deleting the account and all of its data.

## Out of scope

- Acting on a subscription: the app does not cancel, pay, or contact vendors. Gmail access is read-only and the model has no tools.
- Mail providers other than Gmail.
- Reading bank or card statements.
- Sending email or push notifications; notifications are shown in the app.
- Exact currency conversion: converted totals are approximate daily reference rates, marked "≈".

## What "done" means

- A change is done when it has tests written first, `npm run lint`, `npx tsc --noEmit`, `npm run test:coverage` (90% gate) and `npm run build` pass, CI is green, and its PR into `master` has been reviewed and merged by Paul.
- The app itself: the eight roadmap steps in `docs/history.md` are complete. It has not been deployed to production; the open launch items (hosting, alert rules, Gmail API quota, legal review of the privacy policy) are listed there and are decisions, not code.
