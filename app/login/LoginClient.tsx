"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { safeAuthNext } from "../api/auth/redirect";
import styles from "../notes/workspace/notebook.module.css";

type Props = { next: string; initialError: string | null; configured: boolean; mode: "signin" | "password"; ownerEmail: string | null; passwordUpdated: boolean };
const errors: Record<string, string> = {
  forbidden_origin: "Please sign in again using this refreshed page.",
  config: "Sign-in is not configured yet.", provider_unavailable: "Could not connect to sign-in. Please try again.", provider: "This sign-in provider is unavailable.",
  cancelled: "Sign-in was cancelled.", oauth: "Sign-in could not finish. Please try again.", session: "Could not start your session. Please try again.",
  owner_only: "Use your owner account to sign in.", forbidden: "This account does not have access to your notes.",
  missing_email_or_password: "Enter your email and password.", invalid_credentials: "Email or password is incorrect. If you usually use Google or GitHub, choose Set or change password first.",
  email_not_verified: "Verify your email before signing in.", invalid_json: "Could not read the form. Please try again.",
  invalid_password: "Use a password with at least 8 characters.", password_mismatch: "The two passwords do not match.",
  same_password: "Choose a different password.", reauthentication_needed: "Sign in with Google or GitHub again, then set your password.",
  password_update_failed: "Could not save the password. Please try again.", unauthenticated: "Sign in with Google or GitHub to set your password.",
  rate_limited: "Too many attempts. Wait a moment, then try again.", invalid_session: "Could not start your session. Please try again.", missing_config: "Sign-in is not configured yet.",
};

export default function LoginClient({ next, initialError, configured, mode, ownerEmail, passwordUpdated }: Props) {
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(()=>{const reset=()=>setBusy(false);window.addEventListener("pageshow",reset);return()=>window.removeEventListener("pageshow",reset);},[]);
  const safeNext = safeAuthNext(next);
  const settingPassword = mode === "password";
  const setupUrl = `/login?mode=password&next=${encodeURIComponent(safeNext)}`;
  const destination = settingPassword ? setupUrl : safeNext;
  const needsSSO = settingPassword && (!ownerEmail || initialError === "reauthentication_needed" || initialError === "unauthenticated");
  const canShowForm = configured && (!settingPassword || (!!ownerEmail && !needsSSO));
  return <div className={`${styles.notebook} ${styles.authPage}`} data-theme="light"><main className={styles.gate}>
    <section className={`${styles.gateCard} ${styles.loginCard}`}>
      <Link href="/" prefetch={false} className={styles.brand}>syakir</Link>
      <h1>{settingPassword ? "Set password" : "Sign in"}</h1>
      <p>{settingPassword ? ownerEmail ? "Add a password to your existing notes account." : "Continue with Google or GitHub once to set a password for your existing account." : "Use your owner email and password."}</p>
      {!configured && <p className={styles.authFeedback} role="alert">Sign-in is not configured yet.</p>}
      {initialError && <p className={styles.authFeedback} role="alert">{errors[initialError] ?? "Sign-in failed. Please try again."}</p>}
      {passwordUpdated && <p className={styles.authFeedback} role="status">Password saved. You can now sign in with your email and password.</p>}
      {canShowForm && <form className={styles.loginForm} action={settingPassword ? "/api/auth/password/update" : "/api/auth/password/signin"} method="post" autoComplete="on" onSubmit={()=>setBusy(true)}>
        <input type="hidden" name="next" value={safeNext}/>
        <label htmlFor="login-email">Email</label>
        <input id="login-email" name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required defaultValue={settingPassword ? ownerEmail ?? "" : ""} readOnly={settingPassword}/>
        <label htmlFor="login-password">{settingPassword ? "New password" : "Password"}</label>
        <div className={styles.passwordInput}><input id="login-password" name="password" type={showPassword ? "text" : "password"} autoComplete={settingPassword ? "new-password" : "current-password"} required minLength={settingPassword ? 8 : undefined}/>
          <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={()=>setShowPassword(!showPassword)}>{showPassword ? "Hide" : "Show"}</button></div>
        {settingPassword && <><label htmlFor="confirm-password">Confirm password</label><input id="confirm-password" name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={8}/></>}
        <button type="submit" className={styles.authSubmit} disabled={busy}>{busy ? settingPassword ? "Saving…" : "Signing in…" : settingPassword ? "Save password" : "Sign in"}</button>
      </form>}
      {configured && (!settingPassword || needsSSO) && <>
        {!settingPassword && <div className={styles.authDivider}>or</div>}
        <a href={`/api/auth/signin?provider=google&next=${encodeURIComponent(destination)}`}>Continue with Google</a>
        <a href={`/api/auth/signin?provider=github&next=${encodeURIComponent(destination)}`}>Continue with GitHub</a>
      </>}
      <div className={styles.authLinks}>
        {settingPassword ? <Link href={`/login?next=${encodeURIComponent(safeNext)}`} prefetch={false}>Back to sign in</Link> : <Link href={setupUrl} prefetch={false}>Set or change password</Link>}
        <Link href={safeNext} prefetch={false}>Back to notes</Link>
      </div>
    </section>
  </main></div>;
}
