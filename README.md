# myChat

Private one-to-one chat. People sign up with email, verify the address, and start a
conversation by entering someone else's email.

**Included:** email sign-up, verification and password reset; realtime messages; unread counts;
"Seen" receipts; retry for failed sends; message history; blocking; desktop and phone layouts.

## How it works

| Part | Role |
| --- | --- |
| Firebase Authentication | Accounts, passwords, verification and reset emails |
| Cloud Firestore | Stores chats and pushes changes to browsers in realtime |
| Python API (`app/`, FastAPI) | Checks every write: membership, blocks, limits, unread counts |
| Web client (`static/`) | Plain HTML, CSS and JavaScript, served by the API; no build step |

Browsers **read** straight from Firestore, where `firestore.rules` limits them to their own
conversations. They can't **write** to it: every change goes through the Python API. The data
model is described at the top of `app/chat.py`.

## Run it locally

Needs Python 3.13, Node, and a JDK (25 or newer for current `firebase-tools`; Java 21 works with
`firebase-tools@15`). No Firebase account is needed, because everything runs against emulators.

```bash
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
```

```bash
npm install -g firebase-tools
```

```bash
firebase emulators:exec --ui --project demo-mychat "uvicorn app.main:app --reload"
```

Open http://127.0.0.1:8000. No real email is sent: verification links are printed in the
terminal. Use a second browser profile to chat with yourself. Data is discarded on exit.

Run the tests (API and security rules):

```bash
firebase emulators:exec --project demo-mychat --only auth,firestore "python -m pytest"
```

## Go live

1. Create a project in the [Firebase console](https://console.firebase.google.com).
2. **Authentication:** enable the Email/Password provider. Under Settings, set a password policy
   (the 8-character minimum in the client is only a hint; Firebase itself enforces 6) and keep
   email enumeration protection on.
3. **Firestore:** create the `(default)` database in a region near your users. The region can't be
   changed later.
4. Add a **Web app** in Project settings, and copy its values into `.env` (see `.env.example`).
   To try the real project from your machine, load that file first:

   ```bash
   set -a; . ./.env; set +a; uvicorn app.main:app --reload
   ```

5. Deploy the rules and index:

   ```bash
   firebase deploy --only firestore --project YOUR_PROJECT_ID
   ```

6. Deploy the app to Cloud Run (needs the Blaze plan):

   ```bash
   gcloud run deploy mychat --source . --project YOUR_PROJECT_ID --region YOUR_REGION --allow-unauthenticated --max-instances 1 --set-env-vars "FIREBASE_PROJECT_ID=...,FIREBASE_API_KEY=...,FIREBASE_AUTH_DOMAIN=...,FIREBASE_APP_ID=..."
   ```

   The service account it runs as needs the **Cloud Datastore User** and **Firebase
   Authentication Viewer** roles. No key file is needed.

`--max-instances 1` is there because rate limits are kept in memory; see below.

## Know before launch

- **Not end-to-end encrypted.** Messages are encrypted in transit and at rest, but anyone with
  admin access to the Firebase project can read them. Don't advertise it as end-to-end encrypted.
- **Starting a chat reveals whether an email has a verified account.** Lookups are limited to 20
  per hour per user to slow down harvesting.
- **Names are copied into a conversation when it starts.** There is no rename feature yet; adding
  one means updating those copies.

## Recommended next steps

Before a public launch:

1. **Custom email sender** (SMTP and domain in the Firebase console). The default sender often
   lands in spam, which would block sign-ups.
2. **App Check**, to keep scripts from using the Firebase project directly.
3. **Account deletion and data export**, needed for privacy law and by both app stores.
4. **Report a user**, required by both app stores for user-generated content, alongside blocking.
5. **CI** that runs the test command above on every push.
6. **Shared rate limits** (Redis, or Cloud Armor in front) before running more than one instance.

After that: push notifications, attachments through Cloud Storage, message deletion, group chats.

## Web and mobile: proposed stack

The Python API, Firestore, Auth and security rules serve web and mobile unchanged. Only the client
needs a decision.

| Layer | Proposal |
| --- | --- |
| Web, iOS and Android client | **Expo (React Native) with TypeScript**, one codebase |
| Accounts and realtime data | Firebase Auth and Firestore, as today |
| Business logic | This Python API on Cloud Run, as today |
| Push notifications | Firebase Cloud Messaging, sent by the API when a message is stored |
| Builds and store releases | Expo Application Services (EAS) |

Suggested order:

1. **Now:** launch this web client. It already works in phone browsers.
2. **Next, small:** make it an installable web app (PWA) with web push. On iPhone, push only works
   once the user has added the app to their home screen.
3. **When store presence or dependable push matters:** build the Expo app, then let its web build
   replace `static/`.

Alternatives: **Flutter** is just as good on phones and has official Firebase support, but its web
build is heavier; choose it if the team knows Dart. **Capacitor** wraps the current client for the
stores with the least work, but feels less native.
