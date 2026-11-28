"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { safeAuthNext } from "../../api/auth/redirect";
import styles from "../../notes/workspace/notebook.module.css";

type SessionPayload = {
  access_token: string;
  refresh_token: string;
};

export default function AuthCallbackPage() {
  const router = useRouter();

  useEffect(() => {
    const hash = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;
    const fragment = new URLSearchParams(hash);
    const query = new URLSearchParams(window.location.search);
    const accessToken = fragment.get("access_token");
    const refreshToken = fragment.get("refresh_token");
    const nextParam = query.get("next") || "/notes";
    const next = safeAuthNext(nextParam);
    const fail = (error: string) => router.replace(`/login?error=${encodeURIComponent(error)}&next=${encodeURIComponent(next)}`);
    const oauthError = query.get("error") || fragment.get("error");
    const oauthErrorDescription =
      query.get("error_description") || fragment.get("error_description");

    if (oauthError) {
      const normalizedError = oauthError.toLowerCase();
      const normalizedDescription = (oauthErrorDescription || "").toLowerCase();
      const isCancelled =
        normalizedError.includes("access_denied") ||
        normalizedError.includes("cancel") ||
        normalizedDescription.includes("cancel") ||
        normalizedDescription.includes("denied");
      fail(isCancelled ? "cancelled" : "oauth");
      return;
    }

    if (!accessToken || !refreshToken) {
      fail("oauth");
      return;
    }

    const payload: SessionPayload = {
      access_token: accessToken,
      refresh_token: refreshToken,
    };

    void fetch("/api/auth/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (res.ok) {
          router.replace(next);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (body.error === "owner_only") {
          fail("owner_only");
          return;
        }
        if (body.error === "forbidden") {
          fail("forbidden");
          return;
        }
        if (body.error === "config") {
          fail("config");
          return;
        }
        fail("session");
      })
      .catch(() => {
        fail("session");
      });
  }, [router]);

  return (
    <div className={`${styles.notebook} ${styles.authPage}`} data-theme="light"><main className={styles.gate}><section className={styles.gateCard}>
      <h1>Signing in</h1><p role="status">Opening your notes…</p>
    </section></main></div>
  );
}
