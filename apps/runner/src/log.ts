// The runner's logger: structured JSON lines (D47), from the shared package.
import { makeLogger } from "@exhibition/shared";

export { describeError, errorFields, type Logger } from "@exhibition/shared";
export const log = makeLogger("runner");
