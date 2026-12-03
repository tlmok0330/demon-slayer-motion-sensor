import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import simdLoader from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import simdBinary from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
import plainLoader from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url';
import plainBinary from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url';
import type { Pose } from './types.ts';

export type ModelSize = 'lite' | 'full';
export type Delegate = 'CPU' | 'GPU';

export interface ModelConfig {
    size: ModelSize;
    engine: Delegate;
    people: number;
}

export class PoseModel {
    private clock = -Infinity;

    private constructor(private readonly landmarker: PoseLandmarker, readonly delegate: Delegate) {}

    static async open(config: ModelConfig): Promise<PoseModel> {
        const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
        const simd = await FilesetResolver.isSimdSupported();
        const files = {
            wasmLoaderPath: simd ? simdLoader : plainLoader,
            wasmBinaryPath: simd ? simdBinary : plainBinary,
        };
        const landmarker = await PoseLandmarker.createFromOptions(files, {
            baseOptions: {
                modelAssetPath: import.meta.env.BASE_URL + 'models/pose_landmarker_' + config.size + '.task',
                delegate: config.engine,
            },
            runningMode: 'VIDEO',
            numPoses: config.people,
            minPoseDetectionConfidence: 0.50,
            minPosePresenceConfidence: 0.50,
            minTrackingConfidence: 0.50,
            outputSegmentationMasks: false,
        });
        return new PoseModel(landmarker, config.engine);
    }

    detect(frame: HTMLVideoElement | ImageBitmap, now: number): readonly Pose[] {
        this.clock = Math.max(this.clock + 1, now);
        return this.landmarker.detectForVideo(frame, this.clock).landmarks;
    }

    close(): void {
        this.landmarker.close();
    }
}
