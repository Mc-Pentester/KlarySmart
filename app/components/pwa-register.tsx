"use client";

import { useEffect, useState } from "react";

export function PwaRegister() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);

    if ("serviceWorker" in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // PWA enhancement is optional; the application remains usable without it.
      });
    }

    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      className="sr-only"
      data-network-state={online ? "online" : "offline"}
    >
      {online ? "Connexion réseau disponible" : "Connexion réseau indisponible"}
    </div>
  );
}
