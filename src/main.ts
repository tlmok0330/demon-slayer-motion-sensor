import './style.css';
import { compareModels, percentile } from './pose/benchmark.ts';
import type { BenchmarkResult } from './pose/benchmark.ts';
import { GestureRecognizer, MIN_HOLD_OBSERVATIONS } from './pose/gesture.ts';
import type { GestureStatus } from './pose/gesture.ts';
import { PoseModel } from './pose/model.ts';
import type { Delegate, ModelConfig, ModelSize } from './pose/model.ts';
import { describe, PerformerTracker } from './pose/tracker.ts';
import type { Selection } from './pose/tracker.ts';
import type { PoseFrame, Trigger } from './pose/types.ts';
import { EffectAudio } from './studio/audio.ts';
import { previewTrigger } from './studio/effects.ts';
import { VideoSource } from './studio/source.ts';
import { Stage } from './studio/stage.ts';

function element<T extends HTMLElement = HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

const video = element<HTMLVideoElement>('video');
const canvas = element<HTMLCanvasElement>('overlay');
const camera = element<HTMLButtonElement>('camera');
const tracking = element<HTMLButtonElement>('tracking');
const restart = element<HTMLButtonElement>('restart');
const compare = element<HTMLButtonElement>('compare');
const resetLock = element<HTMLButtonElement>('reset-lock');
const file = element<HTMLInputElement>('file');
const engine = element<HTMLSelectElement>('engine');
const people = element<HTMLSelectElement>('people');
const hold = element<HTMLInputElement>('hold');
const sensitivity = element<HTMLInputElement>('sensitivity');
const poseChecksPanel = element<HTMLDetailsElement>('pose-checks');
const source = new VideoSource(video);
const stage = new Stage(video, canvas);
const audio = new EffectAudio(false);
const tracker = new PerformerTracker();
let gesture = new GestureRecognizer();

let sourceKind: 'camera' | 'clip' | null = null;
let sourceVersion = 0;
let sourceOpening = false;
let trackingEnabled = false;
let modelVersion = 0;
let modelQueue: Promise<void> = Promise.resolve();
let detector: PoseModel | null = null;
let loadingModel = false;
let benchmark: AbortController | null = null;
let frame: PoseFrame | null = null;
let selection: Selection | null = null;
let gestureStatus: GestureStatus | null = null;
let lastVideoTime = -1;
let lastInference = -Infinity;
let lastMetrics = 0;
let activeUntil = 0;
let count = 0;
let displayedPeople = '';
let rolling: { time: number; duration: number }[] = [];

function config(): ModelConfig {
    return {
        size: document.querySelector<HTMLInputElement>('input[name=model]:checked')!.value as ModelSize,
        engine: engine.value as Delegate,
        people: Number(people.value),
    };
}

function text(id: string, value: string): void {
    const node = element(id);
    if (node.textContent !== value) node.textContent = value;
}

function message(value = ''): void {
    const alert = element('alert');
    alert.hidden = !value;
    text('alert', value);
}

function buttonStates(): void {
    const busy = benchmark !== null;
    const sourceReady = sourceKind !== null && !sourceOpening;
    tracking.textContent = loadingModel ? 'Cancel tracking' : detector ? 'Stop tracking' :
        trackingEnabled ? 'Retry tracking' : 'Start tracking';
    tracking.disabled = !sourceReady || busy;
    restart.disabled = sourceKind !== 'clip' || !sourceReady || busy || loadingModel;
    compare.textContent = busy ? 'Cancel' : 'Compare';
    compare.disabled = !busy && (!sourceReady || loadingModel);
    resetLock.disabled = !detector || busy;
    file.disabled = busy;
    for (const control of [engine, people, ...document.querySelectorAll<HTMLInputElement>('input[name=model]')]) {
        control.disabled = busy;
    }
}

function resetTracking(): void {
    tracker.reset();
    gesture.reset();
    frame = null;
    selection = null;
    gestureStatus = null;
    rolling = [];
    lastVideoTime = -1;
    lastInference = -Infinity;
    paintPeople();
}

function dropModel(): void {
    modelVersion++;
    loadingModel = false;
    detector?.close();
    detector = null;
}

function loadModel(): Promise<void> {
    dropModel();
    resetTracking();
    const version = modelVersion;
    const settings = config();
    const replay = sourceKind === 'clip';
    if (replay) video.pause();
    loadingModel = true;
    buttonStates();
    modelQueue = modelQueue.catch(() => {}).then(async () => {
        if (version !== modelVersion || !sourceKind || !trackingEnabled) return;
        try {
            const model = await PoseModel.open(settings);
            if (version !== modelVersion) {
                model.close();
                return;
            }
            detector = model;
        } catch (error) {
            if (version !== modelVersion) return;
            console.error(error);
            message('Could not load the pose model. Try CPU or reload the page.');
        } finally {
            if (version === modelVersion) {
                loadingModel = false;
                buttonStates();
                if (replay) resumeVideo(sourceVersion);
            }
        }
    });
    return modelQueue;
}

