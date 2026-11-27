// The connection to Valkey that the runner and the web server both use.
import { RedisClient } from "bun";

// A client that keeps trying to reconnect for as long as Valkey is away. While it's
// disconnected, commands not yet sent wait in its *offline queue* and are sent once it's
// back, so a short Valkey restart is only a stall; a command already sent when the
// connection drops fails. Bun's default gives up after 20 attempts, about 30 s, and then
// fails every command for good, even once Valkey is back (runner component doc, section
// 2.5). The highest limit Bun accepts, at most 2 s per attempt, is about 270 years.
export function connectValkey(url: string): RedisClient {
  return new RedisClient(url, { autoReconnect: true, maxRetries: 2 ** 32 - 1, enableOfflineQueue: true });
}
