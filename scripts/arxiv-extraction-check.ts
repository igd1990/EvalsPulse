import { readFile } from "fs/promises";
import path from "path";
import {
  extractScientificSectionsFromHtml,
  gateScientificSections,
  validateHtmlFullText,
} from "../src/lib/kb/arxiv-extract";
import { fetchArxivPaper } from "../src/lib/kb/arxiv-fetch";
import { selectCandidatePassages } from "../src/lib/kb/paper-passages";
import type { ArxivCandidate } from "../src/lib/kb/arxiv-search";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const fixtureDir = path.join(process.cwd(), "test/fixtures/arxiv");

async function loadFixture(name: string): Promise<string> {
  return readFile(path.join(fixtureDir, name), "utf8");
}

function mockCandidate(arxivId: string, abstract: string): ArxivCandidate {
  return {
    arxivId,
    title: "EvidenceFlip",
    abstract,
    authors: ["A Author"],
    publishedAt: new Date("2026-12-01"),
    version: "v1",
    primaryUrl: `https://arxiv.org/abs/${arxivId}`,
    licenseUrl: null,
    sourcePermission: "open",
  };
}

async function offlineChecks() {
  const absHtml = await loadFixture("evidenceflip-abs-2612.06967.html");
  const scientificHtml = await loadFixture("minimal-scientific.html");
  const evidenceHtml = await loadFixture("evidenceflip-html-2612.06967.html");

  assert(
    !validateHtmlFullText(absHtml, "https://arxiv.org/abs/2612.06967"),
    "abstract landing page should be rejected as full text",
  );

  const absParsed = extractScientificSectionsFromHtml(absHtml);
  const absGated = gateScientificSections(absParsed.scientific, absParsed.rejected);
  assert(absGated.length === 0, "abstract page should not yield scientific sections");

  const mini = extractScientificSectionsFromHtml(scientificHtml);
  const miniPaths = mini.scientific.map((section) => section.sectionPath);
  assert(miniPaths.some((path) => /introduction/i.test(path)), "fixture missing Introduction");
  assert(miniPaths.some((path) => /method/i.test(path)), "fixture missing Method");
  assert(miniPaths.some((path) => /results/i.test(path)), "fixture missing Results");

  const liveOnFixture = extractScientificSectionsFromHtml(evidenceHtml);
  const paths = liveOnFixture.scientific.map((section) => section.sectionPath);
  assert(paths.some((p) => /introduction/i.test(p)), "EvidenceFlip HTML missing Introduction");
  assert(
    !paths.some((p) => /submission history/i.test(p)),
    "catalogue section Submission history leaked into scientific sections",
  );

  const payloadFromAbs = {
    arxivId: "2612.06967",
    title: "EvidenceFlip",
    abstract: "Counterfactual evidence audits.",
    authors: [],
    publishedAt: null,
    version: null,
    primaryUrl: "https://arxiv.org/abs/2612.06967",
    pdfUrl: "https://arxiv.org/pdf/2612.06967.pdf",
    htmlUrl: "https://arxiv.org/html/2612.06967",
    fullText: null,
    sections: absGated,
    contentLevel: "abstract_only" as const,
    extractionQuality: "high" as const,
    extractionNotes: "redirected to abs",
    licenseUrl: null,
    sourcePermission: "open" as const,
    fetchResult: "abstract" as const,
  };
  const selection = selectCandidatePassages(
    mockCandidate("2612.06967", payloadFromAbs.abstract),
    payloadFromAbs,
  );
  assert(selection.fetchResult !== "html", "redirected abstract page must not be labeled html");
  assert(
    !selection.selectedSections.some((section) => /submission history|access paper/i.test(section)),
    "selected passages include catalogue sections",
  );
  assert(
    selection.selectedSections.every((section) => section === "abstract"),
    "failed full-text fetch should surface abstract only",
  );
}

async function liveEvidenceFlipCheck() {
  const payload = await fetchArxivPaper("2612.06967", { preferFullText: true });
  const selection = selectCandidatePassages(
    mockCandidate("2612.06967", payload.abstract),
    payload,
  );
  assert(payload.fetchResult === "html" || payload.fetchResult === "pdf", "live fetch should return html or pdf");
  const paperSections = selection.selectedSections.filter((section) => section !== "abstract");
  assert(paperSections.length > 0, "live selection has only the abstract");
  assert(
    paperSections.every((section) => payload.blocks?.some((block) => section.startsWith(block.sectionPath))),
    `live passages come from outside the paper's sections: ${selection.selectedSections.join(", ")}`,
  );
  assert(
    !selection.selectedSections.some((section) => /submission history|access paper/i.test(section)),
    "live selection still contains catalogue sections",
  );
  console.log(
    `  [live] 2612.06967 fetchResult=${payload.fetchResult} status=${payload.extractionTrace?.status} sections=${selection.selectedSections.join(", ")}`,
  );
}

async function main() {
  await offlineChecks();
  console.log("  [ok] offline arxiv extraction fixtures");
  await liveEvidenceFlipCheck();
  console.log("arxiv extraction check passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});