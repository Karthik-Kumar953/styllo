# Mirror Auto capture models

Local assets for Mirror's optional hands-free (Auto) capture. They're loaded only after a shopper turns Auto on; Manual capture never downloads them. All inference runs in the browser, and no frames leave the device.

Fetch and verify them from `client/`:

```powershell
npm run setup:mirror-models
```

The script writes `manifest.json` here with the observed sizes and SHA-256 hashes.

| File | Purpose | Pinned source | Verified against | Licence (review before redistribution) |
|---|---|---|---|---|
| `pose_landmarker_lite.task` | Person + upper-body landmarks | Google Cloud Storage, `mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/` | Size 5,777,746 B; GCS MD5 `BKdd33yBGsehpFIyZt19iA==` | Apache-2.0 (MediaPipe) |
| `face_landmarker.task` | Face landmarks for the optional fidelity check's experimental face-detail restore (IMAGE mode, up to 2 faces so a second face is refused). Fetched only when the shopper presses "Restore face detail" on a result; never part of Auto or One Shot | Google Cloud Storage, `mediapipe-models/face_landmarker/face_landmarker/float16/1/` | Size 3,758,596 B; GCS MD5 `sOcnSQehZEQE/vZrKN1thQ==` | Apache-2.0 (MediaPipe) |
| `yolov8n-fashionpedia-1.onnx` | Apparel detection, 46 Fashionpedia classes; Mirror uses class 0 "shirt, blouse" and class 1 "top, t-shirt, sweatshirt" | Hugging Face `louisJLN/yolo8-fashionpedia` at revision `f98e49e0336097c355473cbb85e8187770820521`, `results/yolov8n-fashionpedia-1.onnx` | Size 12,273,953 B; LFS SHA-256 `6b581af3abe2b4ae97a84cbe9aef5ae37207a68ee966d22b0b8d7969d79e6920` | Repo card says MIT, but it's fine-tuned from Ultralytics YOLOv8 (AGPL-3.0) on Fashionpedia (CC BY 4.0). Not validated on garments held up to a webcam. |
| `mediapipe/*` | MediaPipe Tasks Vision WASM | Copied from `node_modules/@mediapipe/tasks-vision` (same version as the JS) | Copied | Apache-2.0 |
| `ort/*` | ONNX Runtime Web WASM | Copied from `node_modules/onnxruntime-web` 1.31.1 (same build as the JS) | Copied | MIT |

The fidelity check (colour ΔE, pattern heuristic) reuses the pose model above; only face restore needs `face_landmarker.task`. Its alignment thresholds are uncalibrated heuristics, chosen to refuse when unsure, and have not been validated on real photo sets.

To turn Auto off for everyone, build with `VITE_MIRROR_AUTO=false`. The control is then hidden and no model code loads.
