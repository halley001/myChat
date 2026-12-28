import { sendPasswordResetEmail, signInWithEmailAndPassword, type Auth } from "firebase/auth";
import { useState, type FormEvent } from "react";
import { authErrorMessage, errorCode } from "@/client/auth-errors";
import { Notice, type NoticeText } from "./Notice";

const MODES = {
  signin: { title: "Sign in", submit: "Sign in", link: "Sign in" },
  signup: { title: "Create an account", submit: "Create account", link: "Create an account" },
  reset: { title: "Reset your password", submit: "Send reset link", link: "Forgot password?" },
};
type Mode = keyof typeof MODES;

const MIN_PASSWORD = 8;

interface Props {
  auth: Auth;
  signUp: (name: string, email: string, password: string) => Promise<void>;
}

export function AuthForm({ auth, signUp }: Props) {
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeText | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      if (mode === "signin") {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else if (mode === "signup") {
        await signUp(name.trim(), email.trim(), password);
      } else {
        await sendPasswordResetEmail(auth, email.trim()).catch((error) => {
          if (errorCode(error) !== "auth/user-not-found") throw error;
        });
        setNotice({ text: "If that email has an account, a reset link is on its way." });
      }
    } catch (error) {
      setNotice({ text: authErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="card">
      <h1>myChat</h1>
      <h2>{MODES[mode].title}</h2>
      <form onSubmit={submit}>
        {mode === "signup" && (
          <label>
            Name
            <input
              autoComplete="name" maxLength={60} required
              value={name} onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        <label>
          Email
          <input
            type="email" autoComplete="email" required
            value={email} onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        {mode !== "reset" && (
          <label>
            Password
            <input
              type="password" required
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={mode === "signup" ? MIN_PASSWORD : undefined}
              value={password} onChange={(event) => setPassword(event.target.value)}
            />
          </label>
        )}
        <Notice value={notice} />
        <button className="primary" disabled={busy}>{MODES[mode].submit}</button>
      </form>
      <nav className="links">
        {(Object.keys(MODES) as Mode[]).filter((other) => other !== mode).map((other) => (
          <button
            key={other} type="button" className="link"
            onClick={() => {
              setMode(other);
              setNotice(null);
            }}
          >
            {MODES[other].link}
          </button>
        ))}
      </nav>
    </main>
  );
}
