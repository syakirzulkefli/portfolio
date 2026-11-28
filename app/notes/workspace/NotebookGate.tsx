import Link from "next/link";
import styles from "./notebook.module.css";

export default function NotebookGate({ reason }: { reason: string }) {
  return <div className={styles.notebook} data-theme="light"><main className={styles.gate}><section className={styles.gateCard}>
    <Link className={styles.brand} href="/" prefetch={false}><span>syakir</span></Link>
    <h1>Notes</h1>
    <p>Sign in with your owner account.</p>
    {reason === "missing_config" ? <p role="alert">The notebook connection needs configuring. Please check the Supabase environment settings.</p> : <>
      {reason === "forbidden" && <p role="alert">This notebook belongs to the site owner. Sign in with your owner account to continue.</p>}
      <a href="/api/auth/signin?provider=google&next=%2Fnotes">Continue with Google</a>
      <a href="/api/auth/signin?provider=github&next=%2Fnotes">Continue with GitHub</a>
      <Link href="/login?next=%2Fnotes" prefetch={false}>Sign in with email</Link>
    </>}
    <small>Private notebook · Portfolio visitors cannot read your notes.</small>
  </section></main></div>;
}
