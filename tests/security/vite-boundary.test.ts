import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const viteBinary = path.join(repositoryRoot, "node_modules/.bin/vite");
let viteProcess: ChildProcess | undefined;
let origin = "";

async function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("unable to reserve Vite test port"));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForVite(url: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (viteProcess?.exitCode !== null) throw new Error(`Vite exited before readiness (${viteProcess?.exitCode})`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Vite did not become ready: ${String(lastError)}`);
}

describe("Vite development filesystem boundary", () => {
  beforeAll(async () => {
    const port = await reservePort();
    origin = `http://127.0.0.1:${port}`;
    viteProcess = spawn(viteBinary, [
      "--config", "apps/web/vite.config.ts",
      "--host", "127.0.0.1",
      "--port", String(port),
      "--strictPort"
    ], {
      cwd: repositoryRoot,
      env: { ...process.env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    await waitForVite(`${origin}/table`);
  }, 20_000);

  afterAll(() => {
    viteProcess?.kill("SIGTERM");
  });

  it("serves the frontend while rejecting private and non-frontend files via /@fs", async () => {
    const frontendResponse = await fetch(`${origin}/src/main.ts`);
    expect(frontendResponse.status).toBe(200);
    const hmrClientResponse = await fetch(`${origin}/@vite/client`);
    expect(hmrClientResponse.status).toBe(200);

    const protectedFiles = [
      "validation/private/catalog.json",
      "packages/evaluator/src/local-evaluator.ts",
      "apps/server/src/app.ts",
      "package.json"
    ];
    for (const relativePath of protectedFiles) {
      const absolutePath = path.join(repositoryRoot, relativePath);
      const response = await fetch(`${origin}${encodeURI(`/@fs${absolutePath}`)}`);
      expect(response.status, relativePath).not.toBe(200);
      const body = await response.text();
      expect(body, relativePath).not.toContain("internalControlCoverage");
      expect(body, relativePath).not.toContain("enterprise-procurement");
    }
  });
});
