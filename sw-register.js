// Registers the service worker (kept as a file so the page needs no inline scripts: stricter security headers).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
}
