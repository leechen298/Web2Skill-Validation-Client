import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { readCandidateDirectory } from "../../packages/evaluator/src/candidate-reader.js";
import { EvaluationBoundaryError } from "../../packages/evaluator/src/errors.js";

const cleanup: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "w2s-reader-test-"));
  cleanup.push(directory);
  return directory;
}

describe("candidate directory boundary", () => {
  test("accepts regular bounded files", async () => {
    const root = await temporaryDirectory();
    await mkdir(path.join(root, "function-core"));
    await writeFile(path.join(root, "function-core/operation.json"), "{}", "utf8");
    const candidate = await readCandidateDirectory(root);
    expect(candidate.fileCount).toBe(1);
    expect(candidate.totalBytes).toBe(2);
  });

  test("rejects a symlink before reading its target", async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await writeFile(path.join(outside, "private-source.ts"), "private", "utf8");
    await symlink(path.join(outside, "private-source.ts"), path.join(root, "operation.json"));
    await expect(readCandidateDirectory(root)).rejects.toMatchObject<EvaluationBoundaryError>({
      code: "REJECTED_INPUT",
      message: "REJECTED_INPUT",
    });
  });

  test("enforces file count, single-file, and total-size limits", async () => {
    const root = await temporaryDirectory();
    await writeFile(path.join(root, "a.json"), "1234", "utf8");
    await writeFile(path.join(root, "b.json"), "5678", "utf8");
    await expect(
      readCandidateDirectory(root, { maxFiles: 1, maxFileBytes: 10, maxTotalBytes: 20 }),
    ).rejects.toMatchObject({ code: "REJECTED_INPUT" });
    await expect(
      readCandidateDirectory(root, { maxFiles: 2, maxFileBytes: 3, maxTotalBytes: 20 }),
    ).rejects.toMatchObject({ code: "REJECTED_INPUT" });
    await expect(
      readCandidateDirectory(root, { maxFiles: 2, maxFileBytes: 10, maxTotalBytes: 7 }),
    ).rejects.toMatchObject({ code: "REJECTED_INPUT" });
  });

  test("rejects excessive directory nesting", async () => {
    const root = await temporaryDirectory();
    let current = root;
    for (let index = 0; index < 18; index += 1) {
      current = path.join(current, `d${index}`);
      await mkdir(current);
    }
    await writeFile(path.join(current, "operation.json"), "{}", "utf8");
    await expect(readCandidateDirectory(root)).rejects.toMatchObject({ code: "REJECTED_INPUT" });
  });
});
