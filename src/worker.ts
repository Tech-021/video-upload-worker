import path from "node:path";
import { config } from "./config.js";
import { cleanupTempDir, createJobTempDir, downloadToFile } from "./files.js";
import { addComplianceOverlay } from "./overlay.js";
import { uploadFinalVideo } from "./upload.js";
import {
  getBrokerProfile,
  getNextPendingJob,
  markJobCompleted,
  markJobFailed,
  markJobProcessing,
  type VideoOverlayJob,
} from "./supabase.js";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const message = record.message || record.error || record.details || record.code;

    if (typeof message === "string" && message.trim()) {
      return message;
    }

    try {
      return JSON.stringify(error);
    } catch {
      return "Unknown object worker error";
    }
  }

  return String(error || "Unknown worker error");
}

async function processJob(job: VideoOverlayJob) {
  console.log(`Processing video overlay job ${job.id}`);
  await markJobProcessing(job.id);

  const tempDir = await createJobTempDir(job.id);
  const inputPath = path.join(tempDir, "raw.mp4");
  const outputPath = path.join(tempDir, "branded.mp4");
  const logoPath = path.join(tempDir, "logo");

  try {
    const broker = await getBrokerProfile(job.broker_id);
    await downloadToFile(job.raw_video_url, inputPath);

    if (broker.logo_url) {
      await downloadToFile(broker.logo_url, logoPath);
    }

    await addComplianceOverlay({
      inputPath,
      outputPath,
      broker,
      logoPath: broker.logo_url ? logoPath : null,
    });

    const finalVideoUrl = await uploadFinalVideo({
      filePath: outputPath,
      brokerId: job.broker_id,
      jobId: job.id,
    });

    await markJobCompleted(job.id, finalVideoUrl);
    console.log(`Completed video overlay job ${job.id}`);
  } catch (error) {
    const message = getErrorMessage(error);
    console.error(`Failed video overlay job ${job.id}:`, message);
    await markJobFailed(job.id, message);
  } finally {
    await cleanupTempDir(tempDir);
  }
}

async function tick() {
  const job = await getNextPendingJob();

  if (!job) return;

  await processJob(job);
}

async function main() {
  console.log("Mortgage video worker started");

  while (true) {
    try {
      await tick();
    } catch (error) {
      console.error("Worker tick failed:", getErrorMessage(error));
    }

    await sleep(config.pollIntervalMs);
  }
}

void main();

