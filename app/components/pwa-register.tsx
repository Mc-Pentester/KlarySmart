"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { IndexedDbSyncClientStore, PwaSyncClient, startPwaSync, SyncHttpError } from "@/src/sync/client";

type SyncState = "idle" | "synced" | "auth-required" | "offline" | "error";

export function PwaRegister() {
  const [online, setOnline] = useState(true);
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const pathname = usePathname();
  const previousPath = useRef<string | null>(null);

  useEffect(() => {
    const update = () => {
      const connected = navigator.onLine;
      setOnline(connected);
      if (!connected) setSyncState("offline");
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);

    if ("serviceWorker" in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // PWA enhancement is optional; the application remains usable without it.
      });
    }

    let stopSync: (() => void) | undefined;
    if ("indexedDB" in window && window.isSecureContext && "crypto" in window && window.crypto.subtle) {
      try {
        const client = new PwaSyncClient(new IndexedDbSyncClientStore());
        stopSync = startPwaSync(client, window,
          () => setSyncState("synced"),
          (error) => {
            if (error instanceof SyncHttpError && error.status === 401) setSyncState("auth-required");
            else if (error instanceof SyncHttpError && error.status === 0) setSyncState("offline");
            else setSyncState("error");
          });
      } catch {
        setSyncState("error");
      }
    }

    return () => {
      stopSync?.();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only" data-network-state={online ? "online" : "offline"}>
        {online ? "Connexion réseau disponible" : "Connexion réseau indisponible"}
      </div>
      <div role="status" aria-live="polite" className="sr-only" data-sync-state={syncState}>
        {syncState === "synced" ? "Synchronisation terminée" :
          syncState === "auth-required" ? "Connexion requise pour synchroniser" :
          syncState === "offline" ? "Synchronisation en attente du réseau" :
          syncState === "error" ? "Synchronisation indisponible" : "Synchronisation en attente"}
      </div>
    </>
  );
}
