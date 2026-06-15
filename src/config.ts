import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { existsSync } from "node:fs";

const envPath = fileURLToPath(new URL("../.env", import.meta.url));
dotenv.config({ path: envPath });

function getDefaultFontFile() {
  if (os.platform() === "win32") {
    return "C:/Windows/Fonts/arial.ttf";
  }

  return "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
}

function getDefaultFfmpegPath() {
  if (os.platform() === "win32") {
    return "ffmpeg.exe";
  }

  const candidates = [
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/opt/homebrew/bin/ffmpeg",
  ];

  return candidates.find((candidate) => existsSync(candidate)) || "ffmpeg";
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export const config = {
  supabaseUrl: requiredEnv("SUPABASE_URL"),
  supabaseServiceRoleKey: requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
  nextAppUploadUrl: requiredEnv("NEXT_APP_UPLOAD_URL"),
  workerUploadSecret: requiredEnv("WORKER_UPLOAD_SECRET"),
  ffmpegPath: process.env.FFMPEG_PATH?.trim() || getDefaultFfmpegPath(),
  fontFile: process.env.VIDEO_FONT_FILE?.trim() || getDefaultFontFile(),
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 10000),
  maxConcurrentJobs: Number(process.env.WORKER_MAX_CONCURRENT_JOBS || 2),
};
