import type { User } from "firebase/auth";
import { useState, type FormEvent } from "react";
import { api } from "@/client/api";
import { otherPerson, type Conversation } from "@/client/types";
import { Notice, type NoticeText } from "./Notice";

interface Props {
  user: User;
  conversations: Conversation[];
  openId: string | null;
  onOpen: (id: string) => void;
  notice: NoticeText | null;
  setNotice: (notice: NoticeText | null) => void;
  onSignOut: () => void;
}

export function ConversationList(props: Props) {
  const { user, conversations, openId, onOpen, notice, setNotice, onSignOut } = props;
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
      const offline = error instanceof TypeError;
      setNotice({
        text: offline ? "Can't connect. Check your internet connection." : (error as Error).message,
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside>
      <header>
        <div className="who">
          <strong>{user.displayName || user.email}</strong>
          <small>{user.email}</small>
        </div>
        <button className="link" onClick={onSignOut}>Sign out</button>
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
      <ul className="conversations" aria-label="Conversations">
        {conversations.map((conversation) => {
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
                  {last ? `${last.senderId === user.uid ? "You: " : ""}${last.text}` : "No messages yet"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
