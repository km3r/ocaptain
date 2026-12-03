/** RFC 9728 metadata for /mcp, served by the @better-auth/mcp plugin (it matches this path itself). */
import { auth } from "@/lib/auth";

export const GET = (request: Request) => auth.handler(request);
