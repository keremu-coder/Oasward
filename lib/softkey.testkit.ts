// Test-only software passkey. It signs real WebAuthn answers with a real P-256 key so the server's own checks run for real,
// and it lets a test choose whether the "user verified" flag is set. It never ships: nothing outside *.test.ts imports it.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

function cborHead(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}
type Cbor = number | string | Buffer | Cbor[] | Map<Cbor, Cbor>;
function cbor(value: Cbor): Buffer {
  if (typeof value === "number") return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([cborHead(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([cborHead(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([cborHead(4, value.length), ...value.map(cbor)]);
  const parts: Buffer[] = [cborHead(5, value.size)];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return Buffer.concat(parts);
}

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest();
const b64 = (data: Buffer) => data.toString("base64url");

export const FLAG_UP = 0x01;
export const FLAG_UV = 0x04;

export class SoftKey {
  readonly credentialId: Buffer;
  private readonly privateKey: KeyObject;
  private readonly x: Buffer;
  private readonly y: Buffer;
  private readonly pem: string;
  counter = 0;

  /** A new passkey, or one rebuilt from toJSON() so that a different process can use the same key. */
  constructor(seed?: { credentialId: string; pem: string; counter?: number }) {
    this.credentialId = seed ? Buffer.from(seed.credentialId, "base64url") : randomBytes(32);
    if (seed) {
      this.pem = seed.pem;
      this.counter = seed.counter ?? 0;
    } else {
      this.pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    }
    this.privateKey = createPrivateKey(this.pem);
    const jwk = createPublicKey(this.privateKey).export({ format: "jwk" }) as { x: string; y: string };
    this.x = Buffer.from(jwk.x, "base64url");
    this.y = Buffer.from(jwk.y, "base64url");
  }

  toJSON(): { credentialId: string; pem: string; counter: number } {
    return { credentialId: this.credentialId.toString("base64url"), pem: this.pem, counter: this.counter };
  }

  get id(): string {
    return b64(this.credentialId);
  }

  /** The answer a phone gives to a "create passkey" request. `verified` sets the user-verified flag. */
  register(challenge: string, origin: string, rpID: string, verified: boolean) {
    const cose = new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, this.x], [-3, this.y]]);
    const flags = FLAG_UP | 0x40 | (verified ? FLAG_UV : 0);
    const counter = Buffer.alloc(4);
    const credLen = Buffer.alloc(2);
    credLen.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([sha(rpID), Buffer.from([flags]), counter, Buffer.alloc(16), credLen, this.credentialId, cbor(cose)]);
    const attestationObject = cbor(new Map<Cbor, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }));
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
      response: { clientDataJSON: b64(clientDataJSON), attestationObject: b64(attestationObject), transports: ["internal"] },
    };
  }

  /** The answer a phone gives to a "sign in" request. */
  assert(challenge: string, origin: string, rpID: string, verified: boolean, opts: { counter?: number; flags?: number } = {}) {
    this.counter = opts.counter ?? this.counter + 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const flags = opts.flags ?? (FLAG_UP | (verified ? FLAG_UV : 0));
    const authenticatorData = Buffer.concat([sha(rpID), Buffer.from([flags]), counter]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }));
    const signature = sign("sha256", Buffer.concat([authenticatorData, sha(clientDataJSON)]), { key: this.privateKey, dsaEncoding: "der" });
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key" as const,
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
      response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authenticatorData), signature: b64(signature) },
    };
  }
}
