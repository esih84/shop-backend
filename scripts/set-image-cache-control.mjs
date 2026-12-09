/**
 * Adds a long-lived Cache-Control header to images uploaded before upload.service set it.
 *
 *   node scripts/set-image-cache-control.mjs            # dry run: lists what would change
 *   node scripts/set-image-cache-control.mjs --apply    # rewrites the metadata in place
 *   node scripts/set-image-cache-control.mjs --apply --only <key>   # a single object, for a test run
 *
 * Safe to cache forever because every upload lives under a fresh UUID path and is never
 * overwritten. Each object is copied onto itself with MetadataDirective=REPLACE, keeping its
 * Content-Type and public-read ACL; the image bytes and URL do not change. Objects that already
 * carry the header are skipped, so re-running is harmless.
 */

import { readFileSync } from "node:fs";
import {
  S3Client,
  ListObjectsV2Command,
  HeadObjectCommand,
  CopyObjectCommand,
} from "@aws-sdk/client-s3";

const CACHE_CONTROL = "public, max-age=31536000, immutable";
const CONCURRENCY = 8;
const APPLY = process.argv.includes("--apply");
const onlyIndex = process.argv.indexOf("--only");
const ONLY_KEY = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : undefined;

function loadEnv(path) {
  const env = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = { ...loadEnv(new URL("../.env", import.meta.url)), ...process.env };
const bucket = env.AWS_S3_BUCKET_IMAGES;
const prefix = (env.AWS_S3_PREFIX ?? "").replace(/^\/+|\/+$/g, "");

const s3 = new S3Client({
  region: env.AWS_REGION || "default",
  endpoint: env.AWS_S3_ENDPOINT,
  forcePathStyle: true,
  maxAttempts: 4,
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? "",
  },
});

async function listKeys() {
  const keys = [];
  let token;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix ? `${prefix}/` : undefined,
        ContinuationToken: token,
      }),
    );
    for (const object of page.Contents ?? []) keys.push(object.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

async function processKey(key, stats) {
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (head.CacheControl === CACHE_CONTROL) {
    stats.skipped++;
    return;
  }
  stats.pending++;
  if (!APPLY) return;

  await s3.send(
    new CopyObjectCommand({
      Bucket: bucket,
      Key: key,
      CopySource: `${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`,
      MetadataDirective: "REPLACE",
      ContentType: head.ContentType,
      Metadata: head.Metadata,
      CacheControl: CACHE_CONTROL,
      ACL: "public-read",
    }),
  );
  stats.updated++;
}

async function main() {
  if (!bucket) throw new Error("AWS_S3_BUCKET_IMAGES is not set");
  const keys = ONLY_KEY ? [ONLY_KEY] : await listKeys();
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — bucket "${bucket}", prefix "${prefix}", ${keys.length} objects`);

  const stats = { skipped: 0, pending: 0, updated: 0, failed: [] };
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < keys.length) {
        const key = keys[next++];
        try {
          await processKey(key, stats);
        } catch (error) {
          stats.failed.push({ key, error: error.message });
        }
      }
    }),
  );

  console.log(`already cached: ${stats.skipped}`);
  console.log(`${APPLY ? "updated" : "would update"}: ${APPLY ? stats.updated : stats.pending}`);
  console.log(`failed: ${stats.failed.length}`);
  for (const failure of stats.failed.slice(0, 20)) console.log(`  ${failure.key}: ${failure.error}`);
  if (!APPLY) console.log("Nothing changed. Re-run with --apply to write the headers.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
