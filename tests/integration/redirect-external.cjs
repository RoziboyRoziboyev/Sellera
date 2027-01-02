/**
 * `next start` ichida Telegram va Meta so'rovlarini soxta serverga buradi. Ilova kodi o'zgarmaydi:
 * sinov ham production'dagi manzillarni yasaydigan kodni ishlatadi. Boshqa tashqi manzil bloklanadi.
 */
const STACK = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ROUTES = [
  ["https://api.telegram.org", "/external/telegram"],
  ["https://graph.facebook.com", "/external/meta"],
];
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  for (const [origin, path] of ROUTES) {
    if (url.startsWith(origin)) return realFetch(`${STACK}${path}${url.slice(origin.length)}`, init);
  }
  const { hostname } = new URL(url, STACK);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") {
    return Promise.reject(new TypeError(`integratsiya sinovi: tashqi so'rov bloklandi (${hostname})`));
  }
  return realFetch(input, init);
};
