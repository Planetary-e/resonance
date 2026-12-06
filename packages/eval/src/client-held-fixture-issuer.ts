import { constants, KeyObject, privateEncrypt, publicDecrypt, timingSafeEqual } from 'node:crypto';
import { publicVerif } from '@cloudflare/privacypass-ts';

/** In-process fixture for the bundled diagnostic. Only the issuer's blinded RSA operation changes. */
export class IntegratedNativeFixtureIssuer extends publicVerif.Issuer {
  private readonly signingKey: KeyObject;
  private readonly verificationKey: KeyObject;

  constructor(name: string, keys: CryptoKeyPair) {
    super(publicVerif.BlindRSAMode.PSS, name, keys.privateKey, keys.publicKey);
    this.signingKey = KeyObject.from(keys.privateKey);
    this.verificationKey = KeyObject.from(keys.publicKey);
  }

  override async issue(request: publicVerif.TokenRequest): Promise<publicVerif.TokenResponse> {
    // BlindSign (RFC 9474 §4.3). PSS encoding and blinding are performed by the original client.
    // OpenSSL checks the representative against the modulus and uses the private key's blinding.
    const message = request.blindedMsg;
    if (message.length !== 256) throw new Error('Invalid 2048-bit fixture request length');
    // The pinned SDK rejects the all-zero request. Preserve its decision on that edge case.
    if (message.every(byte => byte === 0)) return super.issue(request);
    const signature = privateEncrypt({ key: this.signingKey, padding: constants.RSA_NO_PADDING }, message);
    const recovered = publicDecrypt({ key: this.verificationKey, padding: constants.RSA_NO_PADDING }, signature);
    if (!timingSafeEqual(recovered, message)) throw new Error('Blind fixture signature verification failed');
    return new publicVerif.TokenResponse(signature);
  }
}
