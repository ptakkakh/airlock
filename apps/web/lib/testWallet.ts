import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { Keypair } from "@solana/web3.js";

const KEY = "airlock.testWallet";

/**
 * The throwaway wallet offered on test networks. The library's version makes a new key on every page load, so a
 * refresh silently cut people off from the account and test money they had just set up. This one keeps its key in
 * this browser. Never offered on mainnet (Providers): a key stored like this must not guard real money.
 */
export class TestWalletAdapter extends UnsafeBurnerWalletAdapter {
  async connect() {
    let kp: Keypair | null = null;
    try { const saved = localStorage.getItem(KEY); if (saved) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved))); } catch { /* unreadable: start over */ }
    if (!kp) {
      kp = Keypair.generate();
      try { localStorage.setItem(KEY, JSON.stringify([...kp.secretKey])); } catch { /* storage blocked: lasts until the refresh */ }
    }
    (this as unknown as { _keypair: Keypair })._keypair = kp;
    this.emit("connect", kp.publicKey);
  }
}
