// The web server's settings (web component doc, section 5), from environment variables
// set by the ConfigMaps (D45): the shared settings, extended with the web server's own
// and checked in one go. The values live only in the ConfigMaps, so there are no defaults.
import { parseEnvironment, positiveWholeNumber, SharedEnvironment, toSettings } from "@exhibition/shared";
import { z } from "zod";

const WebEnvironment = SharedEnvironment.extend({
  VALKEY_HOST: z.string().min(1),
  VALKEY_PORT: positiveWholeNumber,
  PORT: positiveWholeNumber, // the port the server listens on
  PRESENCE_EXPIRE_SECONDS: positiveWholeNumber,
  CLIENT_MAX_OPEN_CONNECTIONS: positiveWholeNumber,
  CLIENT_MAX_REQUESTS_PER_WINDOW: positiveWholeNumber,
  CLIENT_REQUEST_WINDOW_SECONDS: positiveWholeNumber,
  // The pods allowed to say who the visitor is, in X-Forwarded-For: Traefik's (D110).
  TRUSTED_PROXY_CIDR: z.string().regex(/^(\d{1,3}\.){3}\d{1,3}\/([0-9]|[12][0-9]|3[0-2])$/, "an IPv4 range such as 10.42.0.0/16"),
});

export type WebConfig = ReturnType<typeof loadWebConfig>;

export function loadWebConfig(env: Record<string, string | undefined> = process.env) {
  const parsedEnv = parseEnvironment(WebEnvironment, env);
  return {
    sharedSettings: toSettings(parsedEnv),
    valkeyHost: parsedEnv.VALKEY_HOST,
    valkeyPort: parsedEnv.VALKEY_PORT,
    port: parsedEnv.PORT,
    presenceExpireSeconds: parsedEnv.PRESENCE_EXPIRE_SECONDS,
    clientAddressLimits: {
      openConnectionsPerAddress: parsedEnv.CLIENT_MAX_OPEN_CONNECTIONS,
      requestsPerWindow: parsedEnv.CLIENT_MAX_REQUESTS_PER_WINDOW,
      requestWindowSeconds: parsedEnv.CLIENT_REQUEST_WINDOW_SECONDS,
    },
    trustedProxyCidr: parsedEnv.TRUSTED_PROXY_CIDR,
  };
}
