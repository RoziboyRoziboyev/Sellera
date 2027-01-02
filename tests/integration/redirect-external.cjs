/**
 * `next start` ichida Telegram, Meta, Oson Pochta, GAPI va CRM so'rovlarini soxta serverga buradi. Ilova kodi o'zgarmaydi:
 * sinov ham production'dagi manzillarni yasaydigan kodni ishlatadi. Boshqa tashqi manzil bloklanadi.
 */
const STACK = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ROUTES = [
  ["https://api.telegram.org", "/external/telegram"],
  ["https://graph.facebook.com", "/external/meta"],
  ["https://osonpochta.uz/api/v1", "/external/pochta"],
  ["https://console.gapi.uz", "/external/gapi"],
];
// CRM manzili `https.request` bilan, DNS tekshiruvidan keyin chaqiriladi: faqat sinov domeni buriladi, qolgani bloklanadi
const CRM_HOST = "crm.integration.example.com";
const http = process.getBuiltinModule("node:http");
const https = process.getBuiltinModule("node:https");
const dns = process.getBuiltinModule("node:dns/promises");
const realLookup = dns.lookup;
dns.lookup = async (host, options) =>
  host === CRM_HOST ? [{ address: "93.184.216.34", family: 4 }] : realLookup(host, options);
https.request = (options, callback) => {
  if (options.hostname !== CRM_HOST) throw new TypeError(`integratsiya sinovi: tashqi so'rov bloklandi (${options.hostname})`);
  const stack = new URL(STACK);
  return http.request({ host: stack.hostname, port: stack.port, path: `/external/crm${options.path}`, method: options.method, headers: options.headers }, callback);
};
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
