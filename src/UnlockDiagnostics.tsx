import nativeSphincs from "@khie/sphincs-native";
import type { Bytes } from "@ckb-ccc/core";
import { SPHINCS_DERIVATION_PATH } from "./wallet/types";
import * as SecureStore from "expo-secure-store";
import { setStringAsync } from "expo-clipboard";
import { bytesFrom, ClientPublicTestnet, hexFrom, SignerCkbPrivateKey, Transaction } from "@ckb-ccc/core";
import { sphincsLock } from "@ckb-ccc/sphincs-lock";
import { useRef, useState } from "react";
import {
  Button, Platform, SafeAreaView, ScrollView, StyleSheet, Text, View,
} from "react-native";

import { mnemonicFromEntropy, deriveAccount } from "./wallet/derivation";
import { secureRandomBytes } from "./wallet/cryptoProvider";
import { decryptMasterKey, encryptMasterKey, generateMasterKey } from "./wallet/masterKeyEnvelope";
import { decryptMnemonicKeystore, encryptMnemonicKeystore } from "./wallet/mnemonicKeystore";
import { SPHINCS_ALGORITHM } from "./wallet/types";

const noRpc = async (): Promise<never> => { throw new Error("Offline fixture requested RPC"); };
class OfflineClient extends ClientPublicTestnet {
  override getTransactionNoCache = noRpc;
  override sendTransactionNoCache = noRpc;
}

const heartbeatMs = 50;
const nextPaint = () => new Promise<void>((resume) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resume()));
});
type Row = { stage: string; durationMs: number; maxJsDelayMs: number };
type Mode = "PQ native password" | "PQ password" | "PQ fingerprint" | "Standard password";

