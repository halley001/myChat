# myChat

Private one-to-one chat. People sign up with email, verify the address, and start a
conversation by entering someone else's email.

**Included:** email sign-up, verification and password reset; realtime messages; unread counts;
"Seen" receipts; retry for failed sends; message history; deleting your own messages; blocking and
reporting; changing your name; deleting your account; a black-and-white theme that follows the
device's light or dark setting; desktop and phone layouts; installable on phones.

## How it works

| Part | Role |
| --- | --- |
| Next.js (`src/`) | The pages, and the API that checks every write |
| Firebase Authentication | Accounts, passwords, verification and reset emails |
| Cloud Firestore | Stores chats and pushes changes to browsers in realtime |
| Vercel | Hosts the app and updates it when `main` changes |

Browsers **read** straight from Firestore, where `firestore.rules` limits them to their own
conversations. They can't **write** to it: every change goes through the API in `src/app/api`,
whose logic is in `src/server`. The data model is described at the top of `src/server/chat.ts`.

## Put it online

Do these in order.

### 1. Firebase

1. In the [Firebase console](https://console.firebase.google.com), enable **Email/Password** under
   Authentication, create the `(default)` Firestore database, and register a web app.
2. Under Authentication > Settings, set a password policy (the 8-character minimum in the form is
   only a hint; Firebase itself enforces 6) and keep email enumeration protection on.
3. Publish the security rules and index:

   ```bash
   npx firebase-tools login
   ```

   ```bash
   npx firebase-tools deploy --only firestore --project YOUR_PROJECT_ID
   ```

### 2. A key for the server

1. In the Google Cloud console, open **IAM & Admin > Service Accounts** for the same project and
   create one named `mychat-server`.
2. Give it exactly two roles: **Cloud Datastore User** and **Firebase Authentication Viewer**.
3. Open it, then **Keys > Add key > Create new key > JSON**. A file downloads.

That file is a password to your data. Put it in Vercel in the next step, then delete it. If it ever
leaks, delete the key on the same page and create a new one.

### 3. Vercel

1. Sign in to [Vercel](https://vercel.com) with GitHub and import this repository.
2. Add the environment variables listed in `.env.example`. For `FIREBASE_SERVICE_ACCOUNT`, paste
   the whole contents of the key file, mark it Sensitive, and select **Production only**.
3. Deploy. Then, under Settings > Functions, pick the region nearest your Firestore location and
   redeploy.

Changes to environment variables only apply after a redeploy. Preview deployments of other
branches show the pages but can't start chats or send messages, because they don't get the key.

### 4. GitHub

Make `main` the default branch, and add a branch rule for `main` that requires the **test** check.
Vercel publishes whatever reaches `main`, so this is what keeps failing code offline.

## Develop

Needs Node 22 or newer and a JDK (21 or newer). No Firebase account or key is needed, because
everything runs against emulators.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. No real email is sent: verification links are printed in the terminal.
Data is discarded on exit.

```bash
npm run typecheck && npm test && npm run build && npm run test:e2e
```

`npm test` covers the API and security rules. `npm run test:e2e` drives the production build in
real browsers (run `npx playwright install chromium` once first). GitHub runs all of it on every push.

## Know before launch

- **Not end-to-end encrypted.** Messages are encrypted in transit and at rest, but anyone with
  admin access to the Firebase project can read them. Don't advertise it as end-to-end encrypted.
- **Vercel's free plan is for non-commercial use.** Firebase's free plan has daily limits; each
  message sent and read takes about five of its database writes.
- **Starting a chat reveals whether an email has a verified account.** Lookups are limited to 20
  per hour per user to slow down harvesting.
- **Check reports yourself.** They are saved in the `reports` collection in the Firebase console,
  with the last 30 messages of the chat. Nothing notifies you. To ban someone, disable their
  account under Authentication > Users.
- **Deleting an account** erases that person's messages and name from every chat. Reports about
  them are kept, so mention that in your privacy policy.

## Recommended next steps

Before a public launch:

1. **Custom email sender** (SMTP and domain in the Firebase console). The default sender often
   lands in spam, which would block sign-ups.
2. **App Check**, to keep scripts from using the Firebase project directly.
3. **Privacy policy and terms**, linked from the sign-up page. Both app stores require a policy.

Then mobile: add push notifications through Firebase Cloud Messaging, and build store apps with
Expo (React Native) once they're needed. Both reuse this API and Firebase project.
