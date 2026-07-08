import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { cleanupTempDir, createJobTempDir, downloadToFile } from "./files.js";
import { addComplianceOverlay } from "./overlay.js";
import { uploadFinalVideo } from "./upload.js";
import {
  getBrokerProfile,
  getNextPendingJob,
  getNextRecoverableFfmpegJob,
  markJobCompleted,
  markJobFailed,
  markJobProcessing,
  type VideoOverlayJob,
} from "./supabase.js";

const MAX_STORED_ERROR_LENGTH = 12000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatDuration(startedAt: number) {
  return `${Date.now() - startedAt}ms`;
}

async function getFileSize(filePath: string) {
  const file = await stat(filePath).catch(() => null);
  return file?.size ?? 0;
}

function logJob(jobId: string, message: string, details?: Record<string, unknown>) {
  if (details) {
    console.log(`[video-job:${jobId}] ${message}`, details);
    return;
  }

  console.log(`[video-job:${jobId}] ${message}`);
}

function warnJob(jobId: string, message: string, details?: Record<string, unknown>) {
  if (details) {
    console.warn(`[video-job:${jobId}] ${message}`, details);
    return;
  }

  console.warn(`[video-job:${jobId}] ${message}`);
}

function limitStoredErrorMessage(message: string) {
  if (message.length <= MAX_STORED_ERROR_LENGTH) {
    return message;
  }

  return `<truncated ${message.length - MAX_STORED_ERROR_LENGTH} chars>\n${message.slice(-MAX_STORED_ERROR_LENGTH)}`;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    const execError = error as Error & { stderr?: string; stdout?: string };
    const stderr = execError.stderr?.trim();
    const stdout = execError.stdout?.trim();

    if (stderr) {
      return `${execError.message}\nffmpeg stderr:\n${stderr}`;
    }

    if (stdout) {
      return `${execError.message}\nffmpeg stdout:\n${stdout}`;
    }

    return execError.message;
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

async function renderOverlay(params: {
  jobId: string;
  inputPath: string;
  outputPath: string;
  broker: Awaited<ReturnType<typeof getBrokerProfile>>;
  logoPath: string | null;
}) {
  const startedAt = Date.now();

  try {
    logJob(params.jobId, "Starting ffmpeg overlay render", {
      withLogo: Boolean(params.logoPath),
    });
    await addComplianceOverlay(params);
    logJob(params.jobId, "Finished ffmpeg overlay render", {
      duration: formatDuration(startedAt),
      outputBytes: await getFileSize(params.outputPath),
      withLogo: Boolean(params.logoPath),
    });
  } catch (error) {
    if (!params.logoPath) {
      throw error;
    }

    const firstError = getErrorMessage(error);
    warnJob(params.jobId, "ffmpeg failed with logo; retrying without logo", {
      error: firstError,
    });
    await rm(params.outputPath, { force: true });

    try {
      const retryStartedAt = Date.now();
      await addComplianceOverlay({
        ...params,
        logoPath: null,
      });
      logJob(params.jobId, "Finished ffmpeg overlay render without logo", {
        duration: formatDuration(retryStartedAt),
        outputBytes: await getFileSize(params.outputPath),
      });
    } catch (retryError) {
      throw new Error(
        `ffmpeg failed with logo and again without logo.\n` +
        `First error:\n${firstError}\n` +
        `Retry error:\n${getErrorMessage(retryError)}`,
      );
    }
  }
}

async function processJob(job: VideoOverlayJob) {
  const jobStartedAt = Date.now();
  logJob(job.id, "Found pending job", {
    brokerId: job.broker_id,
  });
  const claimedJob = await markJobProcessing(job.id);

  if (!claimedJob) {
    warnJob(job.id, "Skipped job because it was already claimed by another worker");
    return;
  }

  job = claimedJob;
  logJob(job.id, "Marked job as processing");

  const tempDir = await createJobTempDir(job.id);
  const inputPath = path.join(tempDir, "raw.mp4");
  const outputPath = path.join(tempDir, "branded.mp4");
  const logoPath = path.join(tempDir, "logo");
  logJob(job.id, "Created temporary workspace", { tempDir });

  try {
    logJob(job.id, "Loading broker profile");
    const broker = await getBrokerProfile(job.broker_id);

    const rawDownloadStartedAt = Date.now();
    logJob(job.id, "Downloading raw video");
    await downloadToFile(job.raw_video_url, inputPath);
    logJob(job.id, "Downloaded raw video", {
      duration: formatDuration(rawDownloadStartedAt),
      bytes: await getFileSize(inputPath),
    });

    if (broker.logo_url) {
      const logoDownloadStartedAt = Date.now();
      logJob(job.id, "Downloading broker logo");
      await downloadToFile(broker.logo_url, logoPath);
      logJob(job.id, "Downloaded broker logo", {
        duration: formatDuration(logoDownloadStartedAt),
        bytes: await getFileSize(logoPath),
      });
    } else {
      logJob(job.id, "No broker logo configured; rendering text overlay only");
    }

    await renderOverlay({
      jobId: job.id,
      inputPath,
      outputPath,
      broker,
      logoPath: broker.logo_url ? logoPath : null,
    });

    const uploadStartedAt = Date.now();
    logJob(job.id, "Uploading final video");
    const finalVideoUrl = await uploadFinalVideo({
      filePath: outputPath,
      brokerId: job.broker_id,
      jobId: job.id,
    });
    logJob(job.id, "Uploaded final video", {
      duration: formatDuration(uploadStartedAt),
      outputBytes: await getFileSize(outputPath),
    });

    await markJobCompleted(job.id, finalVideoUrl);
    logJob(job.id, "Marked job as completed", {
      totalDuration: formatDuration(jobStartedAt),
    });
  } catch (error) {
    const message = getErrorMessage(error);
    console.error(`[video-job:${job.id}] Failed video overlay job`, message);
    await markJobFailed(job.id, limitStoredErrorMessage(message));
    logJob(job.id, "Marked job as failed", {
      totalDuration: formatDuration(jobStartedAt),
    });
  } finally {
    await cleanupTempDir(tempDir);
    logJob(job.id, "Cleaned up temporary workspace");
  }
}

async function tick() {
  if (activeJobs.size >= config.maxConcurrentJobs) {
    return;
  }

  const pendingJob = await getNextPendingJob();
  const job = pendingJob || await getNextRecoverableFfmpegJob();

  if (!job) return;

  const activeJob = processJob(job).finally(() => {
    activeJobs.delete(activeJob);
  });

  activeJobs.add(activeJob);
}

const activeJobs = new Set<Promise<void>>();

async function main() {
  console.log("Mortgage video worker started");
  console.log(`Using ffmpeg path: ${config.ffmpegPath}`);
  console.log(`Max concurrent video jobs: ${config.maxConcurrentJobs}`);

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



