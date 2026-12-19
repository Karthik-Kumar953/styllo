#!/usr/bin/env node
/**
 * Mirror Auto capture: fetch and verify local model assets.
 *
 *   npm run setup:mirror-models          (from client/)
 *
 * Downloads the models (pose, apparel, and the optional face landmarker used
 * only by the on-demand fidelity check) from pinned sources, verifies them against the
 * publisher's hash, and copies the matching WASM runtimes from node_modules
 * into public/mirror-models/. Re-running skips files that already verify.
 * Nothing here is committed: public/mirror-models/.gitignore ignores the
 * weights and runtimes. Review the licences in README.md before
 * redistributing or using commercially.
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(clientDir, "public", "mirror-models");
const nodeModules = path.join(clientDir, "node_modules");

const MODELS = [
  {
    name: "pose_landmarker_lite.task",
    purpose: "Person + upper-body landmarks (MediaPipe Pose Landmarker Lite, float16, version 1)",
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
    size: 5_777_746,
    md5Base64: "BKdd33yBGsehpFIyZt19iA==", // x-goog-hash published by Google Cloud Storage
    magic: "zip", // .task bundles are zip archives
    license: "Apache-2.0 (MediaPipe)",
  },
  {
    name: "face_landmarker.task",
    purpose: "Face landmarks for the optional fidelity check (MediaPipe Face Landmarker, float16, version 1; loaded only on request)",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    size: 3_758_596,
    md5Base64: "sOcnSQehZEQE/vZrKN1thQ==", // x-goog-hash published by Google Cloud Storage
    magic: "zip",
    license: "Apache-2.0 (MediaPipe)",
  },
  {
    name: "yolov8n-fashionpedia-1.onnx",
    purpose: "Apparel detection (YOLOv8n fine-tuned on Fashionpedia, 46 classes)",
    url: "https://huggingface.co/louisJLN/yolo8-fashionpedia/resolve/f98e49e0336097c355473cbb85e8187770820521/results/yolov8n-fashionpedia-1.onnx",
    revision: "f98e49e0336097c355473cbb85e8187770820521",
    size: 12_273_953,
    sha256: "6b581af3abe2b4ae97a84cbe9aef5ae37207a68ee966d22b0b8d7969d79e6920", // Hugging Face LFS oid
    magic: "onnx",
    license:
      "Repo card: MIT. Base model Ultralytics YOLOv8 is AGPL-3.0; Fashionpedia data is CC BY 4.0. Review before redistribution or commercial use.",
  },
];

const RUNTIMES = [
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.js", "mediapipe/vision_wasm_internal.js"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm", "mediapipe/vision_wasm_internal.wasm"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js", "mediapipe/vision_wasm_nosimd_internal.js"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm", "mediapipe/vision_wasm_nosimd_internal.wasm"],
  ["onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", "ort/ort-wasm-simd-threaded.wasm"],
  ["onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", "ort/ort-wasm-simd-threaded.mjs"],
];

const hash = (algo, buf, enc = "hex") => createHash(algo).update(buf).digest(enc);
const pkgVersion = (name) => {
  const p = path.join(nodeModules, name, "package.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).version : null;
};

function checkMagic(buf, kind) {
  const head = buf.subarray(0, 64).toString("latin1");
  if (/^\s*<(!doctype|html)/i.test(head)) return "an HTML page, not a model";
  if (head.startsWith("version https://git-lfs")) return "a Git LFS pointer, not the model bytes";
  // .task bundles are zip archives; some carry leading padding, so look for
  // the end-of-central-directory record near the end instead of byte 0.
  if (kind === "zip" && buf.subarray(Math.max(0, buf.length - 65_557)).lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) === -1) {
    return "not a .task (zip) bundle";
  }
  if (kind === "onnx" && buf[0] !== 0x08) return "not an ONNX protobuf (unexpected first byte)";
  return null;
}

function verify(model, buf) {
  const problem = checkMagic(buf, model.magic);
  if (problem) throw new Error(`${model.name} is ${problem}.`);
  if (buf.length !== model.size) throw new Error(`${model.name}: expected ${model.size} bytes, got ${buf.length}.`);
  if (model.sha256 && hash("sha256", buf) !== model.sha256) throw new Error(`${model.name}: SHA-256 doesn't match the publisher's.`);
  if (model.md5Base64 && hash("md5", buf, "base64") !== model.md5Base64) throw new Error(`${model.name}: MD5 doesn't match the publisher's.`);
  return hash("sha256", buf);
}

async function fetchModel(model) {
  const dest = path.join(outDir, model.name);
  if (existsSync(dest)) {
    try {
      const sha = verify(model, await readFile(dest));
      console.log(`✓ ${model.name} already present and verified`);
      return sha;
    } catch (err) {
      console.log(`↻ ${model.name} present but invalid (${err.message}); downloading again`);
    }
  }
  console.log(`↓ ${model.name} (${(model.size / 1e6).toFixed(1)} MB) from ${new URL(model.url).host}`);
  const res = await fetch(model.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${model.name}: download failed with HTTP ${res.status}.`);
  const buf = Buffer.from(await res.arrayBuffer());
  const sha = verify(model, buf);
  await writeFile(dest, buf);
  console.log(`✓ ${model.name} verified (sha256 ${sha.slice(0, 16)}…)`);
  return sha;
}

async function main() {
  await mkdir(path.join(outDir, "mediapipe"), { recursive: true });
  await mkdir(path.join(outDir, "ort"), { recursive: true });

  const manifest = { generatedAt: new Date().toISOString(), models: [], runtimes: [] };
  for (const model of MODELS) {
    const sha256 = await fetchModel(model);
    manifest.models.push({
      name: model.name,
      purpose: model.purpose,
      source: model.url,
      revision: model.revision ?? null,
      size: model.size,
      sha256,
      license: model.license,
    });
  }
  for (const [from, to] of RUNTIMES) {
    const src = path.join(nodeModules, from);
    if (!existsSync(src)) throw new Error(`Missing node_modules/${from}. Run npm install in client/ first.`);
    const dest = path.join(outDir, to);
    await copyFile(src, dest);
    manifest.runtimes.push({
      file: to,
      from: `node_modules/${from}`,
      size: (await stat(dest)).size,
      sha256: hash("sha256", await readFile(dest)),
    });
  }
  manifest.packages = {
    "@mediapipe/tasks-vision": pkgVersion("@mediapipe/tasks-vision"),
    "onnxruntime-web": pkgVersion("onnxruntime-web"),
  };
  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log("✓ runtimes copied; manifest written to public/mirror-models/manifest.json");
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  console.error("Auto capture stays unavailable until this succeeds. Manual capture is unaffected.");
  process.exit(1);
});
