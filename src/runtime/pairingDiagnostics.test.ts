import { describe, expect, it } from "vitest";
import {
  createPairingDiagnostics,
  pairingDiagnostics,
  recordPairingDialProgress,
} from "./pairingDiagnostics";

describe("pairing diagnostics", () => {
  it("only records while explicitly enabled and clears on disable", () => {
    let now = 100;
    const capture = createPairingDiagnostics(() => now);
    capture.record("pair.begin");
    expect(capture.report()).toBeUndefined();
    capture.setEnabled(true);
    now = 115;
    capture.record("dial.begin");
    now = 10_115;
    capture.record("dial.timeout");
    expect(JSON.parse(capture.report()!)).toEqual({
      version: 1,
      events: [
        { event: "dial.begin", elapsedMs: 15 },
        { event: "dial.timeout", elapsedMs: 10_015 },
      ],
    });
    capture.setEnabled(false);
    capture.record("pair.success");
    expect(capture.report()).toBeUndefined();
    capture.setEnabled(true);
    expect(capture.report()).toBeUndefined();
  });

  it("clears the previous report when switching A/B modes", () => {
    const capture = createPairingDiagnostics(() => 0);
    expect(capture.getBaseline()).toBe(false);
    capture.setEnabled(true);
    capture.record("pair.test.reuse");
    expect(capture.report()).toContain("pair.test.reuse");
    capture.setBaseline(true);
    expect(capture.getBaseline()).toBe(true);
    expect(capture.report()).toBeUndefined();
    capture.record("pair.test.original");
    expect(capture.report()).toContain("pair.test.original");
  });

  it("drops unknown events and bounds memory", () => {
    let now = 0;
    const capture = createPairingDiagnostics(() => now);
    capture.setEnabled(true);
    Reflect.apply(capture.record, undefined, ["not an allowed event"]);
    expect(capture.report()).toBeUndefined();
    for (now = 0; now <= 120; now++) capture.record("dial.begin");
    const { events } = JSON.parse(capture.report()!);
    expect(events).toHaveLength(120);
    expect(events[0].elapsedMs).toBe(1);
    expect(events.at(-1).elapsedMs).toBe(120);
  });
});

it("reports only allowlisted transport and WebRTC phases, not event details", () => {
  pairingDiagnostics.setEnabled(true);
  try {
    recordPairingDialProgress({ type: "transport-manager:selected-transport", detail: "@libp2p/webrtc" });
    recordPairingDialProgress({ type: "transport-manager:selected-transport", detail: "@libp2p/circuit-relay-v2-transport" });
    recordPairingDialProgress({ type: "webrtc:read-ice-candidates", detail: "private ICE candidate" });
    recordPairingDialProgress({ type: "transport-manager:selected-transport", detail: "unknown transport" });
    recordPairingDialProgress({ type: "webrtc:add-ice-candidate", detail: "private candidate address" });
    const { events } = JSON.parse(pairingDiagnostics.report()!);
    expect(events).toEqual([
      { event: "dial.transport.webrtc", elapsedMs: expect.any(Number) },
      { event: "dial.transport.relay", elapsedMs: expect.any(Number) },
      { event: "dial.webrtc.ice.wait", elapsedMs: expect.any(Number) },
    ]);
  } finally {
    pairingDiagnostics.setEnabled(false);
  }
});
