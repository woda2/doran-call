// Only handle navigation to this app. Never cache settings, calls or API traffic.
const root = new URL(self.registration.scope);
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== root.origin || ![root.pathname, root.pathname + "index.html"].includes(url.pathname)) return;
  event.respondWith(fetch(request, { cache: "no-cache" }).catch(() => new Response(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>도란도란 전화</title><body style="background:#e6f4f6;color:#14324b;text-align:center;font:17px system-ui;padding:18vh 16px">
    <h1>도란도란 전화</h1><p>통화하려면 인터넷이 필요해요.</p><p>연결을 확인하고 다시 열어 주세요.</p>
    <a style="display:inline-block;margin-top:16px;padding:12px 24px;background:#087398;color:white;border-radius:24px" href="./">다시 열기</a></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});
