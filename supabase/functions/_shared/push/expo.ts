// Expo's push service: send messages, read receipts. https://docs.expo.dev/push-notifications/sending-notifications/
// Plain fetch, no SDK; runs in Deno (the function) and Node (the tests).

export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const SEND_BATCH = 100; // messages per request
export const RECEIPT_BATCH = 1000; // ids per request

// The app creates this Android channel before it registers; a push naming a channel the phone
// doesn't have isn't shown at all.
export const NUDGE_CHANNEL = "nudges";

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound?: "default";
  channelId?: string;
  priority?: "default" | "normal" | "high";
  expiration?: number; // unix seconds
};

// One per message, in order: Expo's ticket id, or why it wasn't accepted. `error` is Expo's code
// (DeviceNotRegistered, MessageRateExceeded…) or, when the whole request failed, ours
// (request_failed, http_<status>) or Expo's request-level code (TOO_MANY_REQUESTS…).
export type SendResult = { ticketId: string; error?: undefined } | { ticketId?: undefined; error: string };

// A receipt's outcome: null = delivered to Apple/Google; otherwise Expo's error code.
export type ReceiptResults = Map<string, string | null>;

export type PushOptions = {
  sendUrl?: string; // EXPO_PUSH_URL; receipts are fetched from the sibling getReceipts path
  accessToken?: string; // EXPO_ACCESS_TOKEN, if the project has enhanced push security on
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number; // per request, for network errors, 429 and 5xx
};

const DEFAULT_ATTEMPTS = 3;

export function receiptsUrl(sendUrl: string): string {
  return sendUrl.replace(/\/send\/?$/, "/getReceipts");
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// The nudge itself. The prompt is the one Today shows tonight; tapping opens Today.
export function nudgeMessage(n: { token: string; prompt: string | null; expiresAt: string }): PushMessage {
  const expires = Date.parse(n.expiresAt);
  return {
    to: n.token,
    title: "Time to write",
    body: n.prompt ?? "Tonight’s page is waiting for you.",
    data: { url: "/", kind: "nudge" },
    sound: "default",
    channelId: NUDGE_CHANNEL,
    // High, so Android doesn't hold it back in Doze; the channel keeps it quiet (no pop-up).
    priority: "high",
    ...(Number.isFinite(expires) ? { expiration: Math.floor(expires / 1000) } : {}),
  };
}

class RequestFailed extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

async function postJson(url: string, body: unknown, opts: PushOptions): Promise<unknown> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
  const headers: Record<string, string> = { "accept": "application/json", "content-type": "application/json" };
  if (opts.accessToken) headers.authorization = `Bearer ${opts.accessToken}`;

  let last = "request_failed";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await sleep(1000 * 2 ** (attempt - 2)); // 1 s, 2 s
    let res: Response;
    try {
      res = await doFetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    } catch {
      last = "request_failed";
      continue;
    }
    const json = await res.json().catch(() => null) as { data?: unknown; errors?: { code?: string }[] } | null;
    if (res.ok && json && "data" in json) return json.data;
    last = json?.errors?.[0]?.code ?? `http_${res.status}`;
    // Malformed requests and credential problems won't get better by retrying.
    if (res.status !== 429 && res.status < 500) break;
  }
  throw new RequestFailed(last);
}

function ticketResult(ticket: unknown): SendResult {
  const t = ticket as { status?: string; id?: string; details?: { error?: string } } | null;
  if (t?.status === "ok" && typeof t.id === "string") return { ticketId: t.id };
  return { error: t?.details?.error ?? (t?.status === "error" ? "error" : "bad_ticket") };
}

// Sends in batches of 100. Never throws: a batch whose request failed gets that error for each
// of its messages.
export async function sendPush(messages: PushMessage[], opts: PushOptions = {}): Promise<SendResult[]> {
  const url = opts.sendUrl ?? EXPO_SEND_URL;
  const results: SendResult[] = [];
  for (const batch of chunk(messages, SEND_BATCH)) {
    try {
      const data = await postJson(url, batch, opts);
      const tickets = Array.isArray(data) ? data : [data];
      batch.forEach((_, i) => results.push(ticketResult(tickets[i])));
    } catch (e) {
      const code = e instanceof RequestFailed ? e.code : "request_failed";
      batch.forEach(() => results.push({ error: code }));
    }
  }
  return results;
}

// Receipts for the given tickets. Tickets without a receipt yet are left out, as is any batch
// whose request failed (they're asked for again next run).
export async function fetchReceipts(ticketIds: string[], opts: PushOptions = {}): Promise<ReceiptResults> {
  const url = receiptsUrl(opts.sendUrl ?? EXPO_SEND_URL);
  const out: ReceiptResults = new Map();
  for (const ids of chunk(ticketIds, RECEIPT_BATCH)) {
    let data: unknown;
    try {
      data = await postJson(url, { ids }, opts);
    } catch {
      continue;
    }
    for (const [id, receipt] of Object.entries((data ?? {}) as Record<string, { status?: string; details?: { error?: string } }>)) {
      if (receipt?.status === "ok") out.set(id, null);
      else if (receipt?.status === "error") out.set(id, receipt.details?.error ?? "error");
    }
  }
  return out;
}
