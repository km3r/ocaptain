/**
 * Make a VAPID key pair for web push (ADR 0015). Put both in the environment (Vercel → Settings →
 * Environment Variables, Production): VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. Changing them later means
 * every player has to turn notifications on again.
 */
import { generateVapidKeys } from "../src/core/webpush";

const k = generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
