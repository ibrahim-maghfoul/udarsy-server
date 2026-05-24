import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { readFileSync } from 'node:fs';

const {
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
  R2_PUBLIC_DOMAIN,
} = process.env;

const FILE = process.argv[2];
const KEY = process.argv[3];
if (!FILE || !KEY) {
  console.error('usage: node upload-subject-card.mjs <local-file> <r2-key>');
  process.exit(1);
}

const client = new S3Client({
  region: 'auto',
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
});

const Body = readFileSync(FILE);
console.log(`Uploading ${KEY} (${Body.length} bytes) to bucket ${R2_BUCKET}...`);

await client.send(new PutObjectCommand({
  Bucket: R2_BUCKET,
  Key: KEY,
  Body,
  ContentType: 'image/webp',
  CacheControl: 'public, max-age=31536000, immutable',
}));

const head = await client.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: KEY }));
console.log(`Uploaded. ETag=${head.ETag} Size=${head.ContentLength} Type=${head.ContentType}`);
console.log(`Public URL: https://${R2_PUBLIC_DOMAIN}/${KEY}`);
