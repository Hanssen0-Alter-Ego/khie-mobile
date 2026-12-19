const { createHash } = require("node:crypto");
const { readFileSync, renameSync, writeFileSync } = require("node:fs");
const path = require("node:path");

// One-off test build using exactly the shipped 0.3.5 ESM bundle. Insert observer
// calls only, without rebuilding the package or changing stream ordering.
const directory = path.dirname(require.resolve("@ckb-ccc/libp2p/package.json"));
const target = path.join(directory, "dist", "barrel-9a2ddb77.mjs");
const digest = (source) => createHash("sha256").update(source).digest("hex");
const originalHash = "4e7d5a98a0bc94e0b4dcc91f7172c1c8121d81869fb36a64cb1332ef06de14c1";

if (process.env.KHIE_TEST_APK !== "1") {
  throw new Error("This instrumentation is only for the standalone test APK");
}

const insertions = [
  ["let i=await this.openStream(e.addresses,t);", 't.onDiagnosticStage?.("handshake.stream.opened");if(typeof i.connection?.direct==="boolean")t.onDiagnosticStage?.(i.connection.direct?"handshake.route.direct":"handshake.route.relayed");'],
  ["{signal:i.signal}),await e.close(i);let o=L((await a.read(i)).subarray());return await e.closeRead(i),o",
    '{signal:i.signal});i.onDiagnosticStage?.("handshake.request.written");await e.close(i);i.onDiagnosticStage?.("handshake.write.closed");let o=L((await a.read(i)).subarray());i.onDiagnosticStage?.("handshake.response.read");await e.closeRead(i);i.onDiagnosticStage?.("handshake.read.closed");return o'],
];

const original = readFileSync(target, "utf8");
const alreadyInstrumented = original.includes('onDiagnosticStage?.("handshake.stream.opened")');
if (alreadyInstrumented) {
  let recovered = original;
  for (const [from, body] of insertions) {
    const to = from.startsWith("let i=") ? from + body : body;
    recovered = recovered.replace(to, from);
  }
  if (digest(recovered) !== originalHash) throw new Error("Unexpected modified pairing bundle");
} else {
  if (digest(original) !== originalHash) throw new Error("Unexpected original pairing bundle");
  let output = original;
  for (const [from, body] of insertions) {
    if (output.split(from).length !== 2) throw new Error("Cannot identify a unique instrumentation anchor");
    output = output.replace(from, from.startsWith("let i=") ? from + body : body);
  }
  const temporary = target + ".khie-timing-tmp";
  writeFileSync(temporary, output);
  renameSync(temporary, target);
}
console.log("Verified libp2p 0.3.5 test handshake instrumentation");
