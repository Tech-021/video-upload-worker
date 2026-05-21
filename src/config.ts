import "dotenv/config";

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
  ffmpegPath: process.env.FFMPEG_PATH?.trim() || "ffmpeg",
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 10000),
};
