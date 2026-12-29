import type { User } from "firebase/auth";
import { useState, type FormEvent } from "react";
import { api, apiErrorMessage } from "@/client/api";
import { otherPerson, type Conversation } from "@/client/types";
import { Notice, type NoticeText } from "./Notice";

interface Props {
  user: User;
  name: string;
  conversations?: Conversation[]; // Missing while loading.
  openId: string | null;
  onOpen: (id: string) => void;
  notice: NoticeText | null;
  setNotice: (notice: NoticeText | null) => void;
  onSettings: () => void;
}

export function ConversationList(props: Props) {
  const { user, name, conversations, openId, onOpen, notice, setNotice, onSettings } = props;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const { id } = await api<{ id: string }>(user, "POST", "/conversations", { email });
      setEmail("");
      onOpen(id);
    } catch (error) {
      setNotice({ text: apiErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside>
      <header>
        <div className="who">
          <strong>{name}</strong>
          <small>{user.email}</small>
        </div>
        <button className="link" onClick={onSettings}>Settings</button>
      </header>
      <form className="new-chat" onSubmit={start}>
        <input
          type="email" required aria-label="Email of the person to chat with"
          placeholder="Start a chat by email"
          value={email} onChange={(event) => setEmail(event.target.value)}
        />
        <button className="primary" disabled={busy}>Chat</button>
      </form>
      <Notice value={notice} />
      {!conversations && !notice?.error && <p className="hint">Loading chats…</p>}
      {conversations?.length === 0 && (
        <p className="hint">No chats yet. Enter someone&apos;s email above to start one.</p>
      )}
      <ul className="conversations" aria-label="Conversations">
        {conversations?.map((conversation) => {
          const unread = conversation.unread[user.uid];
          const last = conversation.lastMessage;
          return (
            <li key={conversation.id}>
              <button
                className="conversation"
                aria-current={conversation.id === openId}
                onClick={() => onOpen(conversation.id)}
              >
                <strong>{otherPerson(conversation, user.uid).name}</strong>
                {unread ? <span className="badge" aria-label={`${unread} unread`}>{unread}</span> : null}
                <span className="preview">
                  {!last
                    ? "No messages yet"
                    : last.deleted
                      ? "Message deleted"
                      : `${last.senderId === user.uid ? "You: " : ""}${last.text}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
