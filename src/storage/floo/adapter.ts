import { SQL } from 'bun';
import { randomUUID } from 'node:crypto';

import type {
  AppStorage,
  ChatHistoryInsertInput,
  ChatHistoryQuery,
  ChatRoomUpsertInput,
  KnowledgeDocumentRecord,
  KnowledgeIngestionJobRecord,
  UserProfileRecord,
  UserProfileUpdateInput,
} from '../types';

// Floo (https://getfloo.com) runs this app's production Postgres database.
// Point FLOO_DATABASE_URL (or DATABASE_URL) at the connection string from
// your Floo app's database and set STORAGE_BACKEND=floo. The schema below
// mirrors the SQLite bootstrap, so ensureReady() creates every table the
// AppStorage interface needs; no separate setup script is required.
export type FlooSqlExecutor = (
  query: string,
  params?: unknown[]
) => Promise<Record<string, unknown>[]>;

const buildExecutor = (): FlooSqlExecutor => {
  const connectionString = process.env.FLOO_DATABASE_URL || process.env.DATABASE_URL || '';
  if (!connectionString) {
    throw new Error(
      'Floo Postgres is not configured. Missing FLOO_DATABASE_URL (or DATABASE_URL).'
    );
  }
  const sql = new SQL(connectionString);
  return async (query, params = []) =>
    (await sql.unsafe(query, params as never[])) as Record<string, unknown>[];
};

const BOOTSTRAP_STATEMENTS = [
  `create table if not exists users (
    id text primary key,
    nickname text,
    avatar_url text,
    height double precision,
    weight double precision,
    age double precision,
    gender text,
    taboo jsonb not null default '[]'::jsonb,
    disease jsonb not null default '[]'::jsonb,
    created_at text not null default (now()::text),
    updated_at text not null default (now()::text)
  )`,
  `create table if not exists chat_rooms (
    room_id text not null,
    user_id text not null default '',
    title text,
    summary jsonb,
    updated_at text,
    last_message_at text,
    primary key (room_id, user_id)
  )`,
  `create table if not exists diet_chat_history (
    id text primary key,
    room_id text not null,
    user_id text,
    title text,
    user_message text,
    ai_analysis_report text,
    image_path text,
    summary text,
    diet_report jsonb,
    record_type text not null default 'chat',
    created_at text not null default (now()::text)
  )`,
  `create table if not exists knowledge_documents (
    id text primary key,
    title text not null,
    source_type text not null,
    file_name text not null,
    file_ext text not null,
    mime_type text,
    file_size_bytes bigint not null,
    file_hash text not null unique,
    storage_path text not null,
    uploaded_by text not null,
    uploader_role text not null,
    tags jsonb not null default '[]'::jsonb,
    status text not null,
    created_at text not null,
    updated_at text not null,
    parsed_md_path text,
    parse_method text,
    parsed_char_count integer,
    embedding_model text,
    error_message text
  )`,
  `create table if not exists knowledge_ingestion_jobs (
    id text primary key,
    document_id text not null,
    status text not null,
    extractor text,
    parse_method text,
    parsed_md_path text,
    extracted_char_count integer,
    extracted_text_excerpt text,
    error_message text,
    started_at text,
    finished_at text,
    created_at text not null,
    updated_at text not null
  )`,
];

const placeholders = (count: number, start = 1): string =>
  Array.from({ length: count }, (_, index) => `$${start + index}`).join(', ');

const parseStringArray = (value: unknown): string[] => {
  const parsed = typeof value === 'string' ? safeJsonParse(value) : value;
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === 'string')
    : [];
};

const safeJsonParse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const mapUserProfileRow = (row: Record<string, unknown>): UserProfileRecord => ({
  id: String(row.id),
  nickname: row.nickname == null ? null : String(row.nickname),
  avatar_url: row.avatar_url == null ? null : String(row.avatar_url),
  height: row.height == null ? null : Number(row.height),
  weight: row.weight == null ? null : Number(row.weight),
  age: row.age == null ? null : Number(row.age),
  gender: row.gender == null ? null : String(row.gender),
  taboo: parseStringArray(row.taboo),
  disease: parseStringArray(row.disease),
});

