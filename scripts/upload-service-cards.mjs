import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { config as loadEnv } from 'dotenv';

loadEnv();

const {
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
  R2_PUBLIC_DOMAIN,
} = process.env;

if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET || !R2_PUBLIC_DOMAIN) {
  console.error('Missing R2_* env vars — make sure backend .env is loaded.');
  process.exit(1);
}

const SRC_DIR = process.argv[2] || '../udarsy-web/public/services-cards';
const KEY_PREFIX = 'services-cards/';

const slug = (name) =>
  name
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');

const client = new S3Client({
  region: 'auto',
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
});

const files = readdirSync(SRC_DIR).filter((f) => f.toLowerCase().endsWith('.webp'));
console.log(`Found ${files.length} .webp files in ${SRC_DIR}`);

for (const file of files) {
  const localPath = join(SRC_DIR, file);
  const baseName = basename(file, extname(file));
  const key = `${KEY_PREFIX}${slug(baseName)}.webp`;
  const Body = readFileSync(localPath);

  await client.send(new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    Body,
    ContentType: 'image/webp',
    CacheControl: 'public, max-age=31536000, immutable',
  }));

  const head = await client.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key }));
  console.log(`✓ ${file.padEnd(24)} → https://${R2_PUBLIC_DOMAIN}/${key}  (${head.ContentLength} bytes)`);
}

console.log('\nDone.');
