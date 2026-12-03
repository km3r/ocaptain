/**
 * The 401 an MCP client gets for a missing, revoked or unknown token: it says
 * what's wrong and points at the resource metadata, so the client can start
 * OAuth (RFC 6750 §3, RFC 9728 §5.1).
 */
export function invalidTokenResponse(description: string, resourceMetadataUrl: string): Response {
  // Header values must be ASCII, with no quotes or backslashes inside a quoted
  // string; the friendly wording (arrows, curly quotes) goes in the body.
  const headerSafe = description
    .replace(/[^\x20-\x7e]|["\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Response.json(
    { error: "invalid_token", error_description: description },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer error="invalid_token", error_description="${headerSafe}", resource_metadata="${resourceMetadataUrl}"`,
      },
    },
  );
}
