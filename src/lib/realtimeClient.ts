import { getEphemeralToken } from "./api";
import type {
  RealtimeEvent,
  ResponseFunctionCallArgsDone,
  CartItem,
  TranscriptEntry,
} from "../types/realtime";

// ---- Dummy menu prices ----
const MENU_PRICES: Record<string, number> = {
  "famous star with cheese": 5.49,
  "big carl": 7.29,
  "western bacon cheeseburger": 6.49,
  "double western bacon cheeseburger": 8.29,
  "super star with cheese": 7.49,
  "1/3 lb. original thickburger": 6.99,
  "hand-breaded chicken tenders (3pc)": 5.99,
  "hand-breaded chicken tenders (5pc)": 7.99,
  "charbroiled chicken sandwich": 5.99,
  "spicy chicken sandwich": 6.49,
  "natural cut french fries": 2.49,
  "onion rings": 3.49,
  "crisscut fries": 3.49,
  "side salad": 3.99,
  "milkshake": 5.49,
  "iced tea": 1.99,
  "bottled water": 1.79,
  "breakfast burger": 5.99,
  "bacon egg & cheese biscuit": 4.49,
  "french toast dips": 3.99,
  "hash rounds": 2.49,
  "kids meal": 4.99,
  "soft drink": 1.99,
};

const COMBO_PRICES: Record<string, number> = {
  small: 3.49,
  medium: 4.49,
  large: 5.29,
};

function lookupPrice(name: string): number {
  const key = name.toLowerCase().trim();
  for (const [menuKey, price] of Object.entries(MENU_PRICES)) {
    if (key.includes(menuKey) || menuKey.includes(key)) return price;
  }
  return 5.99;
}

export interface RealtimeCallbacks {
  onStatusChange: (status: string) => void;
  onTranscript: (entry: TranscriptEntry) => void;
  onCartUpdate: (cart: CartItem[]) => void;
  onEvent: (event: RealtimeEvent) => void;
  onError: (error: string) => void;
  onMicMuted: (muted: boolean) => void;
}

export class RealtimeClient {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private localStream: MediaStream | null = null;
  private callbacks: RealtimeCallbacks;
  private cart: CartItem[] = [];

