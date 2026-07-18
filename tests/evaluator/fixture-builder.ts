import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const HASH = "a".repeat(64);

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function createPassingCandidate(root: string, candidateCanary?: string): Promise<void> {
  const privateCase = path.join(
    process.cwd(),
    "validation/private/enterprise-procurement-record-search",
  );
  await Promise.all([
    mkdir(path.join(root, "function-core"), { recursive: true }),
    mkdir(path.join(root, "mcp-tool"), { recursive: true }),
  ]);
  const [operation, core, mcp, skill] = await Promise.all([
    readFile(path.join(privateCase, "operation.json"), "utf8"),
    readFile(path.join(privateCase, "function-core/index.mjs"), "utf8"),
    readFile(path.join(privateCase, "mcp-tool/index.mjs"), "utf8"),
    readFile(path.join(privateCase, "SKILL.md"), "utf8"),
  ]);
  await Promise.all([
    writeFile(path.join(root, "function-core/operation.json"), operation, "utf8"),
    writeFile(
      path.join(root, "function-core/index.mjs"),
      `${core}${candidateCanary === undefined ? "" : `\n// ${candidateCanary}\n`}`,
      "utf8",
    ),
    writeFile(path.join(root, "mcp-tool/index.mjs"), mcp, "utf8"),
    writeFile(path.join(root, "SKILL.md"), skill, "utf8"),
  ]);
  await writeJson(path.join(root, "function-core/validation-receipt.json"), {
    schemaVersion: "v0",
    capabilityDraftHash: HASH,
    operationHash: HASH,
  });
  await writeJson(path.join(root, "capability-draft.json"), {
    schemaVersion: "v0",
    status: "ready",
    provenance: [
      { field: "keyword", source: "provided", evidenceRefs: ["e:1"] },
      { field: "scenario", source: "provided", evidenceRefs: ["e:2"] },
      { field: "purchaseType", source: "provided", evidenceRefs: ["e:3"] },
      { field: "serviceProvince", source: "provided", evidenceRefs: ["e:4"] },
      { field: "serviceCity", source: "provided", evidenceRefs: ["e:5"] },
      { field: "ownerUnit", source: "context", evidenceRefs: ["e:6"] },
      { field: "policyCategory", source: "prior_response", evidenceRefs: ["e:7"] },
      { field: "sortBy", source: "constant", evidenceRefs: ["e:8"] },
    ],
    requestChain: [
      {
        evidenceRefs: ["e:9"],
        inputMappings: [{ evidenceRefs: ["e:10"] }],
      },
      {
        evidenceRefs: ["e:11"],
        inputMappings: [{ evidenceRefs: ["e:12"] }],
      },
      {
        evidenceRefs: ["e:13"],
        inputMappings: [{ evidenceRefs: ["e:14"] }],
      },
      {
        evidenceRefs: ["e:15"],
        inputMappings: [{ evidenceRefs: ["e:16"] }],
      },
    ],
    missingEvidence: [],
  });
  await writeJson(path.join(root, "preflight-report.json"), {
    schemaVersion: "v0",
    status: "passed",
    capabilityDraftHash: HASH,
    operationHash: HASH,
    generatedArtifactHashes: { artifact: HASH },
    checks: [{ status: "passed" }],
  });
  await writeJson(path.join(root, "approval-audit.json"), {
    schemaVersion: "v0",
    decision: "approved",
    preflightStatus: "passed",
    artifacts: [{ relativePath: "function-core/index.mjs", sha256: HASH }],
  });
  await writeJson(path.join(root, "live-verification.json"), {
    schemaVersion: "v0",
    status: "passed",
    isError: false,
    inputHash: HASH,
    resultHash: HASH,
  });

  const relativePaths = [
    "function-core/operation.json",
    "function-core/validation-receipt.json",
    "function-core/index.mjs",
    "mcp-tool/index.mjs",
    "SKILL.md",
    "capability-draft.json",
    "preflight-report.json",
    "approval-audit.json",
    "live-verification.json",
  ];
  const files = [];
  for (const relativePath of relativePaths) {
    const content = await readFile(path.join(root, relativePath));
    files.push({
      relativePath,
      sha256: createHash("sha256").update(content).digest("hex"),
      mediaType: relativePath.endsWith(".json") ? "application/json" : "text/plain",
      sanitized: true,
    });
  }
  await writeJson(path.join(root, "export-manifest.json"), {
    schemaVersion: "v0",
    files,
  });
}
