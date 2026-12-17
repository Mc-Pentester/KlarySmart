"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createScopedPwaSyncClient, readRememberedSyncScope, rememberSyncScope, startPwaSync, SyncHttpError } from "@/src/sync/client";

type SyncState = "idle" | "synced" | "queued" | "pending" | "blocked" | "auth-required" | "offline" | "error";
type SessionResponse = {
  principal?: { organizationId?: string; membershipId?: string };
};

export function PwaRegister() {
  const [online, setOnline] = useState(true);
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const [sessionCheck, setSessionCheck] = useState(0);
  const pathname = usePathname();

  useEffect(() => {
    const update = () => {
      const connected = navigator.onLine;
      setOnline(connected);
      if (!connected) setSyncState("offline");
    };
    update();
    const recheckSession = () => setSessionCheck((value) => value + 1);
    window.addEventListener("online", update);
    window.addEventListener("online", recheckSession);
    window.addEventListener("offline", update);
    window.addEventListener("focus", recheckSession);
    window.addEventListener("klarysmart:auth-changed", recheckSession);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("online", recheckSession);
      window.removeEventListener("offline", update);
      window.removeEventListener("focus", recheckSession);
      window.removeEventListener("klarysmart:auth-changed", recheckSession);
    };
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // PWA enhancement is optional; the application remains usable without it.
      });
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let stopSync: (() => void) | undefined;

    const initialize = async () => {
      if (!("indexedDB" in window) || !window.isSecureContext || !window.crypto?.subtle) return;
      try {
        const rememberedScope = readRememberedSyncScope();
        if (!navigator.onLine) {
          if (!rememberedScope) {
            if (!disposed) setSyncState("offline");
            return;
          }
          const client = createScopedPwaSyncClient(rememberedScope.organizationId, rememberedScope.membershipId);
          const lockName = "klarysmart-sync:" + rememberedScope.organizationId + ":" + rememberedScope.membershipId;
          stopSync = startPwaSync(client, window, (summary) => {
            if (disposed) return;
            if (summary.blocked > 0) setSyncState("blocked");
            else if (summary.serverPending > 0) setSyncState("queued");
            else setSyncState("offline");
          }, (error) => {
            if (!disposed) setSyncState(error instanceof SyncHttpError && error.status === 0 ? "offline" : "error");
          }, lockName);
          return;
        }
        const response = await fetch("/api/auth/session", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (response.status === 401) {
          if (!disposed) setSyncState("auth-required");
          return;
        }
        if (!response.ok) throw new Error("SESSION_CHECK_FAILED");
        const session = await response.json() as SessionResponse;
        const organizationId = session.principal?.organizationId;
        const membershipId = session.principal?.membershipId;
        if (typeof organizationId !== "string" || typeof membershipId !== "string") {
          throw new Error("SESSION_IDENTITY_INVALID");
        }
        rememberSyncScope({ organizationId, membershipId });
        if (disposed) return;

        const client = createScopedPwaSyncClient(organizationId, membershipId);
        const lockName = "klarysmart-sync:" + organizationId.toLowerCase() + ":" + membershipId.toLowerCase();
        stopSync = startPwaSync(client, window, (summary) => {
          if (disposed) return;
          if (summary.blocked > 0) setSyncState("blocked");
          else if (summary.serverPending > 0) setSyncState("queued");
          else if (summary.retried > 0 || summary.hasMore) setSyncState("pending");
          else {
            setSyncState("synced");
            window.dispatchEvent(new Event("klarysmart:sync-settled"));
          }
        }, (error) => {
          if (disposed) return;
          if (error instanceof SyncHttpError && error.status === 401) setSyncState("auth-required");
          else if (error instanceof SyncHttpError && error.status === 0) setSyncState("offline");
          else if (error instanceof Error && error.message === "SYNC_LOCK_BUSY") setSyncState("pending");
          else setSyncState("error");
        }, lockName);
      } catch {
        if (!disposed) setSyncState(navigator.onLine ? "error" : "offline");
      }
    };

    void initialize();
    return () => {
      disposed = true;
      stopSync?.();
    };
  }, [pathname, sessionCheck]);

  const statusText =
    syncState === "synced" ? "Échanges du client terminés ; traitement serveur éventuel non confirmé" :
    syncState === "queued" ? "Opérations reçues par le serveur ; application métier en cours" :
    syncState === "pending" ? "Synchronisation partielle : opérations en attente" :
    syncState === "blocked" ? "Synchronisation bloquée : intervention requise" :
    syncState === "auth-required" ? "Connexion requise pour synchroniser" :
    syncState === "offline" ? "Synchronisation en attente du réseau" :
    syncState === "error" ? "Synchronisation indisponible" : "Synchronisation en attente";

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only" data-network-state={online ? "online" : "offline"}>
        {online ? "Connexion réseau disponible" : "Connexion réseau indisponible"}
      </div>
      <div role="status" aria-live="polite" className="pwa-sync-indicator" data-sync-state={syncState}>
        <span className="pwa-sync-indicator__dot" aria-hidden="true" />
        <span>{statusText}</span>
      </div>
    </>
  );
}