  // ========================================
  // ECHO CANCELLATION STATE
  // ========================================
  private micTrack: MediaStreamTrack | null = null;
  private isMicMuted = false;
  private isAISpeaking = false;
  private unmutePendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: RealtimeCallbacks) {
    this.callbacks = callbacks;
  }

  // ========================================
  // MIC MUTE / UNMUTE (Echo Cancellation)
  // ========================================
  private muteMic(): void {
    if (this.micTrack && !this.isMicMuted) {
      this.micTrack.enabled = false;
      this.isMicMuted = true;
      this.callbacks.onMicMuted(true);
      console.log("[Echo Cancel] Mic MUTED - AI is speaking");
    }
    // Clear any pending unmute
    if (this.unmutePendingTimer) {
      clearTimeout(this.unmutePendingTimer);
      this.unmutePendingTimer = null;
    }
  }

  private unmuteMic(): void {
    // Delay unmute by 300ms to let residual audio from speaker dissipate
    // This is CRITICAL for iPhone where AEC is weak
    if (this.unmutePendingTimer) {
      clearTimeout(this.unmutePendingTimer);
    }
    this.unmutePendingTimer = setTimeout(() => {
      if (this.micTrack && this.isMicMuted) {
        this.micTrack.enabled = true;
        this.isMicMuted = false;
        this.callbacks.onMicMuted(false);
        console.log("[Echo Cancel] Mic UNMUTED - AI stopped speaking");
      }
      this.unmutePendingTimer = null;
    }, 300);
  }

  // Public method to check/toggle mute
  get micMuted(): boolean {
    return this.isMicMuted;
  }

  toggleMic(): void {
    if (this.micTrack) {
      if (this.isMicMuted) {
        this.micTrack.enabled = true;
        this.isMicMuted = false;
      } else {
        this.micTrack.enabled = false;
        this.isMicMuted = true;
      }
      this.callbacks.onMicMuted(this.isMicMuted);
    }
  }

  // ========================================
  // CONNECT
  // ========================================
  async connect(): Promise<void> {
    try {
      this.callbacks.onStatusChange("connecting");

      this.callbacks.onTranscript({
        role: "system",
        text: "Fetching session token...",
        timestamp: new Date(),
      });

      // 1) Get ephemeral token from backend
      const tokenData = await getEphemeralToken();
      const ephemeralKey = tokenData.client_secret.value;
      console.log("Ephemeral token:", ephemeralKey.slice(0, 20) + "...");

      // 2) Create RTCPeerConnection
      this.pc = new RTCPeerConnection();

      // 3) Remote audio playback (with iOS fixes)
      this.audioEl = document.createElement("audio");
      this.audioEl.autoplay = true;
      this.audioEl.playsInline = true;
      this.audioEl.setAttribute("playsinline", "");
      // Append to DOM for iOS Safari (required for autoplay)
      this.audioEl.style.display = "none";
      document.body.appendChild(this.audioEl);

      this.pc.ontrack = (e) => {
        if (this.audioEl) {
          this.audioEl.srcObject = e.streams[0];
        }
      };

      // 4) Capture mic with echo cancellation constraints
      this.callbacks.onTranscript({
        role: "system",
        text: "Requesting microphone...",
        timestamp: new Date(),
      });

      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 24000,
        },
      });

      this.micTrack = this.localStream.getAudioTracks()[0];
      this.pc.addTrack(this.micTrack, this.localStream);

      // 5) Data channel
      this.dc = this.pc.createDataChannel("oai-events");
      this.setupDataChannel();

      // 6) SDP Offer
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);

      this.callbacks.onTranscript({
        role: "system",
        text: "Connecting to Nyra AI...",
        timestamp: new Date(),
      });

      // 7) Send SDP to OpenAI
      const sdpResponse = await fetch(
        "https://api.openai.com/v1/realtime/calls",
        {
          method: "POST",
          body: offer.sdp,
          headers: {
            Authorization: `Bearer ${ephemeralKey}`,
            "Content-Type": "application/sdp",
          },
        }
      );

      if (!sdpResponse.ok) {
        const errText = await sdpResponse.text();
        throw new Error(`SDP failed: ${sdpResponse.status} ${errText}`);
      }

      // 8) Set remote SDP
      const sdpAnswer = await sdpResponse.text();
      await this.pc.setRemoteDescription({ type: "answer", sdp: sdpAnswer });

      // 9) Monitor connection
      this.pc.onconnectionstatechange = () => {
        const state = this.pc?.connectionState;
        console.log("Connection state:", state);
        if (state === "connected") {
          this.callbacks.onStatusChange("connected");
          this.callbacks.onTranscript({
            role: "system",
            text: "Connected! Start speaking to place your order.",
            timestamp: new Date(),
          });
        } else if (state === "failed" || state === "disconnected") {
          this.callbacks.onStatusChange("error");
          this.callbacks.onError(`Connection ${state}`);
        }
      };
    } catch (err) {
      console.error("Connection error:", err);
      this.callbacks.onStatusChange("error");
      this.callbacks.onError(
        err instanceof Error ? err.message : "Connection failed"
      );
    }
  }

  // ========================================
  // DATA CHANNEL
  // ========================================
  private setupDataChannel(): void {
    if (!this.dc) return;

    this.dc.onopen = () => console.log("Data channel open");

    this.dc.onmessage = (event) => {
      try {
        const data: RealtimeEvent = JSON.parse(event.data);
        this.handleServerEvent(data);
      } catch {
        console.warn("Failed to parse event:", event.data);
      }
    };

    this.dc.onerror = (err) => console.error("Data channel error:", err);
    this.dc.onclose = () => console.log("Data channel closed");
  }

  // ========================================
  // HANDLE SERVER EVENTS (with echo cancel)
  // ========================================
  private handleServerEvent(event: RealtimeEvent): void {
    this.callbacks.onEvent(event);

    switch (event.type) {
      case "session.created":
        console.log("Session created");
        break;

      // ======================================
      // ECHO CANCELLATION: Mute mic when AI starts speaking
      // ======================================
      case "response.audio.delta": {
        // AI is actively sending audio chunks → mute mic
        if (!this.isAISpeaking) {
          this.isAISpeaking = true;
          this.muteMic();
        }
        break;
      }

      case "response.audio.done": {
        // AI audio stream finished → schedule unmute
        this.isAISpeaking = false;
        this.unmuteMic();
        break;
      }

      // Also handle interruption: if user barges in, unmute immediately
      case "input_audio_buffer.speech_started": {
        this.isAISpeaking = false;
        if (this.unmutePendingTimer) {
          clearTimeout(this.unmutePendingTimer);
          this.unmutePendingTimer = null;
        }
        if (this.micTrack && this.isMicMuted) {
          this.micTrack.enabled = true;
          this.isMicMuted = false;
          this.callbacks.onMicMuted(false);
          console.log("[Echo Cancel] Mic FORCE UNMUTED - user started speaking");
        }
        break;
      }

      // Also unmute on response.done as a safety net
      case "response.done": {
        if (this.isAISpeaking) {
          this.isAISpeaking = false;
          this.unmuteMic();
        }
        break;
      }

      // User speech transcription
      case "conversation.item.input_audio_transcription.completed": {
        const transcript = (event as Record<string, unknown>)
          .transcript as string;
        if (transcript?.trim()) {
          this.callbacks.onTranscript({
            role: "user",
            text: transcript,
            timestamp: new Date(),
          });
        }
        break;
      }

      // AI speech transcription
      case "response.audio_transcript.done": {
        const transcript = (event as Record<string, unknown>)
          .transcript as string;
        if (transcript?.trim()) {
          this.callbacks.onTranscript({
            role: "assistant",
            text: transcript,
            timestamp: new Date(),
          });
        }
        break;
      }

      // Tool calls
      case "response.function_call_arguments.done":
        this.handleFunctionCall(
          event as unknown as ResponseFunctionCallArgsDone
        );
        break;

      case "error":
        console.error("Realtime error:", event);
        this.callbacks.onError(JSON.stringify(event));
        break;

      default:
        break;
    }
  }

  // ========================================
  // TOOL HANDLING
  // ========================================
  private handleFunctionCall(event: ResponseFunctionCallArgsDone): void {
    const { call_id, name, arguments: argsStr } = event;
    console.log(`Tool call: ${name}`, argsStr);

    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(argsStr);
    } catch {
      args = {};
    }

    let result: Record<string, unknown>;

    switch (name) {
      case "add_to_cart": {
        const itemName = (args.item_name as string) || "Unknown Item";
        const qty = (args.quantity as number) || 1;
        const isCombo = (args.is_combo as boolean) || false;
        const size = (args.size as string) || "medium";
        const price = lookupPrice(itemName);
        const comboExtra = isCombo ? COMBO_PRICES[size] || 4.49 : 0;

        const item: CartItem = {
          item_name: itemName,
          quantity: qty,
          size: args.size as string | undefined,
          customizations: args.customizations as string[] | undefined,
          is_combo: isCombo,
          combo_drink: args.combo_drink as string | undefined,
          price: (price + comboExtra) * qty,
        };

        this.cart.push(item);
        this.callbacks.onCartUpdate([...this.cart]);
        const total = this.cart.reduce((s, c) => s + c.price, 0);
        result = {
          success: true,
          message: `Added ${qty}x ${itemName}`,
          item_price: item.price.toFixed(2),
          cart_total: total.toFixed(2),
          cart_count: this.cart.length,
        };
        break;
      }

      case "remove_from_cart": {
        const idx =
          (args.cart_index as number) ??
          this.cart.findIndex(
            (c) =>
              c.item_name.toLowerCase() ===
              ((args.item_name as string) || "").toLowerCase()
          );
        if (idx >= 0 && idx < this.cart.length) {
          const removed = this.cart.splice(idx, 1)[0];
          this.callbacks.onCartUpdate([...this.cart]);
          const total = this.cart.reduce((s, c) => s + c.price, 0);
          result = {
            success: true,
            message: `Removed ${removed.item_name}`,
            cart_total: total.toFixed(2),
          };
        } else {
          result = { success: false, message: "Item not found" };
        }
        break;
      }

      case "get_cart": {
        const total = this.cart.reduce((s, c) => s + c.price, 0);
        result = {
          items: this.cart.map((c, i) => ({
            index: i,
            name: c.item_name,
            qty: c.quantity,
            combo: c.is_combo ? "Yes" : "No",
            price: `$${c.price.toFixed(2)}`,
          })),
          total: `$${total.toFixed(2)}`,
          item_count: this.cart.length,
        };
        break;
      }

      case "submit_order": {
        const total = this.cart.reduce((s, c) => s + c.price, 0);
        const orderNum = Math.floor(1000 + Math.random() * 9000);
        const custName = (args.customer_name as string) || "Guest";
        result = {
          success: true,
          order_number: orderNum,
          customer_name: custName,
          total: `$${total.toFixed(2)}`,
          estimated_time: "8-10 minutes",
          message: `Order #${orderNum} placed for ${custName}! Total: $${total.toFixed(2)}.`,
        };
        this.cart = [];
        this.callbacks.onCartUpdate([]);
        break;
      }

      case "check_menu_item": {
        const query = ((args.query as string) || "").toLowerCase();
        const matches = Object.entries(MENU_PRICES)
          .filter(([k]) => k.includes(query) || query.includes(k))
          .map(([k, v]) => ({ item: k, price: `$${v.toFixed(2)}` }));
        result =
          matches.length > 0
            ? { available: true, matches }
            : { available: false, message: `No items matching "${args.query}"` };
        break;
      }

      default:
        result = { error: `Unknown function: ${name}` };
    }

    console.log(`Tool result (${name}):`, result);

    this.sendEvent({
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id,
        output: JSON.stringify(result),
      },
    });
    this.sendEvent({ type: "response.create" });
  }

  // ========================================
  // SEND EVENTS
  // ========================================
  sendEvent(event: Record<string, unknown>): void {
    if (this.dc?.readyState === "open") {
      this.dc.send(JSON.stringify(event));
    } else {
      console.warn("Data channel not open:", event.type);
    }
  }

  sendTextMessage(text: string): void {
    this.sendEvent({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text }],
      },
    });
    this.sendEvent({ type: "response.create" });
  }

  // ========================================
  // DISCONNECT
  // ========================================
  disconnect(): void {
    if (this.unmutePendingTimer) {
      clearTimeout(this.unmutePendingTimer);
      this.unmutePendingTimer = null;
    }
    this.dc?.close();
    this.dc = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.micTrack = null;
    this.pc?.close();
    this.pc = null;
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl.remove();
      this.audioEl = null;
    }
    this.cart = [];
    this.isMicMuted = false;
    this.isAISpeaking = false;
    this.callbacks.onStatusChange("disconnected");
  }
}
