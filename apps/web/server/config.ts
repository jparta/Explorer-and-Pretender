// The web server's settings (web component doc, section 5), from environment variables
// set by the ConfigMaps (D45): the shared settings, extended with the web server's own
// and checked in one go. The values live only in the ConfigMaps, so there are no defaults.
import { parseEnvironment, positiveWholeNumber, SharedEnvironment, toSettings } from "@exhibition/shared";
import { z } from "zod";

const WebEnvironment = SharedEnvironment.extend({
  VALKEY_HOST: z.string().min(1),
  VALKEY_PORT: positiveWholeNumber,
  PORT: positiveWholeNumber, // the port the server listens on
});

export type WebConfig = ReturnType<typeof loadWebConfig>;

export function loadWebConfig(env: Record<string, string | undefined> = process.env) {
  const parsedEnv = parseEnvironment(WebEnvironment, env);
  return {
    sharedSettings: toSettings(parsedEnv),
    valkeyHost: parsedEnv.VALKEY_HOST,
    valkeyPort: parsedEnv.VALKEY_PORT,
    port: parsedEnv.PORT,
  };
}
