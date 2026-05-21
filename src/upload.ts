import { readFile } from "node:fs/promises";
import { config } from "./config.js";

type UploadResponse = {
  success?: boolean;
  url?: string;
  error?: string;
};

export async function uploadFinalVideo(params: {
  filePath: string;
  brokerId: string;
  jobId: string;
}) {
  const body = await readFile(params.filePath);

  const response = await fetch(config.nextAppUploadUrl, {
    method: "POST",
    headers: {
      "Content-Type": "video/mp4",
      "x-worker-secret": config.workerUploadSecret,
      "x-broker-id": params.brokerId,
      "x-job-id": params.jobId,
    },
    body,
  });

  const data = (await response.json().catch(() => ({}))) as UploadResponse;

  if (!response.ok || !data.url) {
    throw new Error(data.error || "Unable to upload final video through app API");
  }

  return data.url;
}
