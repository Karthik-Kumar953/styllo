import test from "node:test";
import assert from "node:assert/strict";
import { buildCameraConstraints, CAMERA_CONSTRAINTS } from "../../mirror/useCameraStream.js";

test("default constraints still match the original front-camera request", () => {
  assert.deepEqual(buildCameraConstraints(), CAMERA_CONSTRAINTS);
  assert.equal(CAMERA_CONSTRAINTS.video.facingMode, "user");
  assert.equal(CAMERA_CONSTRAINTS.audio, false);
});

test("rear camera request changes only facingMode", () => {
  const rear = buildCameraConstraints("environment");
  assert.equal(rear.video.facingMode, "environment");
  assert.deepEqual(rear.video.width, CAMERA_CONSTRAINTS.video.width);
  assert.equal(rear.audio, false);
});
