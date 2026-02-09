export interface EphemeralTokenResponse {
  client_secret: {
    value: string;
    expires_at: number;
  };
  model: string;
  voice: string;
  instructions_summary: string;
  tools: string[];
}

export interface RealtimeEvent {
  type: string;
  event_id?: string;
  [key: string]: unknown;
}

export interface ResponseFunctionCallArgsDone extends RealtimeEvent {
  type: "response.function_call_arguments.done";
  call_id: string;
  name: string;
  arguments: string;
}

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface CartItem {
  item_name: string;
  quantity: number;
  size?: string;
  customizations?: string[];
  is_combo?: boolean;
  combo_drink?: string;
  price: number;
}

export interface TranscriptEntry {
  role: "user" | "assistant" | "system";
  text: string;
  timestamp: Date;
}
