// Minimal pass-through Service Worker for PWA standalone window support
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // Network-first / browser default: keeps cloud sync and APIs always live
});
