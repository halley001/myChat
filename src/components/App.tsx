"use client";

import {
  createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, signOut, updateProfile,
  type User,
} from "firebase/auth";
import { useCallback, useEffect, useState } from "react";
import { authErrorMessage } from "@/client/auth-errors";
import { connect, type ClientConfig, type Firebase } from "@/client/firebase";
import { AuthForm } from "./AuthForm";
import { Chat } from "./Chat";
import { OfflineBanner } from "./OfflineBanner";
import type { NoticeText } from "./Notice";
import { VerifyEmail } from "./VerifyEmail";

type View =
  | { name: "message"; text: string }
  | { name: "auth" }
  | { name: "verify"; user: User }
  | { name: "chat"; user: User };

export function App({ config }: { config: ClientConfig }) {
  const [firebase, setFirebase] = useState<Firebase | null>(null);
  const [view, setView] = useState<View>({ name: "message", text: "Loading…" });
  const [verifyNotice, setVerifyNotice] = useState<NoticeText | null>(null);

  const enterChat = useCallback(async (user: User) => {
    // A token issued before verification still says "unverified" for up to an
    // hour, and Firestore and the API go by the token. Replace it first.
    const { claims } = await user.getIdTokenResult();
    if (!claims.email_verified) await user.getIdToken(true);
    // Ignore this if they signed out, or into another account, meanwhile.
    if (connect(config).auth.currentUser === user) setView({ name: "chat", user });
  }, [config]);

  useEffect(() => {
    const connected = connect(config);
    setFirebase(connected);
    return onAuthStateChanged(connected.auth, (user) => {
      setVerifyNotice(null);
      if (!user) {
        setView({ name: "auth" });
      } else if (user.emailVerified) {
        setView({ name: "message", text: "Loading…" });
        enterChat(user).catch((error) => {
          console.error(error);
          setView({
            name: "message",
            text: "Couldn't sign you in. Check your connection and reload the page.",
          });
        });
      } else {
        setView({ name: "verify", user });
      }
    });
  }, [config, enterChat]);

  if (!firebase || view.name === "message") {
    return <p className="center">{view.name === "message" ? view.text : "Loading…"}</p>;
  }

  const { auth, db } = firebase;
  const leave = () => {
    setView({ name: "auth" }); // Stop listening before the session ends.
    void signOut(auth);
  };

  async function signUp(name: string, email: string, password: string) {
    const { user } = await createUserWithEmailAndPassword(auth, email, password);
    // The account exists from here on. If either step fails the user is already
    // on the verify screen, where they can ask for another link.
    await updateProfile(user, { displayName: name }).catch(console.error);
    await sendEmailVerification(user).catch((error) =>
      setVerifyNotice({ text: authErrorMessage(error), error: true }),
    );
  }

  switch (view.name) {
    case "auth":
      return <AuthForm auth={auth} signUp={signUp} />;
    case "verify":
      return (
        <VerifyEmail
          user={view.user}
          notice={verifyNotice}
          setNotice={setVerifyNotice}
          onVerified={enterChat}
          onSignOut={leave}
        />
      );
    case "chat":
      return (
        <>
          <OfflineBanner />
          <Chat key={view.user.uid} user={view.user} db={db} onSignOut={leave} />
        </>
      );
  }
}
