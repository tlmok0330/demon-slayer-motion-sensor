# Demon Slayer Motion Sensor

A browser-based pose tracker that triggers a canvas effect and optional sound when a selected performer holds the target stance. Camera and video frames are processed on the device.

[Live demo](https://tlmok0330.github.io/demon-slayer-motion-sensor/)

## Try it

1. Click **Start camera**, then **Start tracking**. Keep your hands and feet in frame. You can also load a local video.
2. Stand upright with your arms relaxed to calibrate. Widen your stance, bend your knees, extend one hand forward, and keep the other near your waist. Hold briefly to trigger the effect.
3. Stand upright again to reset. Use **Show landmarks** and **Pose checks** to see why a pose does or does not trigger. With two people in frame, select a performer to track.

**Preview effect** demonstrates the animation without a camera.

## Run locally

Use Node.js 22.18 or later.

```sh
npm ci
npm run dev
```

Run `npm test` for the pose tests and `npm run build` to generate `dist/`. The GitHub Actions workflow runs both before publishing to Pages.

## How it works

- **Performer tracking.** MediaPipe estimates landmarks. The tracker uses torso position and size to keep the selected performer across frames. It pauses recognition when two candidates are too close to distinguish. [Tracker](src/pose/tracker.ts)
- **Gesture recognition.** The app normalizes joint distances by the performer’s calibrated torso length. The feet, crouch, arms, and weighted score must pass before a timed hold begins. After a trigger, the performer must return upright before the effect can fire again. [Recognizer](src/pose/gesture.ts)
- **Effect placement.** The trigger captures the pose once. The renderer projects that frame’s foot positions onto the preview and anchors the effect between them. [Renderer](src/studio/effects.ts)
- **Model comparison.** **Compare** runs Lite and Full on the same recorded frames and reports p50 and p95 inference time, plus the number of frames with usable landmarks. [Benchmark](src/pose/benchmark.ts)

The tests cover repeated triggers, missing observations, near misses, and performer selection. [Pose tests](tests/pose.test.mjs)

[MediaPipe model attribution](public/THIRD-PARTY-NOTICES.md)
