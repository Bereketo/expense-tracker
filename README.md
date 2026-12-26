# Expenses

An Android app that shows where your money goes, using the payment messages you get
from Telebirr (127) and CBE.

It reads only those two senders. It has no internet permission, so messages can't leave the phone.

## Build and install

You need Android Studio with an SDK platform and build tools. Nothing else is downloaded.

- `npm run apk` builds `build/expenses.apk` (Android 13 or newer)
- `npm test` runs the tests
- `npm run demo` shows the screens in a browser with made-up data

Updates must be signed with the same key, `~/.android/debug.keystore`. Keep a copy: without it,
you have to uninstall before updating, which loses your notes and category changes.

## How it counts

- Service fees, VAT and the disaster recovery charge count as spending.
- An equal debit and credit between CBE and Telebirr within ten minutes is treated as moving
  your own money, so only the fee counts. You can change this on each transaction.
- CBE debit messages don't name who was paid, so those start in "Other". Add a note or category.
- Messages with an amount that can't be read are listed in the app, not silently dropped.

## Code

- `web/parser.js` reads one message, `web/store.js` works out totals, `web/app.js` draws the screens
- `android/` is the shell that shows those screens and reads the messages
- `test/fixtures.js` says which message wordings are confirmed by real samples

Never commit real messages. Everything in `test/` and `dev/` is made up.
