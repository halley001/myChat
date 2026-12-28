import type { User } from "firebase/auth";
import { useState, type FormEvent } from "react";
import { api, apiErrorMessage } from "@/client/api";
import type { Conversation } from "@/client/types";
import { Dialog } from "./Dialog";
import { Notice, type NoticeText } from "./Notice";

interface Props {
  user: User;
  conversation: Conversation;
  name: string;
  onClose: () => void;
}

export function ReportDialog({ user, conversation, name, onClose }: Props) {
  const [reason, setReason] = useState("");
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [notice, setNotice] = useState<NoticeText | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState("sending");
    setNotice(null);
    try {
      await api(user, "POST", `/conversations/${conversation.id}/report`, { reason });
      setState("sent");
      setNotice({ text: `Report sent. ${name} won't be told. You can also block them.` });
    } catch (error) {
      setState("writing");
      setNotice({ text: apiErrorMessage(error), error: true });
    }
  }

  return (
    <Dialog title={`Report ${name}`} onClose={onClose}>
      {state === "sent" ? (
        <Notice value={notice} />
      ) : (
        <form onSubmit={submit}>
          <label>
            What happened?
            <textarea
              rows={4} maxLength={1000} required
              value={reason} onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <p className="message">The last 30 messages of this chat are included, so we can review them.</p>
          <Notice value={notice} />
          <button className="primary" disabled={state === "sending"}>Send report</button>
        </form>
      )}
    </Dialog>
  );
}
