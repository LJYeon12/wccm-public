// B4/B5, DB 공통 9절. 외부에서 주입한 서로 다른 키로 암호문과 비교값을 만듭니다.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export function createPatientCrypto(encryptionKey: string, comparisonKey: string) {
  const decode = (value: string): Buffer => {
    const key = Buffer.from(value, 'base64');
    if (key.length !== 32 || key.toString('base64') !== value)
      throw new Error('Patient key must be 32-byte base64');
    return key;
  };
  const encryption = decode(encryptionKey);
  const comparison = decode(comparisonKey);
  if (encryption.equals(comparison)) throw new Error('Patient keys must differ');
  return {
    compare(rrn: string): Buffer<ArrayBuffer> {
      return createHmac('sha256', comparison).update(rrn, 'utf8').digest();
    },
    encrypt(rrn: string): Buffer<ArrayBuffer> {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', encryption, iv);
      cipher.setAAD(Buffer.from('wccm:patient:rrn:v1'));
      const data = Buffer.concat([cipher.update(rrn, 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), data]);
    },
    decrypt(value: Uint8Array): string {
      const data = Buffer.from(value);
      if (data.length !== 42 || data[0] !== 1) throw new Error('Invalid patient ciphertext');
      const decipher = createDecipheriv('aes-256-gcm', encryption, data.subarray(1, 13));
      decipher.setAAD(Buffer.from('wccm:patient:rrn:v1'));
      decipher.setAuthTag(data.subarray(13, 29));
      return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString('utf8');
    },
  };
}
export type PatientCrypto = ReturnType<typeof createPatientCrypto>;
