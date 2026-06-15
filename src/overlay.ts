import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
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

function tailText(value: string, maxLength = 12000) {
  if (value.length <= maxLength) {
    return value;
  }

  return `<truncated ${value.length - maxLength} chars>\n${value.slice(-maxLength)}`;
}

function isMissingExecutableError(error: unknown) {
  return Boolean(
    error &&
    typeof error === "object" &&
    (error as { code?: string }).code === "ENOENT",
  );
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

async function assertOutputVideo(outputPath: string) {
  const output = await stat(outputPath).catch(() => null);

  if (!output || output.size === 0) {
    throw new Error(`ffmpeg finished but did not create a usable output video at ${outputPath}`);
  }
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
  const wrappedRiskWarning = wrapText(riskWarning, 54);
  const wrappedCompanyLine = wrapText(companyLine, 34);
  const wrappedBrokerLine = wrapText(brokerLine, 36);
  const riskText = `${fontOption}text='${escapeDrawText(wrappedRiskWarning)}'`;
  const companyText = `${fontOption}text='${escapeDrawText(wrappedCompanyLine)}'`;
  const regulationText = `${fontOption}text='${escapeDrawText(regulationLine)}'`;
  const brokerText = `${fontOption}text='${escapeDrawText(wrappedBrokerLine)}'`;
  const bottomTextX = params.logoPath ? "132" : "42";

  const filters = [
    "[0:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black[scaled]",
    "[scaled]drawbox=x=0:y=0:w=iw:h=116:color=black@0.74:t=fill[warning_band]",
    "[warning_band]drawbox=x=0:y=115:w=iw:h=1:color=white@0.22:t=fill[warning_rule]",
    createDrawTextFilter({
      input: "warning_rule",
      output: "with_warning",
      text: riskText,
      fontSize: 24,
      lineSpacing: 7,
      x: "(w-text_w)/2",
      y: "34",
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
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    params.outputPath,
  );

  try {
    await execFileAsync(config.ffmpegPath, args, {
      maxBuffer: 1024 * 1024 * 20,
    });
    await assertOutputVideo(params.outputPath);
  } catch (error) {
    const execError = error as {
      message: string;
      code?: string;
      stderr?: string;
      stdout?: string;
    };

    const stderr = tailText(execError.stderr?.toString() || "<no stderr>");
    const stdout = tailText(execError.stdout?.toString() || "<no stdout>");
    const missingExecutableHint = isMissingExecutableError(error)
      ? "ffmpeg executable was not found. Install ffmpeg on the worker host or set FFMPEG_PATH to the absolute ffmpeg binary path.\n"
      : "";

    throw new Error(
      `ffmpeg failed at path ${config.ffmpegPath}\n` +
      missingExecutableHint +
      `args: ${args.join(" ")}\n` +
      `message: ${execError.message}\n` +
      `stderr: ${stderr}\n` +
      `stdout: ${stdout}`,
    );
  }
}
