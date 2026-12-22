// A stand-in for the Firebase Auth emulator, for the local browser tests only: firebase-admin accepts unsigned session cookies when FIREBASE_AUTH_EMULATOR_HOST is set,
// and asks this server whether the account still exists. Loopback only; it knows no secrets.
import http from "node:http";

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (!req.url.includes("accounts:lookup")) return res.end("{}");
      const ids = JSON.parse(body || "{}").localId ?? [];
      res.end(JSON.stringify({ users: ids.map((localId) => ({ localId, email: `${localId}@example.com`, emailVerified: true, tenantId: "tori-local", validSince: "0", disabled: false, createdAt: "0", lastLoginAt: "0", providerUserInfo: [] })) }));
    });
  })
  .listen(Number(process.env.AUTH_STUB_PORT ?? 9199), "127.0.0.1");
