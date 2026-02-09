import { useState, useRef, useCallback, useEffect } from "react";
import { RealtimeClient } from "./lib/realtimeClient";
import type {
  ConnectionStatus,
  CartItem,
  TranscriptEntry,
  RealtimeEvent,
} from "./types/realtime";
import "./App.css";

function App() {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [events, setEvents] = useState<RealtimeEvent[]>([]);
  const [showEvents, setShowEvents] = useState(false);
  const [showCart, setShowCart] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [micMuted, setMicMuted] = useState(false);

  const clientRef = useRef<RealtimeClient | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  const handleConnect = useCallback(async () => {
    if (clientRef.current) {
      clientRef.current.disconnect();
      clientRef.current = null;
    }

    const client = new RealtimeClient({
      onStatusChange: (s) => setStatus(s as ConnectionStatus),
      onTranscript: (entry) => setTranscript((prev) => [...prev, entry]),
      onCartUpdate: (c) => setCart(c),
      onEvent: (evt) => setEvents((prev) => [...prev.slice(-100), evt]),
      onError: (err) =>
        setTranscript((prev) => [
          ...prev,
          { role: "system", text: `Error: ${err}`, timestamp: new Date() },
        ]),
      onMicMuted: (muted) => setMicMuted(muted),
    });

    clientRef.current = client;
    await client.connect();
  }, []);

  const handleDisconnect = useCallback(() => {
    clientRef.current?.disconnect();
    clientRef.current = null;
    setMicMuted(false);
  }, []);

  const handleToggleMic = useCallback(() => {
    clientRef.current?.toggleMic();
  }, []);

  const handleSendText = useCallback(() => {
    if (textInput.trim() && clientRef.current) {
      clientRef.current.sendTextMessage(textInput.trim());
      setTranscript((prev) => [
        ...prev,
        { role: "user", text: textInput.trim(), timestamp: new Date() },
      ]);
      setTextInput("");
    }
  }, [textInput]);

  const cartTotal = cart.reduce((s, c) => s + c.price, 0);

  return (
    <div className="app">
      {/* HEADER */}
      <header className="header">
        <div className="header-brand">
          <span className="star-icon">&#9733;</span>
          <div>
            <h1>Carl's Jr.</h1>
            <p className="header-sub">Voice Ordering</p>
          </div>
        </div>

        <div className="header-right">
          {/* Cart toggle for mobile */}
          {status === "connected" && (
            <button
              className="cart-toggle"
              onClick={() => setShowCart(!showCart)}
            >
              &#128722;
              {cart.length > 0 && (
                <span className="cart-badge">{cart.length}</span>
              )}
            </button>
          )}

          <div className={`status-badge ${status}`}>
            <span className="status-dot" />
            <span className="status-text">{status}</span>
          </div>
        </div>
      </header>

      <main className="main">
        {/* LEFT: Transcript */}
        <section className="transcript-section">
          <div className="section-header">
            <h2>Conversation</h2>
            <button
              className="btn-ghost"
              onClick={() => setShowEvents(!showEvents)}
            >
              {showEvents ? "Hide" : "Show"} Events
            </button>
          </div>

          <div className="transcript-list">
            {transcript.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">&#127908;</div>
                <p>
                  Press <strong>Start Call</strong> to begin ordering
                </p>
                <p className="subtle">
                  Speak naturally — Nyra will take your order
                </p>
              </div>
            )}
            {transcript.map((entry, i) => (
              <div key={i} className={`msg msg-${entry.role}`}>
                <span className="msg-role">
                  {entry.role === "user"
                    ? "You"
                    : entry.role === "assistant"
                    ? "Nyra"
                    : "System"}
                </span>
                <span className="msg-text">{entry.text}</span>
                <span className="msg-time">
                  {entry.timestamp.toLocaleTimeString()}
                </span>
              </div>
            ))}
            <div ref={transcriptEndRef} />
          </div>

          {/* Mic mute indicator */}
          {status === "connected" && micMuted && (
            <div className="mic-muted-bar">
              &#128263; Mic muted while Nyra speaks (echo prevention)
            </div>
          )}

          {/* Text input */}
          {status === "connected" && (
            <div className="text-input-row">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSendText()}
                placeholder="Type a message..."
              />
              <button className="btn-send" onClick={handleSendText}>
                Send
              </button>
            </div>
          )}

          {/* Controls */}
          <div className="controls">
            {status === "disconnected" || status === "error" ? (
              <button className="btn-connect" onClick={handleConnect}>
                &#128222; Start Call
              </button>
            ) : status === "connecting" ? (
              <button className="btn-connecting" disabled>
                Connecting...
              </button>
            ) : (
              <div className="connected-controls">
                <button
                  className={`btn-mic ${micMuted ? "muted" : ""}`}
                  onClick={handleToggleMic}
                  title={micMuted ? "Unmute mic" : "Mute mic"}
                >
                  {micMuted ? "\u{1F507}" : "\u{1F3A4}"}
                </button>
                <button
                  className="btn-disconnect"
                  onClick={handleDisconnect}
                >
                  End Call
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT: Cart (visible on desktop, toggleable on mobile) */}
        <aside className={`cart-section ${showCart ? "cart-visible" : ""}`}>
          <div className="cart-header">
            <h2>Your Order</h2>
            <button
              className="cart-close btn-ghost"
              onClick={() => setShowCart(false)}
            >
              &#10005;
            </button>
          </div>

          {cart.length === 0 ? (
            <div className="empty-state">
              <p>Cart is empty</p>
              <p className="subtle">Items appear as you order</p>
            </div>
          ) : (
            <>
              <ul className="cart-list">
                {cart.map((item, i) => (
                  <li key={i} className="cart-item">
                    <div className="cart-item-info">
                      <strong>
                        {item.quantity}x {item.item_name}
                      </strong>
                      {item.is_combo && (
                        <span className="combo-badge">COMBO</span>
                      )}
                      {item.customizations &&
                        item.customizations.length > 0 && (
                          <span className="customizations">
                            {item.customizations.join(", ")}
                          </span>
                        )}
                      {item.combo_drink && (
                        <span className="customizations">
                          Drink: {item.combo_drink}
                        </span>
                      )}
                    </div>
                    <span className="cart-item-price">
                      ${item.price.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="cart-total">
                <span>Total</span>
                <span>${cartTotal.toFixed(2)}</span>
              </div>
            </>
          )}

          {showEvents && (
            <div className="events-panel">
              <h3>Raw Events</h3>
              <div className="events-list">
                {events.slice(-30).map((evt, i) => (
                  <div key={i} className="event-entry">
                    <code>{evt.type}</code>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Cart overlay backdrop for mobile */}
        {showCart && (
          <div
            className="cart-overlay"
            onClick={() => setShowCart(false)}
          />
        )}
      </main>
    </div>
  );
}

export default App;
