import { noise } from "@chainsafe/libp2p-noise";
import { yamux } from "@chainsafe/libp2p-yamux";
import { Libp2p } from "@ckb-ccc/libp2p";
import { circuitRelayServer, circuitRelayTransport } from "@libp2p/circuit-relay-v2";
import { identify } from "@libp2p/identify";
import type { Libp2p as Libp2pNode } from "@libp2p/interface";
import { webSockets } from "@libp2p/websockets";
import { createLibp2p } from "libp2p";
import { expect, it, vi } from "vitest";

import { pairingDiagnostics } from "../runtime/pairingDiagnostics";
import { KhieProviderSession } from "./KhieProviderSession";
import { encodePairingEndpointMobile } from "./pairingEndpointCodec";
import { KHIE_PAIRING_PROTOCOL } from "./protocol";

const HOP_PROTOCOL = "/libp2p/circuit/relay/0.2.0/hop";
const config = () => ({
  connectionEncrypters: [noise()],
  streamMuxers: [yamux()],
});
const pairing = () => Libp2p.pairingService(
  { protocol: KHIE_PAIRING_PROTOCOL, pairedPeerTimeoutMs: 30_000 },
  () => true,
);

it.each([
  { baseline: true, mode: "original", hops: 2 },
  { baseline: false, mode: "reuse", hops: 1 },
])("pairs through a limited circuit in $mode mode with $hops relay hop(s)", async ({ baseline, mode, hops }) => {
  const nodes: Libp2pNode[] = [];
  try {
    const relay = await createLibp2p({
      ...config(),
      addresses: { listen: ["/ip4/127.0.0.1/tcp/0/ws"] },
      transports: [webSockets()],
      services: {
        identify: identify(),
        relay: circuitRelayServer({ reservations: { applyDefaultLimit: true } }),
      },
    });
    nodes.push(relay);
    const relayAddr = relay.getMultiaddrs()[0];
    if (!relayAddr) throw new Error("Local relay did not start listening");
    const remote = await createLibp2p({
      ...config(),
      addresses: { listen: [relayAddr.toString() + "/p2p-circuit"] },
      transports: [webSockets(), circuitRelayTransport()],
      services: { identify: identify(), pairing: pairing() },
    });
    nodes.push(remote);
    const client = await createLibp2p({
      ...config(),
      transports: [webSockets(), circuitRelayTransport()],
      services: { identify: identify(), pairing: pairing() },
    });
    nodes.push(client);
    const relayConnection = await client.dial(relayAddr, { signal: AbortSignal.timeout(5_000) });
    const openRelayStream = vi.spyOn(relayConnection, "newStream");
    const remoteAddrs = remote.getMultiaddrs().filter((addr) => addr.toString().includes("/p2p-circuit"));
    expect(remoteAddrs.length).toBeGreaterThan(0);
    const secret = remote.services.pairing.secret;
    const endpoint = await encodePairingEndpointMobile("https://example.com/khie", remoteAddrs, secret, "connector");
    const session = new KhieProviderSession({ endpointUrl: "https://example.com/khie", handler: () => undefined });
    Object.assign(session, { node: client });

    pairingDiagnostics.setBaseline(baseline);
    pairingDiagnostics.setEnabled(true);
    const deadline = AbortSignal.timeout(8_000);
    const cancel = () => session.cancelPairing();
    deadline.addEventListener("abort", cancel, { once: true });
    try {
      await expect(session.pair(endpoint)).resolves.toBe(true);
    } finally {
      deadline.removeEventListener("abort", cancel);
    }

    expect(client.services.pairing.isPaired(remote.peerId)).toBe(true);
    expect(client.getConnections(remote.peerId)[0]?.limits).toBeDefined();
    expect(openRelayStream.mock.calls.filter(([protocol]) => [protocol].flat().includes(HOP_PROTOCOL))).toHaveLength(hops);
    const report = pairingDiagnostics.report()!;
    const events = JSON.parse(report).events.map(({ event }: { event: string }) => event);
    expect(events).toEqual(expect.arrayContaining([
      `pair.test.${mode}`, "dial.transport.relay", "dial.relay.hop.begin", "dial.route.relayed", "dial.connection.limited",
      "handshake.connection.ready", "handshake.stream.opened", "handshake.response.read",
    ]));
    expect(events.includes("handshake.relay.hop.begin")).toBe(baseline);
    expect(report).not.toContain(secret);
    expect(report).not.toContain(remote.peerId.toString());
    expect(report).not.toContain(relayAddr.toString());
  } finally {
    pairingDiagnostics.setEnabled(false);
    pairingDiagnostics.setBaseline(false);
    await Promise.allSettled(nodes.reverse().map((node) => node.stop()));
  }
}, 15_000);
