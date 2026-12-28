import { sendEmailVerification, type User } from "firebase/auth";
import { useCallback, useEffect } from "react";
import { authErrorMessage } from "@/client/auth-errors";
import { Notice, type NoticeText } from "./Notice";

interface Props {
  user: User;
  notice: NoticeText | null;
  setNotice: (notice: NoticeText | null) => void;
  onVerified: (user: User) => Promise<void>;
  onSignOut: () => void;
}

export function VerifyEmail({ user, notice, setNotice, onVerified, onSignOut }: Props) {
  const check = useCallback(async () => {
    await user.reload();
    if (user.emailVerified) await onVerified(user);
    return user.emailVerified;
  }, [user, onVerified]);

  // People usually come back here from the email, so check when they do.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") check().catch(console.error);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  async function run(action: () => Promise<NoticeText | null>) {
    try {
      setNotice(await action());
    } catch (error) {
      setNotice({ text: authErrorMessage(error), error: true });
    }
  }

  return (
    <main className="card">
      <h1>Check your email</h1>
      <p>
        We sent a verification link to <strong>{user.email}</strong>. Open it, then come back here.
      </p>
      <Notice value={notice} />
      <button
        className="primary"
        onClick={() => run(async () =>
          (await check()) ? null : { text: "Not verified yet. Open the link in the email first.", error: true },
        )}
      >
        I&apos;ve verified my email
      </button>
      <nav className="links">
        <button
          className="link"
          onClick={() => run(async () => {
            await sendEmailVerification(user);
            return { text: "Sent. Check your spam folder if it doesn't arrive." };
          })}
        >
          Send the link again
        </button>
        <button className="link" onClick={onSignOut}>Sign out</button>
      </nav>
    </main>
  );
}
