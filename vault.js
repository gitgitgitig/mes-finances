const VAULT = (() => {
  const ALPH = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const AAD = new TextEncoder().encode("mes-finances/v1");
  function genKey(n = 50) {
    const out = [];
    while (out.length < n) for (const x of crypto.getRandomValues(new Uint8Array(64))) if (x < 248 && out.length < n) out.push(ALPH[x % 62]);
    return out.join("");
  }
  function b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));
  const clean = k => String(k || "").replace(/\s+/g, "");
  async function derive(keyStr, saltB64, it) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(clean(keyStr)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: it }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function pipe(u8, stream) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer()); }
  async function seal(key, obj) {
    let u8 = new TextEncoder().encode(JSON.stringify(obj)), z = 0;
    if (typeof CompressionStream !== "undefined") { try { u8 = await pipe(u8, new CompressionStream("gzip")); z = 1; } catch (e) { } }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, u8));
    return { iv: b64(iv), z, ct: b64(ct) };
  }
  async function open(key, ivB64, z, ctB64) {
    let pt;
    try { pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(ivB64), additionalData: AAD }, key, unb64(ctB64))); }
    catch (e) { const er = new Error("Clé incorrecte"); er.code = "badkey"; throw er; }
    if (z) pt = await pipe(pt, new DecompressionStream("gzip"));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  return { genKey, derive, seal, open, newSalt, clean, IT: 310000 };
})();
if (typeof module !== "undefined") module.exports = VAULT;
