import {
  EmailAuthProvider, deleteUser, reauthenticateWithCredential, updateProfile, type User,
} from "firebase/auth";
import { useState, type FormEvent } from "react";
import { api, apiErrorMessage } from "@/client/api";
import { authErrorMessage, errorCode } from "@/client/auth-errors";
import { Dialog } from "./Dialog";
import { Notice, type NoticeText } from "./Notice";

interface Props {
  user: User;
  name: string;
  onRenamed: (name: string) => void;
  onSignOut: () => void;
  onClose: () => void;
}

/** Errors here come from either Firebase (with an auth/ code) or our API. */
const message = (error: unknown) =>
  errorCode(error).startsWith("auth/") ? authErrorMessage(error) : apiErrorMessage(error);

export function Settings({ user, name, onRenamed, onSignOut, onClose }: Props) {
  const [draft, setDraft] = useState(name);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeText | null>(null);

  async function run(event: FormEvent, action: () => Promise<NoticeText | null>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (error) {
      setNotice({ text: message(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function rename(): Promise<NoticeText> {
    const next = draft.trim();
    if (!next) return { text: "Enter a name.", error: true };
    await updateProfile(user, { displayName: next });
    await api(user, "PUT", "/account"); // Copies the name into every chat.
    onRenamed(next);
    return { text: "Name saved." };
  }

  async function deleteAccount() {
    if (!user.email) return null;
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } catch (error) {
      const wrong = ["auth/invalid-credential", "auth/wrong-password"].includes(errorCode(error));
      return { text: wrong ? "That password isn't right." : message(error), error: true };
    }
    await api(user, "DELETE", "/account");
    await deleteUser(user); // Signs out, which closes all of this.
    return null;
  }

  return (
    <Dialog title="Settings" onClose={onClose}>
      <form onSubmit={(event) => run(event, rename)}>
        <label>
          Name
          <input
            autoComplete="name" maxLength={60} required
            value={draft} onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <button className="primary" disabled={busy}>Save name</button>
      </form>
      <Notice value={notice} />
      {deleting ? (
        <form onSubmit={(event) => run(event, deleteAccount)}>
          <p>
            <strong>Delete your account?</strong> This erases your messages for everyone and can&apos;t be
            undone. People you chatted with keep their own messages.
          </p>
          <label>
            Your password
            <input
              type="password" autoComplete="current-password" required
              value={password} onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>{busy ? "Deleting…" : "Delete forever"}</button>
        </form>
      ) : (
        <nav className="links">
          <button type="button" className="link" onClick={onSignOut}>Sign out</button>
          <button type="button" className="link" onClick={() => setDeleting(true)}>Delete account</button>
        </nav>
      )}
    </Dialog>
  );
}
