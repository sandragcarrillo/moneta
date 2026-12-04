// Falcon-512 for MonetaGuard: keys and signatures in the shape ZKNOX's on-chain verifier reads.
// Signing uses @noble/post-quantum (Falcon Round 3, SHAKE256); the guard checks with ZKNOX_falcon.
// The same file is copied to web/lib/pq.ts so the owner can sign in the browser.
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { encodeAbiParameters, keccak256, toHex, type Hex } from "viem";

export const Q = 12289;
const N = 512;

/** 512 coefficients, 16 per uint256 word, lowest coefficient in the lowest bits (ZKNOX "compact"). */
export function compact(coeffs: number[]): bigint[] {
  if (coeffs.length !== N) throw new Error("expected 512 coefficients");
  return Array.from({ length: 32 }, (_, j) => {
    let w = 0n;
    for (let k = 15; k >= 0; k--) w = (w << 16n) | BigInt(coeffs[16 * j + k] & 0xffff);
    return w;
  });
}

/** Public key bytes (0x09 header, then 512 coefficients of 14 bits) to the polynomial h. */
export function decodePublicKey(pk: Uint8Array): number[] {
  if (pk.length !== 897 || pk[0] !== 0x09) throw new Error("not a Falcon-512 public key");
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 1; i < pk.length && out.length < N; i++) {
    acc = ((acc << 8) | pk[i]) >>> 0;
    bits += 8;
    if (bits >= 14) {
      bits -= 14;
      const v = (acc >>> bits) & 0x3fff;
      if (v >= Q) throw new Error("public key coefficient out of range");
      out.push(v);
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

/** Detached signature (0x39 header, 40-byte nonce, compressed s2) to salt and s2 mod q. */
export function decodeSignature(sig: Uint8Array): { salt: Uint8Array; s2: number[] } {
  if (sig[0] !== 0x39) throw new Error("not a Falcon-512 compressed signature");
  const salt = sig.slice(1, 41);
  const buf = sig.subarray(41);
  let pos = 0; // bit position
  const bit = () => {
    if (pos >= buf.length * 8) throw new Error("signature too short");
    const b = (buf[pos >> 3] >> (7 - (pos & 7))) & 1;
    pos++;
    return b;
  };
  const s2: number[] = [];
  for (let i = 0; i < N; i++) {
    const sign = bit();
    let m = 0;
    for (let k = 0; k < 7; k++) m = (m << 1) | bit();
    while (bit() === 0) {
      m += 128;
      if (m > 2047) throw new Error("signature coefficient out of range");
    }
    if (sign && m === 0) throw new Error("non-canonical signature");
    s2.push(sign ? (Q - m) % Q : m);
  }
  while (pos < buf.length * 8) if (bit() !== 0) throw new Error("signature has trailing bits");
  return { salt, s2 };
}

export interface FalconKeys {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export const keygen = (seed?: Uint8Array): FalconKeys => falcon512.keygen(seed);

/** h for MonetaGuard.enroll. */
export const enrollKey = (publicKey: Uint8Array) => compact(decodePublicKey(publicKey));

/** Sign the exact bytes the guard verifies (the output of message(), seatMessage() or keyMessage()). */
export function signForGuard(msg: Hex, secretKey: Uint8Array, publicKey?: Uint8Array): { salt: Hex; s2: bigint[] } {
  const bytes = hexBytes(msg);
  const sig = falcon512.sign(bytes, secretKey);
  if (publicKey && !falcon512.verify(sig, bytes, publicKey)) throw new Error("Falcon self-check failed");
  const { salt, s2 } = decodeSignature(sig);
  return { salt: toHex(salt), s2: compact(s2) };
}

// ---- the messages, mirrored from MonetaGuard so a client can sign without a read first

const DOMAIN = keccak256(toHex("moneta.guard.v1"));

export function executeMessage(chainId: number, guard: Hex, vault: Hex, nonce: bigint, data: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "string" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint64" }, { type: "bytes32" }],
      [DOMAIN, "execute", BigInt(chainId), guard, vault, nonce, keccak256(data)],
    ),
  );
}

export function seatMessage(chainId: number, guard: Hex, vault: Hex, nonce: bigint, newOwner: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "string" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint64" }, { type: "address" }],
      [DOMAIN, "moveSeat", BigInt(chainId), guard, vault, nonce, newOwner],
    ),
  );
}

function hexBytes(h: Hex): Uint8Array {
  const s = h.slice(2);
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16));
}
