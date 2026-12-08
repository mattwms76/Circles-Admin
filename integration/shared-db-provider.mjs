// Author: Grok
// OFFLINE ONLY preload for the real built admin server. No production auth code
// is replaced: the fixed provider /user transport is routed to this local Auth
// fixture, which requires a synthetic password + RFC 6238 TOTP for AAL2 issuance.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { SignJWT, jwtVerify } from "jose";
import { Pool } from "pg";

if (process.env.INTEROP_FIXTURE !== "1") throw new Error("Not a fixture");
const issuer = "https://vvclcsqletcxzoaayqzq.supabase.co/auth/v1";
const key = Buffer.from(process.env.INTEROP_PROVIDER_SECRET, "hex");
const totpSecret = Buffer.from(process.env.INTEROP_TOTP_SECRET, "hex");
const subjects = JSON.parse(process.env.INTEROP_SUBJECTS);
const auth = new Pool({
  host: "127.0.0.1",
  port: Number(process.env.INTEROP_PG_PORT),
  database: "postgres",
  user: "supabase_admin",
  max: 1,
});
function totp(offset = 0) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const hash = createHmac("sha1", totpSecret).update(counter).digest();
  const start = hash[19] & 15;
  return String((hash.readUInt32BE(start) & 0x7fffffff) % 1000000).padStart(
    6,
    "0"
  );
}
async function token(subject, aal) {
  return new SignJWT({
    role: "authenticated",
    aal,
    session_id: subject.session,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject.id)
    .setIssuer(issuer)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("20m")
    .sign(key);
}
const provider = createServer(async (req, res) => {
  res.setHeader("content-type", "application/json");
  try {
    if (req.method === "GET" && req.url === "/user") {
      const bearer = req.headers.authorization?.replace(/^Bearer /, "");
      const { payload } = await jwtVerify(bearer, key, {
        issuer,
        audience: "authenticated",
        algorithms: ["HS256"],
      });
      if (!subjects.some(subject => subject.id === payload.sub))
        throw new Error("Unknown subject");
      res.end(JSON.stringify({ id: payload.sub, is_anonymous: false }));
      return;
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) throw new Error("Body too large");
    }
    const body = JSON.parse(raw);
    const subject = subjects.find(subject => subject.label === body.label);
    if (!subject || body.password !== process.env.INTEROP_PROVIDER_PASSWORD)
      throw new Error("Denied");
    let aal = "aal1";
    if (req.url === "/mfa") {
      if (![-1, 0, 1].some(offset => body.code === totp(offset)))
        throw new Error("MFA denied");
      await auth.query("UPDATE auth.sessions SET aal='aal2' WHERE id=$1", [
        subject.session,
      ]);
      aal = "aal2";
    } else if (req.url !== "/password") throw new Error("Not found");
    res.end(JSON.stringify({ accessToken: await token(subject, aal) }));
  } catch {
    res.statusCode = 401;
    res.end(
      JSON.stringify({ error: "Synthetic provider authentication denied" })
    );
  }
});
await new Promise(resolve =>
  provider.listen(
    Number(process.env.INTEROP_PROVIDER_PORT),
    "127.0.0.1",
    resolve
  )
);
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${issuer}/user`) {
    return nativeFetch(
      `http://127.0.0.1:${process.env.INTEROP_PROVIDER_PORT}/user`,
      init
    );
  }
  if (!url.startsWith("http://127.0.0.1:"))
    throw new Error("External network forbidden in fixture");
  return nativeFetch(input, init);
};
process.on("SIGTERM", () => provider.close(() => void auth.end()));