function resumeVideo(version: number): void {
    void video.play().catch((error: unknown) => {
        if (version === sourceVersion) message(explainSourceError(error));
    });
}

function stopTracking(): void {
    trackingEnabled = false;
    dropModel();
    resetTracking();
    if (sourceKind === 'clip' && video.paused) resumeVideo(sourceVersion);
    buttonStates();
}

function stopSource(): void {
    sourceVersion++;
    benchmark?.abort();
    source.stop();
    sourceKind = null;
    sourceOpening = false;
    stopTracking();
    stage.effects.clear();
    activeUntil = 0;
    element('standby').hidden = false;
    element('stage').classList.remove('live');
    camera.textContent = 'Start camera';
}

function explainSourceError(error: unknown): string {
    if (error instanceof DOMException) {
        if (error.name === 'NotAllowedError') return 'Camera permission was denied. Allow camera access in your browser and try again.';
        if (error.name === 'NotFoundError') return 'No camera was found. Connect one or load a video.';
        if (error.name === 'NotReadableError') return 'The camera is busy or unavailable. Close other camera apps and try again.';
        if (error.name === 'NotSupportedError') return 'The browser cannot play this file. Try an MP4 or WebM.';
    }
    return error instanceof Error ? error.message : 'Could not open the video source.';
}

async function startSource(recording?: File): Promise<void> {
    stopSource();
    message();
    const version = sourceVersion;
    sourceKind = recording ? 'clip' : 'camera';
    sourceOpening = true;
    camera.textContent = recording ? 'Stop video' : 'Cancel camera';
    buttonStates();
    try {
        if (recording) await source.clip(recording);
        else await source.camera();
        if (version !== sourceVersion) return;
        sourceOpening = false;
        camera.textContent = recording ? 'Stop video' : 'Stop camera';
        element('standby').hidden = true;
        element('stage').classList.add('live');
        if (video.srcObject instanceof MediaStream) {
            video.srcObject.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
                if (version !== sourceVersion) return;
                stopSource();
                message('Camera disconnected. Start it again or load a video.');
            }, { once: true }));
        }
        paintPeople();
        buttonStates();
    } catch (error) {
        if (version !== sourceVersion) return;
        stopSource();
        message(explainSourceError(error));
    }
}

function fire(event: Trigger, confirmed: boolean): void {
    const now = performance.now();
    stage.effects.fire(event, now);
    audio.play();
    if (confirmed) {
        count++;
        text('activations', String(count));
        activeUntil = now + 720;
    }
}

function paintPeople(): void {
    const candidates = frame?.poses.flatMap((pose, index) => {
        const found = describe(pose, frame!.width, frame!.height, index);
        return found ? [{ index, x: stage.mirror ? 1 - found.center.x : found.center.x }] : [];
    }) ?? [];
    const areas = candidates.map(({ index, x }) => ({
        index, area: x < .36 ? 'left' : x > .64 ? 'right' : 'center',
    }));
    const key = areas.map(({ index, area }) => index + area + (selection?.index === index)).join('/');
    if (key !== displayedPeople) {
        displayedPeople = key;
        const list = element('people-list');
        const focused = document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement) ?
            document.activeElement.dataset.index : null;
        list.replaceChildren(...areas.map(({ index, area }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'person-button';
            button.dataset.index = String(index);
            button.setAttribute('aria-pressed', String(index === selection?.index));
            button.textContent = 'Person ' + (index + 1) + ' · ' + area;
            button.addEventListener('click', () => choose(index));
            return button;
        }));
        if (focused !== null) list.querySelector<HTMLButtonElement>('[data-index="' + focused + '"]')?.focus();
    }
    text('subject-text', selection?.state === 'locked' ? 'Performer locked. Click a person to switch.' :
        selection?.state === 'ambiguous' ? 'People overlap or look equally likely. Select the performer.' :
        selection?.state === 'lost' ? 'Performer lost. Select them when they return.' :
        trackingEnabled ? 'Waiting for a clearly framed person.' : 'Enable tracking to select a performer.');
}

function choose(index: number): void {
    if (!frame || benchmark || performance.now() - frame.time > 600) return;
    selection = tracker.select(frame, index);
    gesture.reset();
    gestureStatus = null;
    paintPeople();
}

