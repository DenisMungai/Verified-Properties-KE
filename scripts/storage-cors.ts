/**
 * Operator: read and update the object-storage CORS rules (prompt `free-tier-hosting` part C).
 *
 * The browser uploads straight to the buckets, so both need a CORS rule that allows its PUT. Since
 * the browser now also sends `Cache-Control` on a public variant — it is signed into the presigned
 * URL, so the signature does not match without it — the **public** bucket must allow the
 * `cache-control` request header, or every photo, avatar and logo upload fails its preflight.
 *
 *   npm run storage:cors -- --list
 *   npm run storage:cors -- --fix
 *   npm run storage:cors -- --fix --origin https://verifiedproperties.co.ke
 *
 * Credentials come from STORAGE_* in the environment (`.env` / `.env.local`), never from an
 * argument, and are never printed. To act on production, export that branch's STORAGE_* values for
 * the one command; they do not belong in a file in this checkout.
 *
 * Changes are additive: existing origins, methods and max-age are kept exactly as they are.
 */
import {
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  S3Client,
  type CORSRule,
} from "@aws-sdk/client-s3";

/**
 * Arg parsing and the exit wrapper are inlined rather than taken from `./lib/mpesa-script`: that
 * module imports the database, email and rate-limit layers, which need `--conditions=react-server`
 * and a full server env. This script must run with nothing but the STORAGE_* values set.
 */
function parseArgs(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[arg.slice(2)] = next;
      i++;
    } else {
      flags[arg.slice(2)] = "true";
    }
  }
  return flags;
}

function run(name: string, main: () => Promise<number>): void {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`${name} failed:`, error instanceof Error ? error.message : "unknown error");
      process.exit(1);
    },
  );
}

/** Headers the browser sends on an upload, per bucket. */
const REQUIRED_HEADERS = {
  /** Finished WebP variants: content type and the signed immutable cache header. */
  public: ["content-type", "cache-control"],
  /** Verification documents: content type only. */
  private: ["content-type"],
} as const;

const REQUIRED_METHODS = ["PUT", "GET", "HEAD"];

interface Target {
  kind: keyof typeof REQUIRED_HEADERS;
  bucket: string;
}

function lower(values: readonly string[] | undefined): string[] {
  return (values ?? []).map((value) => value.toLowerCase());
}

/** The rule this bucket should have, built from the one it has. Additive only. */
function fixRules(existing: CORSRule[], kind: keyof typeof REQUIRED_HEADERS, origin?: string): CORSRule[] {
  const required = REQUIRED_HEADERS[kind];
  const rules = existing.length > 0 ? existing : [{ AllowedMethods: [...REQUIRED_METHODS], AllowedOrigins: [], MaxAgeSeconds: 3600 }];
  return rules.map((rule, index) => {
    const headers = lower(rule.AllowedHeaders);
    const wildcard = headers.includes("*");
    return {
      ...rule,
      AllowedMethods: [...new Set([...(rule.AllowedMethods ?? []), ...REQUIRED_METHODS])],
      // Only the first rule gains a new origin; the rest are left exactly as they are.
      AllowedOrigins: [...new Set([...(rule.AllowedOrigins ?? []), ...(origin && index === 0 ? [origin] : [])])],
      AllowedHeaders: wildcard ? rule.AllowedHeaders : [...new Set([...headers, ...required])],
    };
  });
}

/** What is still missing, in words, or null when the rules are already sufficient. */
function missing(rules: CORSRule[], kind: keyof typeof REQUIRED_HEADERS): string | null {
  if (rules.length === 0) return "no CORS rule at all";
  const problems: string[] = [];
  for (const rule of rules) {
    const headers = lower(rule.AllowedHeaders);
    if (headers.includes("*")) continue;
    const absent = REQUIRED_HEADERS[kind].filter((header) => !headers.includes(header));
    if (absent.length > 0) problems.push(`headers ${absent.join(", ")}`);
    const methods = (rule.AllowedMethods ?? []).map((m) => m.toUpperCase());
    const absentMethods = REQUIRED_METHODS.filter((method) => !methods.includes(method));
    if (absentMethods.length > 0) problems.push(`methods ${absentMethods.join(", ")}`);
  }
  return problems.length > 0 ? [...new Set(problems)].join("; ") : null;
}

run("storage-cors", async () => {
  const flags = parseArgs(process.argv.slice(2));
  const endpoint = process.env.STORAGE_S3_ENDPOINT;
  const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY;
  const publicBucket = process.env.STORAGE_PUBLIC_BUCKET;
  const privateBucket = process.env.STORAGE_PRIVATE_BUCKET;
  if (!endpoint || !accessKeyId || !secretAccessKey || !publicBucket || !privateBucket) {
    console.error("Set STORAGE_S3_ENDPOINT, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY,");
    console.error("STORAGE_PUBLIC_BUCKET and STORAGE_PRIVATE_BUCKET for the branch you mean to change.");
    return 1;
  }
  // The endpoint names the branch, so print it: it is how you confirm which buckets you are about
  // to touch. Credentials are never printed.
  console.info(`Endpoint: ${endpoint}`);

  const client = new S3Client({
    region: process.env.STORAGE_S3_REGION ?? "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });

  const targets: Target[] = [
    { kind: "public", bucket: publicBucket },
    { kind: "private", bucket: privateBucket },
  ];
  const origin = flags.origin && flags.origin !== "true" ? flags.origin : undefined;
  if (origin && !/^https?:\/\/[^\s/]+$/.test(origin)) {
    console.error(`--origin must be a bare origin such as https://verifiedproperties.co.ke, got: ${origin}`);
    return 1;
  }

  let changed = 0;
  let incomplete = 0;
  for (const target of targets) {
    let rules: CORSRule[] = [];
    try {
      rules = (await client.send(new GetBucketCorsCommand({ Bucket: target.bucket }))).CORSRules ?? [];
    } catch (error) {
      // No rule set yet reads as an error on S3; anything else is real.
      const name = (error as { name?: string }).name;
      if (name !== "NoSuchCORSConfiguration") {
        console.error(`${target.bucket}: could not read CORS (${name ?? "unknown error"})`);
        return 1;
      }
    }

    console.info(`\n${target.bucket} (${target.kind})`);
    console.info(`  now: ${JSON.stringify(rules)}`);
    const gap = missing(rules, target.kind);

    if (!flags.fix) {
      if (gap) {
        console.warn(`  MISSING: ${gap}`);
        incomplete += 1;
      } else {
        console.info("  ok");
      }
      continue;
    }

    const next = fixRules(rules, target.kind, origin);
    if (JSON.stringify(next) === JSON.stringify(rules)) {
      console.info("  ok, nothing to change");
      continue;
    }
    await client.send(new PutBucketCorsCommand({ Bucket: target.bucket, CORSConfiguration: { CORSRules: next } }));
    const after = (await client.send(new GetBucketCorsCommand({ Bucket: target.bucket }))).CORSRules ?? [];
    console.info(`  set: ${JSON.stringify(after)}`);
    changed += 1;
  }

  if (!flags.fix) {
    console.info(`\n${incomplete === 0 ? "Both buckets allow what the browser sends." : "Run again with --fix to add what is missing."}`);
    return incomplete === 0 ? 0 : 1;
  }
  console.info(`\n${changed === 0 ? "No change needed." : `Updated ${changed} bucket(s).`}`);
  return 0;
});
