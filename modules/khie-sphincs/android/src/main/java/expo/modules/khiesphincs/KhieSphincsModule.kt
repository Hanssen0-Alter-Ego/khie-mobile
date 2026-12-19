package expo.modules.khiesphincs

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KhieSphincsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KhieSphincs")

    // Expo's AsyncFunction DSL runs on the module queue, not the JS or UI thread.
    AsyncFunction("derivePublicKey") { mnemonic: String, path: String ->
      SphincsCrypto.derivePublicKey(mnemonic, path)
    }

    AsyncFunction("signDigest") {
      mnemonic: String, path: String, expectedPublicKey: String, digest: String ->
      SphincsCrypto.signDigest(mnemonic, path, expectedPublicKey, digest)
    }
  }
}
