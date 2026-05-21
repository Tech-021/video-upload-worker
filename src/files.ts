import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

export async function createJobTempDir(jobId: string) {
  const dir = path.join(tmpdir(), "mortgage-video-worker", jobId);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function cleanupTempDir(dir: string) {
  await rm(dir, { recursive: true, force: true });
}

export async function downloadToFile(url: string, outputPath: string) {
  const response = await fetch(url);

  if (!response.ok || !response.body) {
    throw new Error(`Failed to download file: ${response.status} ${response.statusText}`);
  }

  await pipeline(response.body, createWriteStream(outputPath));
}