function presentBenchmark(results: BenchmarkResult[]): void {
    const table = document.createElement('table');
    table.className = 'comparison';
    const head = table.createTHead().insertRow();
    for (const item of ['Model', 'p50', 'p95', 'Framed']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = item;
        head.append(cell);
    }
    const body = table.createTBody();
    for (const result of results) {
        const row = body.insertRow();
        for (const item of [result.size.toUpperCase() + ' · ' + result.delegate, result.median.toFixed(1) + ' ms',
            result.p95.toFixed(1) + ' ms', result.framed + '/' + result.samples]) row.insertCell().textContent = item;
        row.title = result.detected + ' frames with any pose output';
    }
    element('benchmark-result').replaceChildren(table);
    text('benchmark-status', results[0].samples + ' shared frames at ' + results[0].width + ' × ' + results[0].height +
        '. Framed means a pose has visible shoulders, arms and legs.');
}

async function benchmarkModels(): Promise<void> {
    if (benchmark) {
        benchmark.abort();
        return;
    }
    if (!sourceKind || sourceOpening || loadingModel) return;
    const controller = new AbortController();
    const version = sourceVersion;
    const settings = config();
    benchmark = controller;
    dropModel();
    resetTracking();
    element('benchmark-result').replaceChildren();
    buttonStates();
    try {
        const results = await compareModels(video, settings, controller.signal, (status) => text('benchmark-status', status));
        presentBenchmark(results);
    } catch (error) {
        console.info(error);
        text('benchmark-status', controller.signal.aborted ? 'Comparison cancelled.' : explainSourceError(error));
    } finally {
        benchmark = null;
        buttonStates();
        if (version === sourceVersion && trackingEnabled) await loadModel();
    }
}

function sample(now: number): void {
    if (!detector || document.hidden || video.paused || video.seeking || video.readyState < 2 ||
        video.currentTime === lastVideoTime ||
        now - lastInference < 49) return;
    if (video.currentTime < lastVideoTime) resetTracking();
    lastVideoTime = video.currentTime;
    lastInference = now;
    try {
        const started = performance.now();
        const poses = detector.detect(video, now);
        rolling.push({ time: now, duration: performance.now() - started });
        frame = { poses, width: video.videoWidth, height: video.videoHeight, time: now };
        selection = tracker.update(frame);
        gestureStatus = gesture.update(selection.index === null ? null : poses[selection.index], selection.id,
            frame.width, frame.height, now, { holdMs: Number(hold.value), sensitivity: Number(sensitivity.value) / 100 });
        if (gestureStatus.trigger) fire(gestureStatus.trigger, true);
        paintPeople();
    } catch (error) {
        dropModel();
        resetTracking();
        message('Pose processing stopped. Check the compute setting and retry tracking.');
        console.error(error);
        buttonStates();
    }
}

function paintPoseChecks(hint: string): void {
    if (!poseChecksPanel.open) return;
    const checks = gestureStatus?.checks;
    element('check-table').hidden = !checks;
    element('check-waiting').hidden = !!checks;
    if (!checks) {
        text('check-waiting', hint || 'Start tracking to see pose checks.');
        return;
    }
    const { feet, crouch, arms, score, hold } = checks;
    text('check-feet', feet.passed ? 'Pass' : 'Adjust');
    text('measure-feet', feet.spread.toFixed(2) + '× torso, min ' + feet.minimum.toFixed(2) + '×');
    text('check-crouch', crouch.passed ? 'Pass' : 'Adjust');
    text('measure-crouch', crouch.drop.toFixed(2) + '× torso drop, min ' + crouch.minimum.toFixed(2) + '×');
    text('check-arms', arms ? 'Pass' : 'Adjust');
    text('check-score', score ? (score.value >= score.minimum ? 'Pass' : 'Adjust') : 'Waiting');
    text('measure-score', score ? score.value.toFixed(3) + ' / ' + score.minimum.toFixed(3) + ' cutoff' : 'Requires all three geometry checks');
    const held = hold.verifiedMs >= hold.targetMs && hold.observations >= MIN_HOLD_OBSERVATIONS;
    text('check-hold', held ? 'Pass' : 'Waiting');
    text('measure-hold', Math.round(hold.verifiedMs) + ' / ' + hold.targetMs + ' ms, ' +
        hold.observations + ' samples (min ' + MIN_HOLD_OBSERVATIONS + ')');
}

