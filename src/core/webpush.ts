/**
 * Web Push, the protocol (ADR 0015): RFC 8291 message encryption (aes128gcm) and RFC 8292 VAPID, on
 * node:crypto, with no dependency. The push service (Apple, Google, Mozilla, Microsoft) only ever sees
 * ciphertext; the browser that subscribed decrypts it.
 *
 * Endpoints come from browsers, through player links: the server POSTs to them, so only the known push
 * services are allowed (no requests to arbitrary hosts).
 */
import {
  createECDH,
  createHmac,
  createCipheriv,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";

export interface PushSubscriptionKeys {
  endpoint: string;
  /** The browser's P-256 public key, base64url (65 bytes uncompressed). */
  p256dh: string;
  /** The browser's 16-byte auth secret, base64url. */
  auth: string;
}

export interface VapidKeys {
  /** base64url, 65-byte uncompressed P-256 point: the applicationServerKey browsers subscribe with. */
  publicKey: string;
  /** base64url, 32-byte private scalar. */
  privateKey: string;
  /** Who to contact about this sender: an https URL or mailto:. */
  subject: string;
}

const b64 = (s: string) => Buffer.from(s, "base64url");
const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

/** Push services browsers use today. Anything else is refused before any request is made. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.port && !u.username && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

/** A subscription's keys have the right shapes (65-byte point, 16-byte secret). */
export function validKeys(k: Pick<PushSubscriptionKeys, "p256dh" | "auth">): boolean {
  const p = b64(k.p256dh);
  return p.length === 65 && p[0] === 0x04 && b64(k.auth).length === 16;
}

/** Fixed inputs for the RFC test vector; real sends use fresh random ones. */
export interface EncryptOptions {
  salt?: Buffer;
  /** Sender's ephemeral private key. */
  asPrivateKey?: Buffer;
  recordSize?: number;
}

/** RFC 8291: one aes128gcm record carrying `plaintext` to the subscription's browser. */
export function encryptPayload(
  plaintext: Buffer,
  sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">,
  opts: EncryptOptions = {},
) {
  const uaPublic = b64(sub.p256dh);
  const authSecret = b64(sub.auth);
  const ecdh = createECDH("prime256v1");
  if (opts.asPrivateKey) ecdh.setPrivateKey(opts.asPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);
  const salt = opts.salt ?? randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const rs = opts.recordSize ?? 4096;
  // The last (only) record ends with the 0x02 delimiter.
  const padded = Buffer.concat([plaintext, Buffer.from([2])]);
  if (padded.length + 16 > rs) throw new Error("Push payload too large for one record");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** RFC 8292: the Authorization header for one push service origin, valid for 12 hours. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = new Date()): string {
  const pub = b64(keys.publicKey);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: keys.subject,
  };
  const data = `${enc({ typ: "JWT", alg: "ES256" })}.${enc(claims)}`;
  const sig = sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${data}.${sig}, k=${keys.publicKey}`;
}

/** A fresh VAPID key pair (scripts/vapid-keys.mts). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = publicKey.export({ format: "jwk" });
  const priv = privateKey.export({ format: "jwk" });
  if (!pub.x || !pub.y || !priv.d) throw new Error("P-256 key export failed");
  return {
    publicKey: Buffer.concat([Buffer.from([4]), b64(pub.x), b64(pub.y)]).toString("base64url"),
    privateKey: priv.d,
  };
}

export type PushOutcome = "sent" | "gone" | "failed";

/**
 * POST one encrypted message. "gone": the subscription expired or was turned off (404/410): delete it.
 * `fetchImpl` is for tests.
 */
export async function sendPush(
  sub: PushSubscriptionKeys,
  payload: object,
  keys: VapidKeys,
  {
    ttlSeconds = 12 * 3600,
    topic,
    fetchImpl = fetch,
  }: { ttlSeconds?: number; topic?: string; fetchImpl?: typeof fetch } = {},
): Promise<PushOutcome> {
  if (!isPushEndpoint(sub.endpoint)) return "gone";
  const body = encryptPayload(Buffer.from(JSON.stringify(payload)), sub);
  try {
    const res = await fetchImpl(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(sub.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(ttlSeconds),
        Urgency: "normal",
        // Topics replace an undelivered message with the same topic (32 base64url chars at most).
        ...(topic ? { Topic: topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}),
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
