import { createHash, timingSafeEqual } from "node:crypto";
import type {
  LiveBug,
  LiveItem,
  LiveProject,
  LiveSeverity,
  LiveState,
  LiveUpdate,
} from "../src/lib/live";

const STATE_KEY = `live:${process.env.VERCEL_ENV}`;
const STATE_TTL_SECONDS = "86400";
const MAX_BODY_BYTES = 512 * 1024;
const MAX_BUGS = 500;
const MAX_TRANSCRIPT = 80;
const REPOSITORY = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.git$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const READ_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=0, s-maxage=1, stale-while-revalidate=4",
  "x-content-type-options": "nosniff",
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length <= maxLength;

const isTime = (value: unknown): value is string =>
  typeof value === "string" && ISO_TIME.test(value) && !Number.isNaN(Date.parse(value));

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isSeverity = (value: unknown): value is LiveSeverity =>
  value === "low" || value === "medium" || value === "high";

const parseProject = (value: unknown): LiveProject | null | undefined => {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !isText(value.name, 120) ||
    typeof value.repository !== "string" ||
    !REPOSITORY.test(value.repository) ||
    !isCount(value.index) ||
    !isCount(value.total) ||
    value.index >= value.total ||
    !isTime(value.startedAt)
  )
    return undefined;
  return {
    name: value.name,
    repository: value.repository,
    index: value.index,
    total: value.total,
    startedAt: value.startedAt,
  };
};

const parseBug = (value: unknown): LiveBug | undefined => {
  if (
    !isRecord(value) ||
    !isTime(value.time) ||
    !isText(value.project, 300) ||
    !isSeverity(value.severity) ||
    !isText(value.location, 300) ||
    !isText(value.title, 300) ||
    !isText(value.evidence, 2000)
  )
    return undefined;
  return {
    time: value.time,
    project: value.project,
    severity: value.severity,
    location: value.location,
    title: value.title,
    evidence: value.evidence,
  };
};

const parseItem = (value: unknown): LiveItem | undefined => {
  if (!isRecord(value) || !isTime(value.time)) return undefined;
  if (value.kind === "thought" && isText(value.text, 4000) && isCount(value.durationMs))
    return { kind: "thought", time: value.time, text: value.text, durationMs: value.durationMs };
  if (value.kind === "message" && isText(value.text, 4000))
    return { kind: "message", time: value.time, text: value.text };
  if (
    value.kind === "tool" &&
    isText(value.tool, 60) &&
    isText(value.input, 1000) &&
    isText(value.output, 4000)
  )
    return {
      kind: "tool",
      time: value.time,
      tool: value.tool,
      input: value.input,
      output: value.output,
    };
  return undefined;
};

const parseList = <Item>(
  value: unknown,
  maxLength: number,
  parse: (entry: unknown) => Item | undefined,
) => {
  if (!Array.isArray(value) || value.length > maxLength) return undefined;
  const items: Item[] = [];
  for (const entry of value) {
    const item = parse(entry);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return items;
};

const parseUpdate = (value: unknown): LiveUpdate | undefined => {
  if (!isRecord(value)) return undefined;
  const project = parseProject(value.project);
  const bugs = parseList(value.bugs, MAX_BUGS, parseBug);
  const transcript = parseList(value.transcript, MAX_TRANSCRIPT, parseItem);
  if (
    project === undefined ||
    bugs === undefined ||
    transcript === undefined ||
    (value.stepStartedAt !== null && !isTime(value.stepStartedAt))
  )
    return undefined;
  return { project, stepStartedAt: value.stepStartedAt, bugs, transcript };
};

const getDigest = (text: string) => createHash("sha256").update(text).digest();

const isAuthorized = (request: Request) => {
  const token = process.env.LIVE_INGEST_TOKEN;
  const header = request.headers.get("authorization");
  if (!token || header === null) return false;
  return timingSafeEqual(getDigest(header), getDigest(`Bearer ${token}`));
};

const runRedis = (token: string | undefined, command: string[]) =>
  fetch(process.env.KV_REST_API_URL ?? "", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(command),
  });

export const GET = async () => {
  const response = await runRedis(process.env.KV_REST_API_READ_ONLY_TOKEN, ["GET", STATE_KEY]);
  if (!response.ok) return new Response(null, { status: 502 });
  const reply: unknown = await response.json();
  const stored = isRecord(reply) ? reply.result : null;
  return new Response(typeof stored === "string" ? stored : "null", { headers: READ_HEADERS });
};

export const POST = async (request: Request) => {
  if (!isAuthorized(request)) return new Response(null, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return new Response(null, { status: 413 });
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const update = await new Response(body).json().then(parseUpdate, () => undefined);
  if (update === undefined) return new Response(null, { status: 400 });
  const state: LiveState = { ...update, receivedAt: new Date().toISOString() };
  const response = await runRedis(process.env.KV_REST_API_TOKEN, [
    "SET",
    STATE_KEY,
    JSON.stringify(state),
    "EX",
    STATE_TTL_SECONDS,
  ]);
  return new Response(null, { status: response.ok ? 204 : 502 });
};
