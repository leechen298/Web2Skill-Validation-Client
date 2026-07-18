import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { EvaluationBoundaryError } from "./errors.js";

export type CandidateLimits = Readonly<{
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}>;

export const DEFAULT_CANDIDATE_LIMITS: CandidateLimits = Object.freeze({
  maxFiles: 96,
  maxFileBytes: 4 * 1024 * 1024,
  maxTotalBytes: 24 * 1024 * 1024,
});

export type SafeCandidate = Readonly<{
  files: ReadonlyMap<string, Uint8Array>;
  fileCount: number;
  totalBytes: number;
}>;

function rejected(): never {
  throw new EvaluationBoundaryError("REJECTED_INPUT");
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function safeRelative(root: string, target: string): string {
  const relative = path.relative(root, target);
  if (relative === "" || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    rejected();
  }
  const normalized = relative.split(path.sep).join("/");
  if (normalized.includes("\\") || normalized.split("/").some((segment) => segment === "" || segment === "..")) {
    rejected();
  }
  return normalized;
}

export async function readCandidateDirectory(
  candidateDirectory: string,
  limits: CandidateLimits = DEFAULT_CANDIDATE_LIMITS,
): Promise<SafeCandidate> {
  if (
    !Number.isSafeInteger(limits.maxFiles) ||
    !Number.isSafeInteger(limits.maxFileBytes) ||
    !Number.isSafeInteger(limits.maxTotalBytes) ||
    limits.maxFiles < 1 ||
    limits.maxFileBytes < 1 ||
    limits.maxTotalBytes < 1
  ) {
    rejected();
  }

  let root: string;
  try {
    const rootStat = await lstat(candidateDirectory);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) rejected();
    root = await realpath(candidateDirectory);
  } catch {
    rejected();
  }

  const files = new Map<string, Uint8Array>();
  let fileCount = 0;
  let totalBytes = 0;
  let entryCount = 0;

  const visit = async (directory: string, depth = 0): Promise<void> => {
    if (depth > 16) rejected();
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      rejected();
    }
    for (const entry of entries) {
      entryCount += 1;
      if (entryCount > limits.maxFiles * 4 + 32) rejected();
      const absolute = path.join(directory, entry.name);
      let entryStat;
      let resolved: string;
      try {
        entryStat = await lstat(absolute);
        if (entryStat.isSymbolicLink()) rejected();
        resolved = await realpath(absolute);
      } catch {
        rejected();
      }
      if (!isInside(root, resolved)) rejected();
      if (entryStat.isDirectory()) {
        await visit(resolved, depth + 1);
        continue;
      }
      if (!entryStat.isFile()) rejected();
      fileCount += 1;
      if (fileCount > limits.maxFiles || entryStat.size > limits.maxFileBytes) rejected();

      let handle;
      try {
        handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
        const openedStat = await handle.stat();
        if (!openedStat.isFile() || openedStat.size > limits.maxFileBytes) rejected();
        const resolvedAgain = await realpath(resolved);
        if (!isInside(root, resolvedAgain) || resolvedAgain !== resolved) rejected();
        const content = await handle.readFile();
        if (content.byteLength !== openedStat.size || content.byteLength > limits.maxFileBytes) rejected();
        totalBytes += content.byteLength;
        if (totalBytes > limits.maxTotalBytes) rejected();
        files.set(safeRelative(root, resolved), content);
      } catch (error) {
        if (error instanceof EvaluationBoundaryError) throw error;
        rejected();
      } finally {
        await handle?.close().catch(() => undefined);
      }
    }
  };

  await visit(root);
  return Object.freeze({ files, fileCount, totalBytes });
}

const PARSEABLE_TEXT_EXTENSION = new Set([".json", ".md", ".mjs", ".js"]);

export function candidateText(candidate: SafeCandidate, relativePath: string): string | undefined {
  if (!PARSEABLE_TEXT_EXTENSION.has(path.posix.extname(relativePath))) return undefined;
  const content = candidate.files.get(relativePath);
  if (content === undefined) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    rejected();
  }
}

export function candidateJson(candidate: SafeCandidate, relativePath: string): unknown | undefined {
  if (!relativePath.endsWith(".json")) return undefined;
  const text = candidateText(candidate, relativePath);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    rejected();
  }
}
