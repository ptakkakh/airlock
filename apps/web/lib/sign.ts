/** Sign a text with the wallet, for the worker to check. Nothing goes to Solana and it costs nothing. */
export async function signText(signMessage: (m: Uint8Array) => Promise<Uint8Array>, text: string): Promise<string> {
  const sig = await signMessage(new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...sig));
}
