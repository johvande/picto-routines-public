// Real clients behind the checker I/O types. Only used by server.ts; tests use
// fakes. Every endpoint comes from config, so nothing here picks a host.
import { HeadBucketCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import pg from 'pg';
import type { ApiConfig, S3Config } from '../config.js';
import { bucketChecker, modelServerChecker, postgresChecker } from './checkers.js';
import type { FetchJson, HeadBucket, SqlQuery } from './checkers.js';
import { DEFAULT_TIMEOUT_MS, type DependencyChecker } from './dependencies.js';

function pgQuery(connectionString: string): SqlQuery {
  return async (sql) => {
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: DEFAULT_TIMEOUT_MS,
      query_timeout: DEFAULT_TIMEOUT_MS,
    });
    try {
      await client.connect();
      const result = await client.query<Record<string, unknown>>(sql);
      return result.rows;
    } finally {
      await client.end().catch(() => undefined);
    }
  };
}

function s3HeadBucket(config: S3Config): HeadBucket {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: true,
  });
  return async (bucket, signal) => {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: signal });
      return 'ok';
    } catch (err) {
      const status = err instanceof S3ServiceException ? err.$metadata.httpStatusCode : undefined;
      if (status === 404) return 'missing';
      if (status === 403) return 'forbidden';
      throw err;
    }
  };
}

const fetchJson: FetchJson = (url, init) => fetch(url, init);

export function dependencyCheckers(config: ApiConfig): DependencyChecker[] {
  const headBucket = config.s3 ? s3HeadBucket(config.s3) : undefined;
  return [
    postgresChecker(config.databaseUrl ? pgQuery(config.databaseUrl) : undefined),
    bucketChecker('symbols', config.s3?.buckets.symbols, headBucket),
    bucketChecker('private', config.s3?.buckets.private, headBucket),
    modelServerChecker('llm', config.llm, fetchJson),
    modelServerChecker('embeddings', config.embeddings, fetchJson),
    modelServerChecker('stt', config.stt, fetchJson),
  ];
}
