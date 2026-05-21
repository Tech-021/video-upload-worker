import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BrokerProfile } from "./supabase.js";
import { config } from "./config.js";

const execFileAsync = promisify(execFile);

function requireText(value: string | null | undefined, label: string) {
  const text = value?.trim();

  if (!text) {
    throw new Error(`Missing broker ${label}; cannot create compliant video overlay`);
  }

  return text;
}

function escapeDrawText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/,/g, "\\,");
}

export async function addComplianceOverlay(params: {
  inputPath: string;
  outputPath: string;
  broker: BrokerProfile;
}) {
  const firmName = requireText(params.broker.firm_name, "firm name");
  const fcaNumber = requireText(params.broker.fca_number, "FCA number");
  const brokerName = [params.broker.first_name, params.broker.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  const website = params.broker.website_url?.trim() || "";

  const riskWarning =
    "Your home may be repossessed if you do not keep up repayments on your mortgage.";
  const companyLine = `${firmName} | Authorised and regulated by the FCA | FCA No. ${fcaNumber}`;
  const brokerLine = [brokerName, website].filter(Boolean).join(" | ");

  const filters = [
    "[0:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black[scaled]",
    `[scaled]drawtext=text='${escapeDrawText(riskWarning)}':fontsize=24:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=12:x=(w-text_w)/2:y=38[with_warning]`,
    `[with_warning]drawtext=text='${escapeDrawText(companyLine)}':fontsize=19:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=10:x=(w-text_w)/2:y=h-110[with_company]`,
    brokerLine
      ? `[with_company]drawtext=text='${escapeDrawText(brokerLine)}':fontsize=17:fontcolor=white@0.92:box=1:boxcolor=black@0.78:boxborderw=8:x=(w-text_w)/2:y=h-66[final]`
      : "[with_company]copy[final]",
  ].join(";");

  await execFileAsync(config.ffmpegPath, [
    "-y",
    "-i",
    params.inputPath,
    "-filter_complex",
    filters,
    "-map",
    "[final]",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "23",
    "-c:a",
    "copy",
    params.outputPath,
  ]);
}
