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

function escapeFontFile(value: string) {
  return value.replace(/\\/g, "/").replace(/:/g, "\\:");
}

function wrapText(value: string, maxLineLength: number) {
  const words = value.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;

    if (next.length > maxLineLength && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }

  if (current) {
    lines.push(current);
  }

  return lines.join("\n");
}

function createDrawTextFilter(params: {
  input: string;
  output: string;
  text: string;
  fontSize: number;
  lineSpacing: number;
  x: string;
  y: string;
}) {
  return `[${params.input}]drawtext=${params.text}:fontsize=${params.fontSize}:line_spacing=${params.lineSpacing}:fontcolor=white:x=${params.x}:y=${params.y}[${params.output}]`;
}

export async function addComplianceOverlay(params: {
  inputPath: string;
  outputPath: string;
  broker: BrokerProfile;
  logoPath?: string | null;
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
  const companyLine = `${firmName} | FCA No. ${fcaNumber}`;
  const regulationLine = "Authorised and regulated by the FCA";
  const brokerLine = [brokerName, website].filter(Boolean).join(" | ");
  const fontOption = `fontfile='${escapeFontFile(config.fontFile)}':`;
  const wrappedRiskWarning = wrapText(riskWarning, 38);
  const wrappedCompanyLine = wrapText(companyLine, 34);
  const wrappedBrokerLine = wrapText(brokerLine, 36);
  const riskText = `${fontOption}text='${escapeDrawText(wrappedRiskWarning)}'`;
  const companyText = `${fontOption}text='${escapeDrawText(wrappedCompanyLine)}'`;
  const regulationText = `${fontOption}text='${escapeDrawText(regulationLine)}'`;
  const brokerText = `${fontOption}text='${escapeDrawText(wrappedBrokerLine)}'`;
  const bottomTextX = params.logoPath ? "132" : "42";

  const filters = [
    "[0:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black[scaled]",
    "[scaled]drawbox=x=28:y=56:w=664:h=112:color=black@0.86:t=fill[warning_box]",
    createDrawTextFilter({
      input: "warning_box",
      output: "with_warning",
      text: riskText,
      fontSize: 23,
      lineSpacing: 8,
      x: "48",
      y: "72",
    }),
    "[with_warning]drawbox=x=28:y=h-278:w=664:h=164:color=black@0.86:t=fill[bottom_box]",
    params.logoPath
      ? "[1:v]scale=72:72:force_original_aspect_ratio=decrease,pad=72:72:(ow-iw)/2:(oh-ih)/2:color=white@0.0[logo];[bottom_box][logo]overlay=44:H-242[with_logo]"
      : "[bottom_box]copy[with_logo]",
    createDrawTextFilter({
      input: "with_logo",
      output: "with_company",
      text: companyText,
      fontSize: 21,
      lineSpacing: 7,
      x: bottomTextX,
      y: "h-250",
    }),
    createDrawTextFilter({
      input: "with_company",
      output: "with_regulation",
      text: regulationText,
      fontSize: 19,
      lineSpacing: 6,
      x: bottomTextX,
      y: "h-196",
    }),
    brokerLine
      ? createDrawTextFilter({
          input: "with_regulation",
          output: "final",
          text: brokerText,
          fontSize: 18,
          lineSpacing: 6,
          x: bottomTextX,
          y: "h-153",
        })
      : "[with_regulation]copy[final]",
  ].join(";");

  const args = [
    "-y",
    "-i",
    params.inputPath,
  ];

  if (params.logoPath) {
    args.push("-i", params.logoPath);
  }

  args.push(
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
  );

  await execFileAsync(config.ffmpegPath, args);
}
