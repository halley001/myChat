import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  browserLocalPersistence, connectAuthEmulator, createUserWithEmailAndPassword,
  indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, sendEmailVerification,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updateProfile,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection, connectFirestoreEmulator, getFirestore, limit, onSnapshot, orderBy, query, where,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const PAGE = 50;
const CONVERSATION_LIMIT = 100;
const MIN_PASSWORD = 8;
const $ = (id) => document.getElementById(id);

// ---------- Firebase ----------

const config = await (await fetch("/api/config")).json();
const firebase = initializeApp(config.firebase);
const auth = initializeAuth(firebase, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
});
const db = getFirestore(firebase);
if (config.emulators) {
  const [host, port] = config.emulators.firestore.split(":");
  connectAuthEmulator(auth, `http://${config.emulators.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, Number(port));
}

async function api(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await auth.currentUser.getIdToken()}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if (response.ok) return response.status === 204 ? null : response.json();
  const { detail } = await response.json().catch(() => ({}));
  throw new Error(typeof detail === "string" ? detail : "Something went wrong. Try again.");
}

// ---------- Helpers ----------

function show(view) {
  for (const id of ["loading", "auth-view", "verify-view", "chat-view"]) $(id).hidden = id !== view;
}

function say(id, text = "", isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", isError);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const AUTH_ERRORS = {
  "auth/email-already-in-use": "An account with that email already exists. Sign in instead.",
  "auth/invalid-credential": "That email and password don't match.",
  "auth/wrong-password": "That email and password don't match.",
  "auth/user-not-found": "That email and password don't match.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/network-request-failed": "Can't connect. Check your internet connection.",
};
// Password rules set in the Firebase console come back with their own explanation.
const authError = (error) => AUTH_ERRORS[error.code]
  ?? (/password/.test(error.code) ? "Choose a stronger password." : "Something went wrong. Try again.");

// ---------- Sign in, sign up, reset ----------

const MODES = {
  signin: { title: "Sign in", submit: "Sign in" },
  signup: { title: "Create an account", submit: "Create account" },
  reset: { title: "Reset your password", submit: "Send reset link" },
};
let mode;

function setMode(next) {
  mode = next;
  $("auth-title").textContent = MODES[mode].title;
  $("auth-submit").textContent = MODES[mode].submit;
  $("name-field").hidden = mode !== "signup";
  $("name").required = mode === "signup";
  $("password-field").hidden = mode === "reset";
  $("password").required = mode !== "reset";
  $("password").autocomplete = mode === "signup" ? "new-password" : "current-password";
  if (mode === "signup") $("password").minLength = MIN_PASSWORD;
  else $("password").removeAttribute("minlength");
  for (const link of document.querySelectorAll("[data-mode]")) link.hidden = link.dataset.mode === mode;
  say("auth-message");
}

async function submitAuth() {
  const email = $("email").value.trim();
  const password = $("password").value;
  if (mode === "signin") {
    await signInWithEmailAndPassword(auth, email, password);
  } else if (mode === "signup") {
    const { user } = await createUserWithEmailAndPassword(auth, email, password);
    // The account exists from here on. If either step fails the user is already
    // on the verify screen, where they can ask for another link.
    await updateProfile(user, { displayName: $("name").value.trim() }).catch(console.error);
    await sendEmailVerification(user).catch((error) => say("verify-message", authError(error), true));
  } else {
    await sendPasswordResetEmail(auth, email).catch((error) => {
      if (error.code !== "auth/user-not-found") throw error;
    });
    say("auth-message", "If that email has an account, a reset link is on its way.");
  }
}

$("auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("auth-submit").disabled = true;
  say("auth-message");
  try {
    await submitAuth();
  } catch (error) {
    say("auth-message", authError(error), true);
  } finally {
    $("auth-submit").disabled = false;
  }
});

for (const link of document.querySelectorAll("[data-mode]")) {
  link.addEventListener("click", () => setMode(link.dataset.mode));
}
for (const button of document.querySelectorAll("[data-sign-out]")) {
  button.addEventListener("click", () => {
    stopChat();
    signOut(auth);
  });
}

// ---------- Email verification ----------

async function enterChat(user) {
  // A token issued before verification still says "unverified" for up to an
  // hour, and Firestore and the API go by the token. Replace it first.
  const { claims } = await user.getIdTokenResult();
  if (!claims.email_verified) await user.getIdToken(true);
  if (auth.currentUser === user && !me) startChat(user);
}

async function checkVerified({ quiet = false } = {}) {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await user.reload();
    if (user.emailVerified) {
      await enterChat(user);
    } else if (!quiet) {
      say("verify-message", "Not verified yet. Open the link in the email first.", true);
    }
  } catch (error) {
    if (!quiet) say("verify-message", authError(error), true);
  }
}

$("verify-check").addEventListener("click", () => checkVerified());
$("verify-resend").addEventListener("click", async () => {
  try {
    await sendEmailVerification(auth.currentUser);
    say("verify-message", "Sent. Check your spam folder if it doesn't arrive.");
  } catch (error) {
    say("verify-message", authError(error), true);
  }
});

// ---------- Chat state ----------

let me = null;
let conversations = [];
let openId = null;
let messages = [];
let messageLimit = PAGE;
let markingRead = false;
let markReadAgain = false;
let stopConversations = () => {};
let stopMessages = () => {};
const outbox = new Map(); // conversation id -> [{ id, text, failed }]

const openConversation = () => conversations.find((c) => c.id === openId);
const otherUid = (conversation) => conversation.participants.find((uid) => uid !== me.uid);

function startChat(user) {
  me = user;
  $("my-name").textContent = user.displayName || user.email;
  $("my-email").textContent = user.email;
  show("chat-view");
  stopConversations = onSnapshot(
    query(
      collection(db, "conversations"),
      where("participants", "array-contains", user.uid),
      orderBy("updatedAt", "desc"),
      limit(CONVERSATION_LIMIT),
    ),
    (snapshot) => {
      conversations = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      renderConversations();
      renderThread();
      markRead();
    },
    (error) => {
      console.error(error);
      say("list-message", "Conversations couldn't be loaded. Reload the page.", true);
    },
  );
}

function stopChat() {
  stopConversations();
  closeThread();
  me = null;
  conversations = [];
  outbox.clear();
  $("conversations").replaceChildren();
  $("text").value = "";
  $("new-email").value = "";
  say("list-message");
  document.title = "myChat";
}

// ---------- Conversation list ----------

function renderConversations() {
  const focused = document.activeElement?.dataset?.id;
  // Don't show someone a chat that was opened with them but never used.
  const listed = conversations.filter((c) => c.lastMessage || c.createdBy === me.uid || c.id === openId);
  $("conversations").replaceChildren(...listed.map((conversation) => {
    const button = element("button", "conversation");
    const unread = conversation.unread[me.uid];
    const last = conversation.lastMessage;
    button.type = "button";
    button.dataset.id = conversation.id;
    button.setAttribute("aria-current", String(conversation.id === openId));
    button.append(element("strong", "", conversation.people[otherUid(conversation)].name));
    if (unread) {
      const badge = element("span", "badge", unread);
      badge.setAttribute("aria-label", `${unread} unread`);
      button.append(badge);
    }
    const preview = last ? `${last.senderId === me.uid ? "You: " : ""}${last.text}` : "No messages yet";
    button.append(element("span", "preview", preview));
    button.addEventListener("click", () => openThread(conversation.id));
    const item = element("li");
    item.append(button);
    return item;
  }));
  if (focused) document.querySelector(`.conversation[data-id="${focused}"]`)?.focus();
  const total = conversations.reduce((sum, c) => sum + c.unread[me.uid], 0);
  document.title = total ? `(${total}) myChat` : "myChat";
}

$("new-chat").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter ?? $("new-chat").querySelector("button");
  button.disabled = true;
  say("list-message");
  try {
    const { id } = await api("POST", "/conversations", { email: $("new-email").value });
    $("new-email").value = "";
    openThread(id);
  } catch (error) {
    say("list-message", error.message, true);
  } finally {
    button.disabled = false;
  }
});

// ---------- Thread ----------

function openThread(id) {
  if (id !== openId) {
    closeThread();
    openId = id;
    listenToMessages();
  }
  $("chat-view").classList.add("showing-thread");
  renderConversations();
  renderThread();
  markRead();
  $("text").focus();
}

function closeThread() {
  stopMessages();
  stopMessages = () => {};
  openId = null;
  messages = [];
  messageLimit = PAGE;
  $("text").value = "";
  $("messages").replaceChildren();
  $("open-thread").hidden = true;
  $("no-thread").hidden = false;
  $("chat-view").classList.remove("showing-thread");
  say("thread-message");
}

function listenToMessages() {
  stopMessages();
  const id = openId;
  stopMessages = onSnapshot(
    query(collection(db, "conversations", id, "messages"), orderBy("createdAt", "desc"), limit(messageLimit)),
    (snapshot) => {
      messages = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).reverse();
      const delivered = new Set(messages.map((m) => m.id));
      outbox.set(id, (outbox.get(id) ?? []).filter((m) => !delivered.has(m.id)));
      renderMessages();
    },
    (error) => {
      console.error(error);
      say("thread-message", "Messages couldn't be loaded. Reload the page.", true);
    },
  );
}

function renderThread() {
  const conversation = openConversation();
  if (!conversation) return; // Just created; the listener is about to deliver it.
  const them = conversation.people[otherUid(conversation)];
  const blockedByMe = conversation.blockedBy.includes(me.uid);
  const blocked = conversation.blockedBy.length > 0;
  $("no-thread").hidden = true;
  $("open-thread").hidden = false;
  $("their-name").textContent = them.name;
  $("their-email").textContent = them.email;
  $("block").textContent = blockedByMe ? "Unblock" : "Block";
  $("composer").hidden = blocked;
  if (blocked) {
    say("thread-message", blockedByMe
      ? "You blocked this person. Unblock them to send messages."
      : "Messages can't be sent in this conversation.");
  } else if (!$("thread-message").classList.contains("error")) {
    say("thread-message");
  }
  renderMessages();
}

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function bubble(message) {
  const mine = message.senderId === me.uid;
  const node = element("li", mine ? "bubble mine" : "bubble", message.text);
  const date = message.createdAt.toDate();
  const time = element("time", "", timeFormat.format(date));
  time.dateTime = date.toISOString();
  node.append(time);
  return node;
}

function pendingBubble(message) {
  const node = element("li", "bubble mine pending", message.text);
  if (message.failed) {
    const retry = element("button", "retry", `${message.failed} Try again`);
    retry.type = "button";
    retry.addEventListener("click", () => deliver(openId, message));
    node.append(retry);
  } else {
    node.append(element("time", "", "Sending…"));
  }
  return node;
}

function renderMessages() {
  const conversation = openConversation();
  if (!conversation) return;
  const scroller = $("scroller");
  const fromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  $("messages").replaceChildren(
    ...messages.map(bubble),
    ...(outbox.get(openId) ?? []).map(pendingBubble),
  );
  $("older").hidden = messages.length < messageLimit;
  const last = messages.at(-1);
  const readAt = conversation.lastReadAt[otherUid(conversation)];
  $("seen").hidden = !(last?.senderId === me.uid && readAt && readAt.toMillis() >= last.createdAt.toMillis());
  // Follow new messages unless the reader has scrolled up into the history.
  if (fromBottom < 80) scroller.scrollTop = scroller.scrollHeight;
  else scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - fromBottom;
}

$("older").addEventListener("click", () => {
  messageLimit += PAGE;
  listenToMessages();
});
$("back").addEventListener("click", () => {
  closeThread();
  renderConversations();
});

async function markRead() {
  const conversation = openConversation();
  if (!conversation?.unread[me.uid] || document.visibilityState !== "visible") return;
  if (markingRead) {
    markReadAgain = true;
    return;
  }
  markingRead = true;
  try {
    await api("POST", `/conversations/${conversation.id}/read`);
  } catch (error) {
    console.error(error); // The next message or tab switch tries again.
  } finally {
    markingRead = false;
    if (markReadAgain) {
      markReadAgain = false;
      markRead();
    }
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (me) markRead();
  else if (!$("verify-view").hidden) checkVerified({ quiet: true });
});

$("block").addEventListener("click", async () => {
  const conversation = openConversation();
  const blocked = conversation.blockedBy.includes(me.uid);
  const name = conversation.people[otherUid(conversation)].name;
  if (!blocked && !confirm(`Block ${name}? Neither of you will be able to send messages here.`)) return;
  $("block").disabled = true;
  say("thread-message");
  try {
    await api(blocked ? "DELETE" : "PUT", `/conversations/${conversation.id}/block`);
  } catch (error) {
    say("thread-message", error.message, true);
  } finally {
    $("block").disabled = false;
  }
});

// ---------- Sending ----------

let sending = Promise.resolve();

// One request at a time, so quick messages arrive in the order they were typed.
function deliver(conversationId, message) {
  message.failed = null;
  renderMessages();
  const sender = me;
  sending = sending.then(() => post(sender, conversationId, message));
}

async function post(sender, conversationId, message) {
  if (me !== sender) return; // Signed out while this was waiting.
  try {
    // The id is reused on retry, so a message can't be posted twice.
    await api("POST", `/conversations/${conversationId}/messages`, { id: message.id, text: message.text });
  } catch (error) {
    message.failed = error instanceof TypeError ? "Not sent: you're offline." : `Not sent. ${error.message}`;
    if (me === sender) renderMessages();
  }
}

function send() {
  const text = $("text").value.trim();
  if (!text || !openId) return;
  const message = { id: crypto.randomUUID(), text, failed: null };
  outbox.set(openId, [...(outbox.get(openId) ?? []), message]);
  $("text").value = "";
  $("scroller").scrollTop = $("scroller").scrollHeight;
  deliver(openId, message);
}

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  send();
});
$("text").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send();
  }
});

// ---------- Start ----------

setMode("signin");
onAuthStateChanged(auth, (user) => {
  if (me && me.uid !== user?.uid) stopChat();
  $("password").value = "";
  if (!user) {
    show("auth-view");
  } else if (user.emailVerified) {
    enterChat(user).catch((error) => {
      console.error(error);
      $("loading").textContent = "Couldn't sign you in. Check your connection and reload the page.";
      show("loading");
    });
  } else {
    $("verify-email").textContent = user.email;
    say("verify-message");
    show("verify-view");
    checkVerified({ quiet: true });
  }
});