const mapDocumentRow = (row: Record<string, unknown>): KnowledgeDocumentRecord => ({
  id: String(row.id),
  title: String(row.title || ''),
  sourceType: String(row.source_type || 'manual_upload'),
  filename: String(row.file_name || ''),
  fileExt: String(row.file_ext || ''),
  mimeType: row.mime_type == null ? null : String(row.mime_type),
  sizeBytes: Number(row.file_size_bytes || 0),
  fileHash: String(row.file_hash || ''),
  storagePath: String(row.storage_path || ''),
  uploadedBy: String(row.uploaded_by || 'unknown'),
  uploaderRole: String(row.uploader_role || 'unknown'),
  status: String(row.status || 'uploaded'),
  createdAt: String(row.created_at || ''),
  updatedAt: String(row.updated_at || ''),
  parsedMdPath: row.parsed_md_path == null ? null : String(row.parsed_md_path),
  parseMethod: row.parse_method == null ? null : String(row.parse_method),
  parsedCharCount: row.parsed_char_count == null ? null : Number(row.parsed_char_count),
  embeddingModel: row.embedding_model == null ? null : String(row.embedding_model),
  errorMessage: row.error_message == null ? null : String(row.error_message),
  tags: parseStringArray(row.tags),
});

const mapJobRow = (row: Record<string, unknown>): KnowledgeIngestionJobRecord => ({
  id: String(row.id),
  documentId: String(row.document_id),
  status: String(row.status),
  extractor: row.extractor == null ? null : String(row.extractor),
  parseMethod: row.parse_method == null ? null : String(row.parse_method),
  parsedMdPath: row.parsed_md_path == null ? null : String(row.parsed_md_path),
  extractedCharCount: row.extracted_char_count == null ? null : Number(row.extracted_char_count),
  extractedTextExcerpt:
    row.extracted_text_excerpt == null ? null : String(row.extracted_text_excerpt),
  errorMessage: row.error_message == null ? null : String(row.error_message),
  startedAt: row.started_at == null ? null : String(row.started_at),
  finishedAt: row.finished_at == null ? null : String(row.finished_at),
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

const documentParams = (record: KnowledgeDocumentRecord): unknown[] => [
  record.title,
  record.sourceType,
  record.filename,
  record.fileExt,
  record.mimeType,
  record.sizeBytes,
  record.fileHash,
  record.storagePath,
  record.uploadedBy,
  record.uploaderRole,
  JSON.stringify(record.tags ?? []),
  record.status,
  record.createdAt,
  record.updatedAt,
  record.parsedMdPath,
  record.parseMethod,
  record.parsedCharCount,
  record.embeddingModel,
  record.errorMessage,
];

const jobParams = (record: KnowledgeIngestionJobRecord): unknown[] => [
  record.documentId,
  record.status,
  record.extractor,
  record.parseMethod,
  record.parsedMdPath,
  record.extractedCharCount,
  record.extractedTextExcerpt,
  record.errorMessage,
  record.startedAt,
  record.finishedAt,
  record.createdAt,
  record.updatedAt,
];

export const createFlooStorage = (execute: FlooSqlExecutor = buildExecutor()): AppStorage => {
  const getUserProfile = async (userId: string): Promise<UserProfileRecord | null> => {
    const rows = await execute(`select * from users where id = $1 limit 1`, [userId]);
    return rows[0] ? mapUserProfileRow(rows[0]) : null;
  };

  const getKnowledgeDocument = async (
    documentId: string
  ): Promise<KnowledgeDocumentRecord | null> => {
    const rows = await execute(`select * from knowledge_documents where id = $1 limit 1`, [
      documentId,
    ]);
    return rows[0] ? mapDocumentRow(rows[0]) : null;
  };

  const getKnowledgeIngestionJob = async (
    jobId: string
  ): Promise<KnowledgeIngestionJobRecord | null> => {
    const rows = await execute(`select * from knowledge_ingestion_jobs where id = $1 limit 1`, [
      jobId,
    ]);
    return rows[0] ? mapJobRow(rows[0]) : null;
  };

  return {
    backend: 'floo',
    async ensureReady() {
      for (const statement of BOOTSTRAP_STATEMENTS) {
        await execute(statement);
      }
    },
    async insertChatHistory(input: ChatHistoryInsertInput) {
      const id = randomUUID();
      await execute(
        `insert into diet_chat_history
          (id, room_id, user_id, title, user_message, ai_analysis_report, image_path, summary, diet_report, record_type, created_at)
         values (${placeholders(11)})`,
        [
          id,
          input.roomId,
          input.userId ?? null,
          input.title ?? input.userMessage.slice(0, 60),
          input.userMessage,
          input.aiAnalysisReport,
          input.imagePath ?? null,
          input.summaryText ?? null,
          input.dietReport == null ? null : JSON.stringify(input.dietReport),
          input.recordType ?? 'chat',
          new Date().toISOString(),
        ]
      );
      return { id };
    },
    async updateChatHistoryReply({ chatHistoryId, aiReply }) {
      const rows = await execute(
        `update diet_chat_history set ai_analysis_report = $1 where id = $2 returning id`,
        [aiReply, chatHistoryId]
      );
      if (rows.length === 0) {
        throw new Error(`No rows updated in diet_chat_history for id=${chatHistoryId}`);
      }
    },
    async upsertChatRoom(input: ChatRoomUpsertInput) {
      const nowIso = new Date().toISOString();
      const summaryValue =
        input.summaryIndexEntries !== undefined
          ? JSON.stringify(input.summaryIndexEntries)
          : input.compactSummary !== undefined
            ? JSON.stringify(input.compactSummary)
            : input.summaryArray !== undefined
              ? JSON.stringify(input.summaryArray)
              : null;
      await execute(
        `insert into chat_rooms (room_id, user_id, title, summary, updated_at, last_message_at)
         values (${placeholders(6)})
         on conflict (room_id, user_id) do update set
           title = excluded.title,
           summary = coalesce(excluded.summary, chat_rooms.summary),
           updated_at = excluded.updated_at,
           last_message_at = excluded.last_message_at`,
        [input.threadId, input.userId ?? '', input.title ?? null, summaryValue, nowIso, nowIso]
      );
    },
    async getChatRoomSummary(threadId: string, userId?: string) {
      const rows = await execute(
        `select summary from chat_rooms where room_id = $1 and user_id = $2 limit 1`,
        [threadId, userId ?? '']
      );
      const summary = rows[0]?.summary;
      if (summary == null) return null;
      return typeof summary === 'string' ? safeJsonParse(summary) : summary;
    },
    getUserProfile,
    async updateUserProfile(input: UserProfileUpdateInput) {
      const current = await getUserProfile(input.userId);
      const next: UserProfileRecord = {
        id: input.userId,
        nickname: input.nickname ?? current?.nickname ?? null,
        avatar_url: input.avatarUrl ?? current?.avatar_url ?? null,
        height: input.height ?? current?.height ?? null,
        weight: input.weight ?? current?.weight ?? null,
        age: input.age ?? current?.age ?? null,
        gender: input.gender ?? current?.gender ?? null,
        taboo: input.taboo ?? current?.taboo ?? [],
        disease: input.disease ?? current?.disease ?? [],
      };
      await execute(
        `insert into users (id, nickname, avatar_url, height, weight, age, gender, taboo, disease, updated_at)
         values (${placeholders(10)})
         on conflict (id) do update set
           nickname = excluded.nickname,
           avatar_url = excluded.avatar_url,
           height = excluded.height,
           weight = excluded.weight,
           age = excluded.age,
           gender = excluded.gender,
           taboo = excluded.taboo,
           disease = excluded.disease,
           updated_at = excluded.updated_at`,
        [
          next.id,
          next.nickname,
          next.avatar_url,
          next.height,
          next.weight,
          next.age,
          next.gender,
          JSON.stringify(next.taboo),
          JSON.stringify(next.disease),
          new Date().toISOString(),
        ]
      );
      return next;
    },
    async getChatHistory(input: ChatHistoryQuery) {
      const conditions = ['room_id = $1'];
      const values: unknown[] = [input.roomId];
      const addCondition = (build: (placeholder: string) => string, value: unknown) => {
        values.push(value);
        conditions.push(build(`$${values.length}`));
      };
      if (input.recordType && input.recordType !== 'all') {
        addCondition((p) => `record_type = ${p}`, input.recordType);
      }
      if (input.chatHistoryIds && input.chatHistoryIds.length > 0) {
        const start = values.length + 1;
        values.push(...input.chatHistoryIds);
        conditions.push(`id in (${placeholders(input.chatHistoryIds.length, start)})`);
      }
      if (input.dateFrom) addCondition((p) => `created_at >= ${p}`, input.dateFrom);
      if (input.dateTo) addCondition((p) => `created_at <= ${p}`, input.dateTo);
      values.push(input.limit ?? 8);

      const rows = await execute(
        `select id, created_at, title, user_message, ai_analysis_report, summary, diet_report, record_type
         from diet_chat_history
         where ${conditions.join(' and ')}
         order by created_at desc
         limit $${values.length}`,
        values
      );
      return rows
        .map((row) => ({
          id: String(row.id),
          created_at: String(row.created_at),
          title: row.title == null ? null : String(row.title),
          user_message: row.user_message == null ? null : String(row.user_message),
          ai_analysis_report:
            row.ai_analysis_report == null ? null : String(row.ai_analysis_report),
          summary: row.summary == null ? null : String(row.summary),
          diet_report:
            typeof row.diet_report === 'string'
              ? safeJsonParse(row.diet_report)
              : (row.diet_report ?? null),
          record_type: row.record_type == null ? null : String(row.record_type),
        }))
        .reverse();
    },
    async listKnowledgeDocuments() {
      const rows = await execute(`select * from knowledge_documents order by created_at desc`);
      return rows.map(mapDocumentRow);
    },
    getKnowledgeDocument,
    async findKnowledgeDocumentByHash(fileHash: string) {
      const rows = await execute(
        `select * from knowledge_documents where file_hash = $1 limit 1`,
        [fileHash]
      );
      return rows[0] ? mapDocumentRow(rows[0]) : null;
    },
    async createKnowledgeDocument(record: KnowledgeDocumentRecord) {
      await execute(
        `insert into knowledge_documents
          (id, title, source_type, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_path, uploaded_by, uploader_role, tags, status, created_at, updated_at, parsed_md_path, parse_method, parsed_char_count, embedding_model, error_message)
         values (${placeholders(20)})`,
        [record.id, ...documentParams(record)]
      );
      return record;
    },
    async updateKnowledgeDocument(documentId: string, patch: Partial<KnowledgeDocumentRecord>) {
      const current = await getKnowledgeDocument(documentId);
      if (!current) throw new Error(`Document not found: ${documentId}`);
      const next: KnowledgeDocumentRecord = { ...current, ...patch };
      await execute(
        `update knowledge_documents set
           title = $1, source_type = $2, file_name = $3, file_ext = $4, mime_type = $5,
           file_size_bytes = $6, file_hash = $7, storage_path = $8, uploaded_by = $9,
           uploader_role = $10, tags = $11, status = $12, created_at = $13, updated_at = $14,
           parsed_md_path = $15, parse_method = $16, parsed_char_count = $17,
           embedding_model = $18, error_message = $19
         where id = $20`,
        [...documentParams(next), documentId]
      );
      return next;
    },
    async deleteKnowledgeDocument(documentId: string) {
      await execute(`delete from knowledge_documents where id = $1`, [documentId]);
    },
    async createKnowledgeIngestionJob(record: KnowledgeIngestionJobRecord) {
      await execute(
        `insert into knowledge_ingestion_jobs
          (id, document_id, status, extractor, parse_method, parsed_md_path, extracted_char_count, extracted_text_excerpt, error_message, started_at, finished_at, created_at, updated_at)
         values (${placeholders(13)})`,
        [record.id, ...jobParams(record)]
      );
      return record;
    },
    async updateKnowledgeIngestionJob(jobId: string, patch: Partial<KnowledgeIngestionJobRecord>) {
      const current = await getKnowledgeIngestionJob(jobId);
      if (!current) throw new Error(`Knowledge ingestion job not found: ${jobId}`);
      const next: KnowledgeIngestionJobRecord = { ...current, ...patch };
      await execute(
        `update knowledge_ingestion_jobs set
           document_id = $1, status = $2, extractor = $3, parse_method = $4,
           parsed_md_path = $5, extracted_char_count = $6, extracted_text_excerpt = $7,
           error_message = $8, started_at = $9, finished_at = $10, created_at = $11,
           updated_at = $12
         where id = $13`,
        [...jobParams(next), jobId]
      );
      return next;
    },
    getKnowledgeIngestionJob,
  };
};

export const createFlooStorageForTest = createFlooStorage;
