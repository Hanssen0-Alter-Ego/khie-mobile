// This report is deliberately separate from khieTrace: no payloads, addresses,
// peer IDs, wall-clock timestamps, or error messages can enter the export.
export const pairingDiagnosticEvents = [
  "link.decoded", "link.decode.failure", "app.pair.begin", "app.pair.success", "app.pair.failure",
  "session.start.begin", "session.start.ready", "session.start.failure",
  "relay.begin", "relay.ready", "relay.lost", "relay.failure",
  "pair.relay.ready", "pair.relay.pending", "pair.begin", "pair.decoded",
  "dial.begin", "dial.success", "dial.timeout", "dial.failure",
  "dial.connection.reused", "dial.addresses.ready", "dial.route.direct", "dial.route.relayed",
  "dial.relay.hop.begin", "dial.relay.connect.begin", "dial.relay.response.wait",
  "dial.transport.webrtc", "dial.transport.webrtc-direct", "dial.transport.relay", "dial.transport.websocket",
  "dial.webrtc.signaling.begin", "dial.webrtc.offer.begin", "dial.webrtc.answer.wait",
  "dial.webrtc.ice.wait", "dial.webrtc.signaling.close",
  "dial.upgrade.encryption.begin", "dial.upgrade.mux.begin",
  "dial.connection.limited", "pair.test.original", "pair.test.reuse",
  "handshake.begin", "handshake.dial.begin", "handshake.relay.hop.begin",
  "handshake.connection.ready", "handshake.stream.opened", "handshake.request.written",
  "handshake.write.closed", "handshake.response.read", "handshake.read.closed",
  "pair.peer.confirmed", "pair.success", "pair.failure", "pair.cancelled",
] as const;

const allowedEvents = new Set<string>(pairingDiagnosticEvents);
const maxEvents = 120;

export function createPairingDiagnostics(now = () => performance.now()) {
  let capture: { started: number; events: Array<{ event: (typeof pairingDiagnosticEvents)[number]; elapsedMs: number }> } | undefined;
  let baseline = false;
  return {
    getBaseline: () => baseline,
    setBaseline(value: boolean) {
      baseline = value;
      if (capture) capture = { started: now(), events: [] };
    },
    setEnabled(enabled: boolean) {
      capture = enabled ? { started: now(), events: [] } : undefined;
    },
    record(event: (typeof pairingDiagnosticEvents)[number]) {
      if (!capture || !allowedEvents.has(event)) return;
      if (capture.events.length === maxEvents) capture.events.shift();
      capture.events.push({ event, elapsedMs: Math.round(now() - capture.started) });
    },
    report() {
      if (!capture?.events.length) return undefined;
      return JSON.stringify({ version: 1, events: capture.events }, null, 2);
    },
  };
}

export const pairingDiagnostics = createPairingDiagnostics();

type PairingDiagnosticEvent = (typeof pairingDiagnosticEvents)[number];

const dialProgressStages = new Map<string, PairingDiagnosticEvent>([
  ["dial-queue:already-connected", "dial.connection.reused"],
  ["dial-queue:calculated-addresses", "dial.addresses.ready"],
  ["circuit-relay:open-hop-stream", "dial.relay.hop.begin"],
  ["circuit-relay:write-connect-message", "dial.relay.connect.begin"],
  ["circuit-relay:read-connect-response", "dial.relay.response.wait"],
  ["webrtc:open-signaling-stream", "dial.webrtc.signaling.begin"],
  ["webrtc:send-sdp-offer", "dial.webrtc.offer.begin"],
  ["webrtc:read-sdp-answer", "dial.webrtc.answer.wait"],
  ["webrtc:read-ice-candidates", "dial.webrtc.ice.wait"],
  ["webrtc:close-signaling-stream", "dial.webrtc.signaling.close"],
  ["upgrader:encrypt-outbound-connection", "dial.upgrade.encryption.begin"],
  ["upgrader:multiplex-outbound-connection", "dial.upgrade.mux.begin"],
]);
const transportStages = new Map<string, PairingDiagnosticEvent>([
  ["@libp2p/webrtc", "dial.transport.webrtc"],
  ["@libp2p/webrtc-direct", "dial.transport.webrtc-direct"],
  ["@libp2p/circuit-relay-v2-transport", "dial.transport.relay"],
  ["@libp2p/websockets", "dial.transport.websocket"],
]);

// Transport progress events can be nested (WebRTC may dial a relay for
// signaling). Translate only known names; never serialize event details.
export function recordPairingDialProgress({ type, detail }: { type: string; detail?: unknown }) {
  const stage = type === "transport-manager:selected-transport"
    ? typeof detail === "string" ? transportStages.get(detail) : undefined
    : dialProgressStages.get(type);
  if (stage) pairingDiagnostics.record(stage);
}
