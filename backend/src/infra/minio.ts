import crypto from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { resolveEnvValue } from './config.js';

export type SupportedImageMagic =
  | { mime: 'image/jpeg'; ext: 'jpg' }
  | { mime: 'image/png'; ext: 'png' }
  | { mime: 'image/webp'; ext: 'webp' };

export interface ObjectStorage {
  uploadProductImage(
    buffer: Buffer,
    mime: string,
    ext: string,
  ): Promise<{ key: string; url: string }>;
  deleteProductImage(key: string): Promise<void>;
}

/**
 * Verifies raw file header magic bytes strictly for JPG, PNG, and WebP.
 * Rejects SVG, HTML, scripts, and malformed headers by returning null.
 */
export function validateImageMagicBytes(buffer: Buffer): SupportedImageMagic | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}

export interface MinioStorageConfig {
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucket?: string;
  publicUrl?: string;
}

export function createMinioStorage(config: MinioStorageConfig = {}): ObjectStorage {
  const endpoint = (
    config.endpoint ?? resolveEnvValue('MINIO_ENDPOINT', 'http://localhost:9000')
  ).replace(/\/$/, '');
  const accessKeyId =
    config.accessKeyId ?? resolveEnvValue('MINIO_ROOT_USER', 'starsglu_minio');
  const secretAccessKey =
    config.secretAccessKey ??
    resolveEnvValue('MINIO_ROOT_PASSWORD', 'starsglu_minio_dev_password');
  const bucket = config.bucket ?? resolveEnvValue('MINIO_BUCKET', 'starsglu-media');
  const publicUrl = (
    config.publicUrl ??
    process.env.MINIO_PUBLIC_URL ??
    `${endpoint}/${bucket}`
  ).replace(/\/$/, '');

  const client = new S3Client({
    region: 'us-east-1',
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return {
    async uploadProductImage(
      buffer: Buffer,
      mime: string,
      ext: string,
    ): Promise<{ key: string; url: string }> {
      const key = `products/${crypto.randomUUID()}.${ext}`;
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: buffer,
          ContentType: mime,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
      return {
        key,
        url: `${publicUrl}/${key}`,
      };
    },
    async deleteProductImage(key: string): Promise<void> {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );
    },
  };
}
