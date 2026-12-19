import { requireNativeModule } from "expo";

export default requireNativeModule<{
  derivePublicKey(mnemonic: string, derivationPath: string): Promise<string>;
  signDigest(
    mnemonic: string,
    derivationPath: string,
    expectedPublicKey: string,
    digest: string,
  ): Promise<string | null>;
}>("KhieSphincs");