export default function UnlockDiagnostics() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("Ready");
  const [rows, setRows] = useState<Row[]>([]);
  const [report, setReport] = useState("");
  const [copied, setCopied] = useState(false);

  async function run(mode: Mode) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRows([]);
    setReport("");
    setCopied(false);
    const samples: Row[] = [];
    let currentStage = "Prepare disposable fixture";
    let outcome = "OK";
    const suffix = Date.now().toString(36);
    const envelopeKey = "khie.diag.envelope." + suffix;
    const mnemonicKey = "khie.diag.mnemonic." + suffix;
    const biometricKey = "khie.diag.bio." + suffix;
    const bioOptions: SecureStore.SecureStoreOptions = {
      requireAuthentication: true,
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      authenticationPrompt: "Unlock disposable diagnostic wallet",
    };

    async function measure<T>(name: string, action: () => T | Promise<T>): Promise<T> {
      currentStage = name;
      setStage(name);
      await nextPaint();
      const start = performance.now();
      let lastTick = start;
      let lag = 0;
      const sample = () => {
        const now = performance.now();
        lag = Math.max(lag, now - lastTick - heartbeatMs);
        lastTick = now;
      };
      const timer = setInterval(sample, heartbeatMs);
      try {
        return await action();
      } finally {
        const durationMs = Math.round(performance.now() - start);
        sample();
        clearInterval(timer);
        samples.push({ stage: name, durationMs, maxJsDelayMs: Math.round(lag) });
        setRows([...samples]);
      }
    }
    const fingerprint = mode === "PQ fingerprint";
    const useNative = mode === "PQ native password";
    try {
      setStage(currentStage);
      await nextPaint();
      const algo = mode === "Standard password" ? undefined : SPHINCS_ALGORITHM;
      if (fingerprint && !SecureStore.canUseBiometricAuthentication()) {
        outcome = "Fingerprint not available on this device";
        return;
      }
      const password = hexFrom(secureRandomBytes(16));
      const entropy = secureRandomBytes(32);
      const mnemonic = mnemonicFromEntropy(entropy);
      entropy.fill(0);
      const key = await generateMasterKey();
      const walletId = "disposable-diagnostic";
      try {
        await SecureStore.setItemAsync(mnemonicKey, await encryptMnemonicKeystore(mnemonic, key, walletId));
        if (fingerprint) {
          await SecureStore.setItemAsync(biometricKey, hexFrom(key), bioOptions);
        } else {
          await SecureStore.setItemAsync(envelopeKey, await encryptMasterKey(key, password));
        }
      } finally {
        key.fill(0);
      }

      const keystore = await measure("SecureStore: encrypted mnemonic read", () => SecureStore.getItemAsync(mnemonicKey));
      if (!keystore) throw new Error("Missing fixture");
      const envelope = fingerprint ? null : await measure("SecureStore: password envelope read", () => SecureStore.getItemAsync(envelopeKey));
      if (!fingerprint && !envelope) throw new Error("Missing fixture");
      const unlockKey = fingerprint
        ? await measure("SecureStore: fingerprint and master key read", async () => {
          const value = await SecureStore.getItemAsync(biometricKey, bioOptions);
          if (!value) throw new Error("Missing fixture");
          return Uint8Array.from(bytesFrom(value));
        })
        : await measure("Password: Argon2id + master key decrypt", async () => {
          if (!envelope) throw new Error("Missing fixture");
          return decryptMasterKey(envelope, password);
        });
      let recovered: string;
      try {
        recovered = await measure("Mnemonic: native AES-GCM decrypt", () => decryptMnemonicKeystore(keystore, unlockKey, walletId));
      } finally {
        unlockKey.fill(0);
      }

      const reference = useNative
        ? null
        : await measure("Key derivation (BIP39 + account keygen)", () => deriveAccount(recovered, algo));
      try {
        const client = new OfflineClient();
        const nativePublicKey = useNative
          ? await measure("Native public-key derivation", () => nativeSphincs.derivePublicKey(recovered, SPHINCS_DERIVATION_PATH))
          : null;
        class NativeFixtureSigner extends sphincsLock.SignerPublicKey {
          protected override async signDigest(digest: Bytes): Promise<string> {
            if (nativePublicKey === null) throw new Error("Missing native fixture");
            const signature = await nativeSphincs.signDigest(
              recovered, SPHINCS_DERIVATION_PATH, nativePublicKey, hexFrom(digest),
            );
            if (!signature) throw new Error("Fixture mismatch");
            return signature;
          }
        }
        const inner = reference
          ? algo
            ? new sphincsLock.SignerPrivateKey(client, { privateKey: reference.privateKey, parameterSet: "sha2-128s" })
            : new SignerCkbPrivateKey(client, reference.privateKey)
          : new NativeFixtureSigner(client, { publicKey: nativePublicKey!, parameterSet: "sha2-128s" });
        const { script: lock } = await inner.getRecommendedAddressObj();
        const previous = Transaction.from({ outputs: [{ capacity: 100_00000000n, lock }], outputsData: ["0x"] });
        const tx = Transaction.from({
          inputs: [{ outPoint: { txHash: previous.hash(), index: 0 }, cellOutput: { capacity: 100_00000000n, lock }, outputData: "0x" }],
          outputs: [{ capacity: 99_00000000n, lock }],
        });
        const prepared = await measure("Offline transaction preparation", () => inner.prepareTransaction(tx));
        const signed = await measure(useNative ? "Native key derivation + offline signing" : "Offline transaction signing", () => inner.signOnlyTransaction(prepared));
        if (!signed.getWitnessArgsUnsafe(0)?.lock) throw new Error("No witness");
      } finally {
        reference?.privateKey.fill(0);
      }
    } catch {
      outcome = "Stopped at: " + currentStage;
    } finally {
      setStage(outcome);
      const results = {
        mode, androidApi: Platform.Version,
        engine: "HermesInternal" in globalThis ? "Hermes" : "non-Hermes",
        outcome, stages: samples,
      };
      setReport(JSON.stringify(results, null, 2));
      await Promise.allSettled([
        SecureStore.deleteItemAsync(envelopeKey),
        SecureStore.deleteItemAsync(mnemonicKey),
        SecureStore.deleteItemAsync(biometricKey),
      ]);
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <SafeAreaView style={styles.page}>
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Khie unlock diagnostics</Text>
      <Text style={styles.text}>New disposable wallet each run. No real wallet data, network traffic or broadcast.</Text>
      {(["PQ native password", "PQ password", "PQ fingerprint", "Standard password"] as const).map((mode) =>
        <View key={mode}><Button title={mode} disabled={busy} onPress={() => void run(mode)} /></View>
      )}
      <Text accessibilityLiveRegion="polite" style={styles.text}>{stage}</Text>
      {rows.map((row) => <Text selectable key={row.stage} style={styles.text}>
        {row.stage}: {row.durationMs} ms · JS delay {row.maxJsDelayMs} ms
      </Text>)}
      {report ? <Button title={copied ? "Copied" : "Copy timings only"} onPress={() => {
        void setStringAsync(report).then((ok) => setCopied(ok));
      }} /> : null}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#ffffff" },
  content: { paddingHorizontal: 24, paddingTop: 50, paddingBottom: 40, gap: 14 },
  title: { color: "#15191e", fontSize: 25, fontWeight: "700" },
  text: { color: "#15191e", fontSize: 16 },
});
