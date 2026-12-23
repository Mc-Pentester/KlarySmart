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
      setSyncState((current) => {
        if (!connected) return "offline";
        return current === "offline" ? "pending" : current;
      });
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
      if (!("indexedDB" in window) || !window.isSecureContext || !window.crypto?.subtle) {
        console.error("[KlarySmart sync] Capacités navigateur insuffisantes pour initialiser la synchronisation.", {
          indexedDB: "indexedDB" in window,
          secureContext: window.isSecureContext,
          cryptoSubtle: Boolean(window.crypto?.subtle),
        });
        if (!disposed) setSyncState("error");
        return;
      }
      try {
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
        if (disposed) return;
        try { rememberSyncScope(window.localStorage, organizationId, membershipId); } catch { /* Offline scope persistence is optional. */ }

        const client = createScopedPwaSyncClient(organizationId, membershipId);
        const lockName = "klarysmart-sync:" + organizationId.toLowerCase() + ":" + membershipId.toLowerCase();
        stopSync = startPwaSync(client, window, (summary) => {
          if (disposed) return;
          if (summary.blocked > 0) setSyncState("blocked");
          else if (summary.serverPending > 0) setSyncState("queued");
          else if (summary.retried > 0 || summary.hasMore) setSyncState("pending");
          else setSyncState("synced");
          window.dispatchEvent(new Event("klarysmart:sync-settled"));
        }, (error) => {
          if (disposed) return;
          const originalError = error instanceof SyncHttpError ? error.originalError : undefined;
          console.error("[KlarySmart sync] Échec d'un cycle de synchronisation.", {
            error,
            errorName: error instanceof Error ? error.name : typeof error,
            errorMessage: error instanceof Error ? error.message : String(error),
            requestPath: error instanceof SyncHttpError ? error.requestPath : undefined,
            originalError: originalError instanceof Error
              ? {
                  name: originalError.name,
                  message: originalError.message,
                  stack: originalError.stack,
                }
              : originalError,
            browserOnline: navigator.onLine,
          });
          if (error instanceof SyncHttpError && error.status === 401) setSyncState("auth-required");
          else if (error instanceof SyncHttpError && error.status === 0) {
            // navigator.onLine only reports network-interface state. The school
            // server may be intentionally stopped while this device stays online.
            setSyncState("offline");
          } else if (error instanceof Error && error.message === "SYNC_LOCK_BUSY") setSyncState("pending");
          else setSyncState("error");
        }, lockName);
      } catch (error) {
        // A stopped/unreachable school server is a normal offline condition,
        // even when Wi-Fi keeps navigator.onLine === true.
        if (error instanceof TypeError) {
          // A server outage is distinct from a browser network outage. Reuse
          // the last authenticated scope only when this device has one saved.
          const rememberedScope = readRememberedSyncScope(window.localStorage);
          if (!disposed) setSyncState(rememberedScope ? "offline" : "error");
        } else {
          console.error("[KlarySmart sync] Échec de l'initialisation du client PWA.", error);
          if (!disposed) setSyncState("error");
        }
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
    syncState === "offline" ? "Serveur indisponible — modifications conservées sur cet appareil" :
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
