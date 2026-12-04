// One slot's card: the waiting cursor, the Session, the sleeping notice or the intermission.
import type { Ending, SlotStateWithSession } from "@exhibition/shared/events";
import { type CSSProperties, memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cardMode } from "./page-state.ts";
import { type Segment, splitIntoSegments } from "./segments.ts";
import { FADE_MS, messageLengthChars, type SessionView, type SlotView, typedCharsOf } from "./slot-view.ts";
import { tornOutline } from "./torn-edge.ts";

const AT_EDGE_PX = 4; // this close to an edge of the chat counts as at it

const ENDING_TEXT: Partial<Record<Ending, string>> = {
  "ran-its-course": "This Session has run its course",
  interrupted: "This Session was unexpectedly interrupted",
  "no-viewers": "This Session ended because nobody was watching",
};

export const SlotCard = memo(function SlotCard({ slot, view }: { slot: SlotStateWithSession; view: SlotView }) {
  const mode = cardMode(slot, view);
  const { session } = view;
  const isFading = mode === "session" && session?.endingPhase === "fading";
  return (
    <div className={`card-body ${mode}${isFading ? " fading" : ""}`} style={{ "--fade-ms": `${FADE_MS}ms` } as CSSProperties}>
      {mode === "waiting" && (
        <div className="chat">
          <div className="message explorer">
            <span className="cursor" />
          </div>
        </div>
      )}
      {mode === "sleeping" && <SleepingNotice />}
      {mode === "intermission" && <div className="intermission-box">intermission</div>}
      {mode === "session" && session && <Chat key={session.sessionId} session={session} />}
    </div>
  );
});

function SleepingNotice() {
  return (
    <div className="sleeping-notice">
      <div>z z z</div>
      <div>Machine is sleeping, come back tomorrow</div>
    </div>
  );
}

function Chat({ session }: { session: SessionView }) {
  const chatRef = useRef<HTMLDivElement>(null);
  // Whether new text pulls the view down (S4.13).
  const isFollowingNewText = useRef(true);
  const [edges, setEdges] = useState({ hasMoreAbove: false, hasMoreBelow: false });
  const [hasUnseenText, setHasUnseenText] = useState(false);

  const updateEdgesAndUnseenText = () => {
    const chat = chatRef.current;
    if (!chat) return;
    const hasMoreAbove = chat.scrollTop > AT_EDGE_PX;
    const hasMoreBelow = chat.scrollHeight - chat.clientHeight - chat.scrollTop > AT_EDGE_PX;
    setEdges((previous) =>
      previous.hasMoreAbove === hasMoreAbove && previous.hasMoreBelow === hasMoreBelow ? previous : { hasMoreAbove, hasMoreBelow },
    );
    if (!hasMoreBelow) setHasUnseenText(false);
  };

  const typedChars = typedCharsOf(session);
  const hasEnded = session.endingPhase !== undefined; // the ending's box is then on screen
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the content grows
  useLayoutEffect(() => {
    const chat = chatRef.current;
    if (!chat) return;
    if (isFollowingNewText.current) chat.scrollTop = chat.scrollHeight;
    else setHasUnseenText(true);
    updateEdgesAndUnseenText();
  }, [typedChars, hasEnded]);

  // The card's height follows the window, which changes what is beyond the edges (S4.14).
  // Added once: the handler reads only refs and state setters, which don't change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    window.addEventListener("resize", updateEdgesAndUnseenText);
    return () => window.removeEventListener("resize", updateEdgesAndUnseenText);
  }, []);

  const segments = splitIntoSegments(session.messages);
  const typingIndex = session.messages.findIndex((message) => message.shownChars < messageLengthChars(message));
  const endingText = session.endingPhase && session.ending ? ENDING_TEXT[session.ending] : undefined;
  return (
    <>
      <div
        ref={chatRef}
        className={`chat${edges.hasMoreAbove ? " more-above" : ""}${edges.hasMoreBelow ? " more-below" : ""}`}
        onScroll={() => {
          const chat = chatRef.current;
          if (chat) isFollowingNewText.current = chat.scrollHeight - chat.clientHeight - chat.scrollTop <= AT_EDGE_PX;
          updateEdgesAndUnseenText();
        }}
      >
        {session.messages.map((message, index) => {
          if (typingIndex !== -1 && index > typingIndex) return null;
          const cursor = index === typingIndex && <span className="cursor solid" />;
          const parts = segments[index];
          const isCommentaryTyping = message.shownChars < (message.commentary?.length ?? 0);
          return (
            // Messages are only ever appended, so the index identifies one.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <div key={index} className={`message ${message.role}`}>
              {!message.commentary ? (
                <>
                  <Segments of={parts?.text} />
                  {cursor}
                </>
              ) : (
                <>
                  <div className="commentary">
                    <Segments of={parts?.commentary} />
                    {isCommentaryTyping && cursor}
                  </div>
                  {!isCommentaryTyping && message.text && (
                    <div className="passed-on">
                      <Segments of={parts?.text} />
                      {cursor}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
        {endingText && <EndingBox text={endingText} />}
        {session.endingPhase && session.ending === "sleeping" && <SleepingNotice />}
      </div>
      {hasUnseenText && (
        <button
          type="button"
          className="latest-text"
          aria-label="Scroll to the latest text"
          onClick={() => {
            isFollowingNewText.current = true;
            const chat = chatRef.current;
            // At once: a smooth scroll passes places away from the bottom, which stops the following.
            chat?.scrollTo({ top: chat.scrollHeight, behavior: "instant" });
          }}
        >
          ↓
        </button>
      )}
    </>
  );
}

function Segments({ of: segments = [] }: { of?: Segment[] }) {
  return segments.map((segment, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: segments have no identity of their own
    <span key={index} className={segment.isCodephrase ? "codephrase" : undefined}>
      {segment.text}
    </span>
  ));
}

function EndingBox({ text }: { text: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [clipPath, setClipPath] = useState<string>();
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const points = tornOutline(box.offsetWidth, box.offsetHeight, Math.random);
    if (points.length) setClipPath(`polygon(${points.map(([x, y]) => `${x}px ${y}px`).join(",")})`);
  }, []);
  return (
    <div ref={boxRef} className="ending-box" style={{ clipPath }}>
      {text}
    </div>
  );
}
