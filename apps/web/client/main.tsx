// Starts the page in the browser.
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import type { EventSourceLike } from "./connection.ts";
import "@fontsource/dm-mono/latin-400.css";
import "@fontsource/dm-mono/latin-500.css";
import "@fontsource/quicksand/latin-600.css";
import "./styles.css";

// The addresses are relative to the page's own, with no leading slash: the page is served under
// /explorer-and-pretender/, and the Gateway strips that path before the server sees it (D133).
// EventSource's handlers take arguments that the page doesn't use, hence the cast.
const openEventSource = (cursor: string | undefined) =>
  new EventSource(cursor ? `events?cursor=${encodeURIComponent(cursor)}` : "events") as unknown as EventSourceLike;

const fetchSettings = async () => {
  const response = await fetch("settings");
  if (!response.ok) throw new Error(`/settings answered ${response.status}`);
  return response.json();
};

// A failed heartbeat needs no handling: the next one follows in a few seconds.
const sendPresence = (focusedSlot: number) => {
  fetch("presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ focusedSlot }) })
    .then((response) => {
      if (!response.ok) console.warn(`presence refused: ${response.status}`);
    })
    .catch((error) => console.warn("presence not sent", error));
};

const root = document.getElementById("root");
if (!root) throw new Error("the page has no #root");
createRoot(root).render(<App openEventSource={openEventSource} fetchSettings={fetchSettings} sendPresence={sendPresence} />);
