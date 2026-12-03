import { PoseModel } from './model.ts';
import type { Delegate, ModelConfig, ModelSize } from './model.ts';
import { requiredJoints, usable } from './types.ts';

export interface BenchmarkResult {
    size: ModelSize;
    delegate: Delegate;
    samples: number;
    median: number;
    p95: number;
    detected: number;
    framed: number;
    width: number;
    height: number;
}

export function percentile(samples: readonly number[], fraction: number): number {
    const sorted = [...samples].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] : 0;
}

function nextFrame(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason);
            return;
        }
        const handle = requestAnimationFrame(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        });
        function abort() {
            cancelAnimationFrame(handle);
            reject(signal.reason);
        }
        signal.addEventListener('abort', abort, { once: true });
    });
}

export async function compareModels(video: HTMLVideoElement, config: ModelConfig, signal: AbortSignal,
    onProgress: (message: string) => void): Promise<BenchmarkResult[]> {
    const frames: ImageBitmap[] = [];
    const results: BenchmarkResult[] = [];
    const sampleCount = 24;
    const warmup = 4;
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const scale = Math.min(1, 640 / Math.max(sourceWidth, sourceHeight));
    const width = Math.round(sourceWidth * scale);
    const height = Math.round(sourceHeight * scale);
    let lastTime = -Infinity;
    let lastCapture = performance.now();
    try {
        while (frames.length < sampleCount + warmup) {
            await nextFrame(signal);
            const now = performance.now();
            if (now - lastCapture > 5000) throw new Error('The video stopped delivering frames.');
            if (now - lastCapture < 55 || video.currentTime === lastTime) continue;
            lastTime = video.currentTime;
            lastCapture = now;
            frames.push(await createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' }));
            onProgress('Capturing the shared sample · ' + frames.length + '/' + (sampleCount + warmup));
        }
        for (const size of ['lite', 'full'] as const) {
            signal.throwIfAborted();
            onProgress('Loading ' + size + ' for comparison…');
            const model = await PoseModel.open({ ...config, size });
            const timings: number[] = [];
            let detected = 0;
            let framed = 0;
            try {
                for (const [index, image] of frames.entries()) {
                    await nextFrame(signal);
                    const start = performance.now();
                    const poses = model.detect(image, index * 66);
                    const elapsed = performance.now() - start;
                    if (index < warmup) continue;
                    timings.push(elapsed);
                    if (poses.length) detected++;
                    if (poses.some((pose) => requiredJoints.every((joint) => usable(pose[joint])))) framed++;
                }
                results.push({ size, delegate: model.delegate, samples: timings.length, median: percentile(timings, .5),
                    p95: percentile(timings, .95), detected, framed, width, height });
            } finally {
                model.close();
            }
        }
        return results;
    } finally {
        frames.forEach((frame) => frame.close());
    }
}
