import type { User } from "firebase/auth";
import { collection, limit, onSnapshot, orderBy, query, type Firestore } from "firebase/firestore";
import {
  useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject,
} from "react";
import { api } from "@/client/api";
import { otherPerson, type Conversation, type Message, type Outgoing } from "@/client/types";
import { Notice, type NoticeText } from "./Notice";

const PAGE = 50;
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

interface Props {
  user: User;
  db: Firestore;
  conversation: Conversation;
  outgoing: Outgoing[];
  draft: string;
  setDraft: (text: string) => void;
  onSend: (text: string) => void;
  onRetry: (message: Outgoing) => void;
  onDelivered: (ids: Set<string>) => void;
  onBack: () => void;
}

export function Thread(props: Props) {
  const { user, db, conversation, outgoing, draft, setDraft, onSend, onRetry, onDelivered, onBack } = props;
  const [messages, setMessages] = useState<Message[]>([]);
  const [count, setCount] = useState(PAGE);
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const { onScroll, jumpToEnd } = useStableScroll(scroller, [messages, outgoing]);

  const them = otherPerson(conversation, user.uid);
  const blocked = conversation.blockedBy.length > 0;
  const blockedByMe = conversation.blockedBy.includes(user.uid);

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "conversations", conversation.id, "messages"),
          orderBy("createdAt", "desc"),
          limit(count),
        ),
        (snapshot) => {
          setMessages(
            snapshot.docs.map((d) => ({ ...(d.data() as Omit<Message, "id">), id: d.id })).reverse(),
          );
          onDelivered(new Set(snapshot.docs.map((d) => d.id)));
        },
        (error) => {
          console.error(error);
          setNotice({ text: "Messages couldn't be loaded. Reload the page.", error: true });
        },
      ),
    [db, conversation.id, count, onDelivered],
  );

  useEffect(() => input.current?.focus(), []);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    jumpToEnd();
    onSend(text);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  async function toggleBlock() {
    const question = `Block ${them.name}? Neither of you will be able to send messages here.`;
    if (!blockedByMe && !confirm(question)) return;
    setBusy(true);
    setNotice(null);
    try {
      await api(user, blockedByMe ? "DELETE" : "PUT", `/conversations/${conversation.id}/block`);
    } catch (error) {
      const offline = error instanceof TypeError;
      setNotice({
        text: offline ? "Can't connect. Check your internet connection." : (error as Error).message,
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  const last = messages.at(-1);
  const readAt = conversation.lastReadAt[them.uid];
  const seen = last?.senderId === user.uid && readAt && readAt.toMillis() >= last.createdAt.toMillis();
  const blockNotice = blocked
    ? {
        text: blockedByMe
          ? "You blocked this person. Unblock them to send messages."
          : "Messages can't be sent in this conversation.",
      }
    : null;

  return (
    <div className="open-thread">
      <header>
        <button className="link back" aria-label="Back to conversations" onClick={onBack}>←</button>
        <div className="who">
          <strong>{them.name}</strong>
          <small>{them.email}</small>
        </div>
        <button className="link" disabled={busy} onClick={toggleBlock}>
          {blockedByMe ? "Unblock" : "Block"}
        </button>
      </header>
      <div className="scroller" tabIndex={0} ref={scroller} onScroll={onScroll}>
        {messages.length >= count && (
          <button className="link older" onClick={() => setCount(count + PAGE)}>
            Load older messages
          </button>
        )}
        <ol className="messages" aria-live="polite">
          {messages.map((message) => (
            <li
              key={message.id} data-id={message.id}
              className={message.senderId === user.uid ? "bubble mine" : "bubble"}
            >
              {message.text}
              <time dateTime={message.createdAt.toDate().toISOString()}>
                {timeFormat.format(message.createdAt.toDate())}
              </time>
            </li>
          ))}
          {outgoing.map((message) => (
            <li key={message.id} data-id={message.id} className="bubble mine pending">
              {message.text}
              {message.error ? (
                <button className="retry" onClick={() => onRetry(message)}>{message.error} Try again</button>
              ) : (
                <time>Sending…</time>
              )}
            </li>
          ))}
        </ol>
        {seen && <p className="seen">Seen</p>}
      </div>
      <Notice value={notice ?? blockNotice} />
      {!blocked && (
        <form className="composer" onSubmit={submit}>
          <textarea
            ref={input} rows={1} maxLength={4000} aria-label="Message" placeholder="Message"
            value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown}
          />
          <button className="primary">Send</button>
        </form>
      )}
    </div>
  );
}

/**
 * Follow new messages when the reader is at the end. When they have scrolled up
 * into the history, keep what they are reading in place instead.
 */
function useStableScroll(scroller: RefObject<HTMLDivElement | null>, content: unknown[]) {
  const position = useRef<{ atEnd: boolean; id?: string; top?: number }>({ atEnd: true });

  function onScroll() {
    const box = scroller.current;
    if (!box) return;
    const first = [...box.querySelectorAll<HTMLElement>("[data-id]")].find(
      (item) => item.offsetTop + item.offsetHeight > box.scrollTop + box.offsetTop,
    );
    position.current = {
      atEnd: box.scrollHeight - box.scrollTop - box.clientHeight < 80,
      id: first?.dataset.id,
      top: first && first.offsetTop - box.scrollTop,
    };
  }

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const { atEnd, id, top = 0 } = position.current;
    if (atEnd) {
      box.scrollTop = box.scrollHeight;
      return;
    }
    const item = id && box.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    if (item) box.scrollTop = item.offsetTop - top;
  }, content);

  return {
    onScroll,
    jumpToEnd: () => {
      position.current = { atEnd: true };
    },
  };
}
