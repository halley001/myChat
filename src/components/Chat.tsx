import type { User } from "firebase/auth";
import {
  collection, doc, limit, onSnapshot, orderBy, query, where, type Firestore,
} from "firebase/firestore";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiErrorMessage } from "@/client/api";
import type { Conversation, Outgoing } from "@/client/types";
import { ConversationList } from "./ConversationList";
import type { NoticeText } from "./Notice";
import { Settings } from "./Settings";
import { Thread } from "./Thread";

const CONVERSATION_LIMIT = 100;

interface Props {
  user: User;
  db: Firestore;
  onSignOut: () => void;
}

const historyChat = () => (history.state as { chat?: string } | null)?.chat ?? null;

/** Leave the open chat. The popstate listener does the rest. */
const closeChat = () => {
  if (historyChat()) history.back();
};

/** Everything for one signed-in user. Unmounting it forgets all of it. */
export function Chat({ user, db, onSignOut }: Props) {
  const [name, setName] = useState(user.displayName || user.email || "");
  const [showSettings, setShowSettings] = useState(false);
  const [conversations, setConversations] = useState<Conversation[] | null>(null); // null: loading
  const [listNotice, setListNotice] = useState<NoticeText | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState<Conversation | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [outbox, setOutbox] = useState<Outgoing[]>([]);

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "conversations"),
          where("participants", "array-contains", user.uid),
          orderBy("updatedAt", "desc"),
          limit(CONVERSATION_LIMIT),
        ),
        // Without this, a confirmed empty list looks no different from the
        // empty one Firebase reports when it can't connect.
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.empty && snapshot.metadata.fromCache) return;
          setConversations(snapshot.docs.map((d) => ({ ...(d.data() as Omit<Conversation, "id">), id: d.id })));
        },
        (error) => {
          console.error(error);
          setListNotice({ text: "Conversations couldn't be loaded. Reload the page.", error: true });
        },
      ),
    [db, user],
  );

  // The open conversation has its own listener, because it may be older than
  // the ones the list holds.
  useEffect(() => {
    if (!openId) return;
    return onSnapshot(
      doc(db, "conversations", openId),
      (d) => setOpen(d.exists() ? { ...(d.data() as Omit<Conversation, "id">), id: d.id } : null),
      (error) => {
        console.error(error);
        setListNotice({ text: "That conversation couldn't be opened. Try again.", error: true });
        closeChat();
      },
    );
  }, [db, openId]);

  // An open chat is a step in the browser's history, so Back returns to the
  // list. That matters on phones, where the chat covers it.
  useEffect(() => {
    // Left over from before a reload, which starts at the list.
    if (historyChat()) history.replaceState(null, "");
    const onPopState = () => setOpenId(historyChat());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useMarkRead(user, open?.id === openId ? open : null);

  const total = (conversations ?? []).reduce((sum, c) => sum + (c.unread[user.uid] ?? 0), 0);
  useEffect(() => {
    document.title = total ? `(${total}) myChat` : "myChat";
    return () => {
      document.title = "myChat";
    };
  }, [total]);

  const openChat = (id: string) => {
    if (historyChat()) history.replaceState({ chat: id }, "");
    else history.pushState({ chat: id }, "");
    setOpenId(id);
  };

  // Delivered messages come from Firestore when a chat is opened again.
  useEffect(() => setOutbox((all) => all.filter((m) => !m.sent)), [openId]);

  // One request at a time, so quick messages arrive in the order they were typed.
  const queue = useRef(Promise.resolve());
  const signedIn = useRef(true);
  useEffect(() => {
    signedIn.current = true;
    return () => {
      signedIn.current = false;
    };
  }, []);

  function deliver({ id, conversationId, text }: Outgoing) {
    const update = (change: Partial<Outgoing>) =>
      setOutbox((all) => all.map((m) => (m.id === id ? { ...m, ...change } : m)));
    update({ error: null });
    queue.current = queue.current.then(async () => {
      if (!signedIn.current) return;
      try {
        // The id is reused on retry, so a message can't be posted twice.
        await api(user, "POST", `/conversations/${conversationId}/messages`, { id, text });
        update({ sent: true });
      } catch (error) {
        update({ error: `Not sent. ${apiErrorMessage(error)}` });
      }
    });
  }

  function send(conversationId: string, text: string) {
    const message = { id: crypto.randomUUID(), conversationId, text, sent: false, error: null };
    setOutbox((all) => [...all, message]);
    deliver(message);
  }

  const onDelivered = useCallback((ids: Set<string>) => {
    setOutbox((all) => (all.some((m) => ids.has(m.id)) ? all.filter((m) => !ids.has(m.id)) : all));
  }, []);

  return (
    <main className={openId ? "chat showing-thread" : "chat"}>
      <ConversationList
        user={user}
        name={name}
        // Don't show someone a chat that was opened with them but never used.
        conversations={conversations?.filter(
          (c) => c.lastMessage || c.createdBy === user.uid || c.id === openId,
        )}
        openId={openId}
        onOpen={openChat}
        notice={listNotice}
        setNotice={setListNotice}
        onSettings={() => setShowSettings(true)}
      />
      <section className="thread" aria-label="Conversation">
        {!openId ? (
          <p className="center">Choose a conversation, or start one by email.</p>
        ) : open?.id !== openId ? (
          <p className="center">Loading…</p>
        ) : (
          <Thread
            key={openId}
            user={user}
            db={db}
            conversation={open}
            outgoing={outbox.filter((m) => m.conversationId === openId)}
            draft={drafts[openId] ?? ""}
            setDraft={(text) => setDrafts((all) => ({ ...all, [openId]: text }))}
            onSend={(text) => send(openId, text)}
            onRetry={deliver}
            onDelivered={onDelivered}
            onBack={closeChat}
          />
        )}
      </section>
      {showSettings && (
        <Settings
          user={user}
          name={name}
          onRenamed={setName}
          onSignOut={onSignOut}
          onClose={() => setShowSettings(false)}
        />
      )}
    </main>
  );
}

/** Tell the server the open conversation was read, while the page is visible. */
function useMarkRead(user: User, conversation: Conversation | null) {
  const latest = useRef(conversation);
  const state = useRef({ busy: false, again: false });

  const markRead = useCallback(async () => {
    const current = latest.current;
    if (!current?.unread[user.uid] || document.visibilityState !== "visible") return;
    if (state.current.busy) {
      state.current.again = true;
      return;
    }
    state.current.busy = true;
    try {
      await api(user, "POST", `/conversations/${current.id}/read`);
    } catch (error) {
      console.error(error); // The next message or tab switch tries again.
    } finally {
      state.current.busy = false;
      if (state.current.again) {
        state.current.again = false;
        void markRead();
      }
    }
  }, [user]);

  useEffect(() => {
    latest.current = conversation;
    void markRead();
    return () => {
      latest.current = null;
    };
  }, [conversation, markRead]);

  useEffect(() => {
    const onVisible = () => void markRead();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [markRead]);
}