function paintStatus(now: number): void {
    let phase = 'STANDBY';
    let hint = '';
    if (sourceKind) {
        if (sourceOpening) {
            phase = 'OPENING';
            hint = sourceKind === 'camera' ? 'Allow camera access when your browser asks.' : 'Opening the local recording…';
        } else if (benchmark) {
            phase = 'BENCHMARK';
            hint = 'Measuring both models. Pose triggers are paused.';
        } else if (loadingModel) {
            phase = 'LOADING';
            hint = 'Loading the ' + config().size + ' pose model…';
        } else if (!trackingEnabled) {
            phase = 'PREVIEW';
            hint = 'Keep your whole body in frame, then start tracking.';
        } else if (!detector) {
            phase = 'MODEL ERROR';
            hint = 'Check the compute setting and retry tracking.';
        } else if (now < activeUntil) {
            phase = 'ACTIVATED';
            hint = 'Effect triggered';
        } else if (selection?.state === 'ambiguous' || selection?.state === 'lost') {
            phase = 'SELECT';
            hint = 'Select your performer in the preview or Tracking panel.';
        } else if (selection?.state !== 'locked') {
            phase = 'ACQUIRE';
            hint = 'Step into view with your shoulders, wrists and feet visible.';
        } else if (gestureStatus) {
            phase = { acquire: 'CALIBRATING', ready: 'READY', hold: 'HOLD', release: 'RESET' }[gestureStatus.phase];
            hint = gestureStatus.hint;
        }
    }
    text('phase', phase);
    text('hint', hint);
    element('hint').hidden = !hint;
    element('badge').dataset.phase = phase;
    element('hold-progress').style.width = (100 * (gestureStatus?.progress ?? 0)).toFixed(0) + '%';
    const checks = gestureStatus?.checks;
    text('hold-metric', checks ? Math.round(checks.hold.verifiedMs) + ' ms' : '—');
    paintPoseChecks(gestureStatus?.hint || hint);
    text('source-label', sourceOpening ? 'Opening source…' : sourceKind ?
        (sourceKind === 'clip' ? 'Local replay' : 'Live camera') +
        (detector ? ' · ' + config().size.toUpperCase() + ' / ' + detector.delegate : '') : 'Camera off');
    text('source-size', sourceKind && video.videoWidth ? video.videoWidth + ' × ' + video.videoHeight : '');
    if (now - lastMetrics > 220) {
        rolling = rolling.filter((item) => now - item.time < 1700);
        const duration = rolling.length > 1 ? rolling[rolling.length - 1].time - rolling[0].time : 0;
        text('fps', duration ? ((rolling.length - 1) * 1000 / duration).toFixed(1) : '—');
        text('p95', rolling.length ? percentile(rolling.map((item) => item.duration), .95).toFixed(1) + ' ms' : '—');
        lastMetrics = now;
    }
}

function draw(now: number): void {
    sample(now);
    stage.render(now, frame, selection?.index ?? null, sourceKind !== null && !sourceOpening);
    paintStatus(now);
    requestAnimationFrame(draw);
}

camera.addEventListener('click', () => sourceKind ? stopSource() : void startSource());
tracking.addEventListener('click', () => {
    if (!sourceKind || sourceOpening || benchmark) return;
    message();
    if (detector || loadingModel) {
        stopTracking();
        return;
    }
    if (sourceKind === 'clip') video.currentTime = 0;
    trackingEnabled = true;
    void loadModel();
});
file.addEventListener('change', () => {
    const recording = file.files?.[0];
    if (recording) void startSource(recording);
    file.value = '';
});
restart.addEventListener('click', () => {
    if (restart.disabled) return;
    gesture = new GestureRecognizer();
    resetTracking();
    count = 0;
    text('activations', '0');
    activeUntil = 0;
    stage.effects.clear();
    video.currentTime = 0;
});
element('preview').addEventListener('click', () => {
    void audio.unlock().then(() => fire(previewTrigger(), false));
});
canvas.addEventListener('pointerup', (event) => {
    if (!frame) return;
    const index = stage.pick(event, frame);
    if (index !== null) choose(index);
});
resetLock.addEventListener('click', resetTracking);
compare.addEventListener('click', () => void benchmarkModels());
for (const control of [engine, people, ...document.querySelectorAll<HTMLInputElement>('input[name=model]')]) {
    control.addEventListener('change', () => {
        if (sourceKind && trackingEnabled && !sourceOpening && !benchmark) {
            message();
            void loadModel();
        }
    });
}

const landmarks = element<HTMLInputElement>('landmarks');
const mirror = element<HTMLInputElement>('mirror');
const sound = element<HTMLInputElement>('sound');
const reduced = element<HTMLInputElement>('reduced');
stage.setMirror(mirror.checked);
reduced.checked = stage.reduced;
landmarks.addEventListener('change', () => { stage.showDots = landmarks.checked; });
mirror.addEventListener('change', () => { stage.setMirror(mirror.checked); paintPeople(); });
sound.addEventListener('change', () => { audio.enabled = sound.checked; void audio.unlock(); });
reduced.addEventListener('change', () => { stage.reduced = reduced.checked; });
hold.addEventListener('input', () => { text('hold-value', hold.value + ' ms'); });
sensitivity.addEventListener('input', () => { text('sensitivity-value', sensitivity.value + '%'); });
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        benchmark?.abort();
        resetTracking();
        stage.effects.clear();
        activeUntil = 0;
    }
});
window.addEventListener('pagehide', stopSource);
requestAnimationFrame(draw);
