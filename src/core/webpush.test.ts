import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  encryptPayload,
  generateVapidKeys,
  isPushEndpoint,
  sendPush,
  validKeys,
  vapidAuthorization,
  type VapidKeys,
} from "./webpush";

const b64 = (s: string) => Buffer.from(s, "base64url");

/** RFC 8291 Appendix A: the worked example. */
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** What the browser does (RFC 8291 §3 from the receiving side), to check our records independently. */
function decrypt(body: Buffer, uaPrivate: string, auth: string): string {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(b64(uaPrivate));
  const h = (k: Buffer, d: Buffer) => createHmac("sha256", k).update(d).digest();
  const ikm = h(
    h(b64(auth), ecdh.computeSecret(asPublic)),
    Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])]),
  );
  const prk = h(salt, ikm);
  const cek = h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const out = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(out.at(-1)).toBe(2);
  return out.subarray(0, -1).toString("utf8");
}

describe("encryptPayload (RFC 8291)", () => {
  it("reproduces the RFC's worked example byte for byte", () => {
    const body = encryptPayload(
      Buffer.from(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      { salt: b64(RFC.salt), asPrivateKey: b64(RFC.asPrivate) },
    );
    expect(body.toString("base64url")).toBe(RFC.body);
  });

  it("round-trips with fresh keys, which a browser decrypts", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const sub = { p256dh: ua.getPublicKey().toString("base64url"), auth: RFC.auth };
    const body = encryptPayload(Buffer.from('{"title":"Saturday 4s"}'), sub);
    expect(decrypt(body, ua.getPrivateKey().toString("base64url"), RFC.auth)).toBe('{"title":"Saturday 4s"}');
  });
});

describe("VAPID (RFC 8292)", () => {
  const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };

  it("signs a JWT for the push service's origin with the key browsers subscribed with", () => {
    const header = vapidAuthorization(
      "https://fcm.googleapis.com/fcm/send/abc",
      keys,
      new Date("2026-12-05T00:00:00Z"),
    );
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m?.[4]).toBe(keys.publicKey);
    const [, h, c, sig] = m ?? [];
    expect(JSON.parse(b64(c ?? "").toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: Date.parse("2026-12-05T12:00:00Z") / 1000,
      sub: "https://ocaptain.test",
    });
    const pub = b64(keys.publicKey);
    const key = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pub.subarray(1, 33).toString("base64url"),
        y: pub.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, b64(sig ?? ""))).toBe(true);
  });
});

describe("endpoints and keys", () => {
  it("only talks to known push services", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/QGuQ")).toBe(true);
    expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=x")).toBe(true);
    expect(isPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isPushEndpoint("https://fcm.googleapis.com.evil.test/x")).toBe(false);
    expect(isPushEndpoint("https://169.254.169.254/latest")).toBe(false);
    expect(isPushEndpoint("https://localhost:3000/x")).toBe(false);
    expect(isPushEndpoint("not a url")).toBe(false);
  });

  it("checks key shapes", () => {
    expect(validKeys({ p256dh: RFC.uaPublic, auth: RFC.auth })).toBe(true);
    expect(validKeys({ p256dh: RFC.auth, auth: RFC.auth })).toBe(false);
  });

  it("sends encrypted, and reports expired subscriptions as gone", async () => {
    const keys: VapidKeys = { ...generateVapidKeys(), subject: "https://ocaptain.test" };
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: RFC.uaPublic, auth: RFC.auth };
    const ok = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await sendPush(sub, { title: "x" }, keys, { fetchImpl: ok, topic: "game:1" })).toBe("sent");
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "43200", Topic: "game1" });
    expect(await sendPush(sub, {}, keys, { fetchImpl: async () => new Response(null, { status: 410 }) })).toBe("gone");
    expect(await sendPush(sub, {}, keys, { fetchImpl: async () => new Response(null, { status: 500 }) })).toBe(
      "failed",
    );
    expect(await sendPush({ ...sub, endpoint: "https://evil.test/x" }, {}, keys, { fetchImpl: ok })).toBe("gone");
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
