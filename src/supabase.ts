import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { config } from "./config.js";

export type VideoOverlayJob = {
  id: string;
  broker_id: string;
  raw_video_url: string;
  final_video_url: string | null;
  status: "pending" | "processing" | "completed" | "failed";
  error: string | null;
};

export type BrokerProfile = {
  id: string;
  firm_name: string | null;
  fca_number: string | null;
  first_name: string | null;
  last_name: string | null;
  website_url: string | null;
  logo_url: string | null;
};

export const supabase = createClient(
  config.supabaseUrl,
  config.supabaseServiceRoleKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    realtime: {
      transport: WebSocket as unknown as typeof globalThis.WebSocket,
    },
  },
);

export async function getNextPendingJob() {
  const { data, error } = await supabase
    .from("video_overlay_jobs")
    .select("id, broker_id, raw_video_url, final_video_url, status, error")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<VideoOverlayJob>();

  if (error) throw error;
  return data;
}

export async function getNextRecoverableFfmpegJob() {
  const { data, error } = await supabase
    .from("video_overlay_jobs")
    .select("id, broker_id, raw_video_url, final_video_url, status, error")
    .eq("status", "failed")
    .eq("error", "spawn ffmpeg ENOENT")
    .order("completed_at", { ascending: true })
    .limit(1)
    .maybeSingle<VideoOverlayJob>();

  if (error) throw error;
  return data;
}

const videoOverlayJobFields = "id, broker_id, raw_video_url, final_video_url, status, error";

export async function markJobProcessing(jobId: string) {
  const { data, error } = await supabase
    .from("video_overlay_jobs")
    .update({
      status: "processing",
      started_at: new Date().toISOString(),
      error: null,
    })
    .eq("id", jobId)
    .in("status", ["pending", "failed"])
    .select(videoOverlayJobFields)
    .maybeSingle<VideoOverlayJob>();

  if (error) throw error;
  return data;
}

export async function markJobCompleted(jobId: string, finalVideoUrl: string) {
  const { error } = await supabase
    .from("video_overlay_jobs")
    .update({
      status: "completed",
      final_video_url: finalVideoUrl,
      completed_at: new Date().toISOString(),
      error: null,
    })
    .eq("id", jobId)
    .eq("status", "processing");

  if (error) throw error;
}

export async function markJobFailed(jobId: string, errorMessage: string) {
  const { error } = await supabase
    .from("video_overlay_jobs")
    .update({
      status: "failed",
      error: errorMessage,
      completed_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .eq("status", "processing");

  if (error) throw error;
}

export async function getBrokerProfile(brokerId: string) {
  const { data, error } = await supabase
    .from("brokers")
    .select("id, firm_name, fca_number, first_name, last_name, website_url, logo_url")
    .eq("id", brokerId)
    .single<BrokerProfile>();

  if (error) throw error;
  return data;
}
