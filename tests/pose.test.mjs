import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerformerTracker } from '../src/pose/tracker.ts';
import { GestureRecognizer } from '../src/pose/gesture.ts';
import { joints } from '../src/pose/types.ts';

const width = 640;
const height = 480;
const options = { holdMs: 240, sensitivity: .5 };

function pose({ stance = 'upright', x = .5, scale = 1, side = 'right', hidden = -1 } = {}) {
    const points = Array.from({ length: 33 }, () => ({ x, y: .5, z: 0, visibility: .99 }));
    const crouch = stance === 'valid' || stance === 'squat';
    function place(index, offset, y, z = 0) {
        points[index] = { x: x + offset * scale, y: .90 + (y - .90) * scale, z: z * scale,
            visibility: index === hidden ? .15 : .99 };
    }
    place(joints.nose, 0, crouch ? .35 : .15);
    for (const [label, sign] of [['left', -1], ['right', 1]]) {
        const j = joints[label];
        const shoulderY = crouch ? .45 : .27;
        place(j.shoulder, sign * .073, shoulderY);
        place(j.hip, sign * .055, crouch ? .69 : .52);
        place(j.knee, sign * (crouch ? .13 : .065), crouch ? .70 : .72);
        place(j.ankle, sign * (crouch ? .13 : .07), .90);
        if ((stance === 'valid' || stance === 'reach') && label === side) {
            place(j.elbow, sign * .103, shoulderY + .08, -.03);
            place(j.wrist, sign * .12, shoulderY - .06, -.15);
        } else {
            place(j.elbow, sign * .086, shoulderY + .16);
            place(j.wrist, sign * .076, crouch ? .64 : .59);
        }
    }
    return points;
}

function run(settings = options) {
    const recognizer = new GestureRecognizer();
    const events = [];
    let now = 1000;
    function sample(value, frames, track = 1, step = 50) {
        let result;
        for (let i = 0; i < frames; i++) {
            now += step;
            result = recognizer.update(value, track, width, height, now, settings);
            if (result.trigger) events.push(result.trigger);
        }
        return result;
    }
    return { sample, events };
}

test('held pose fires once and requires an upright release even after a long hold', () => {
    const { sample, events } = run();
    assert.equal(sample(pose(), 14).phase, 'ready');
    assert.equal(sample(pose({ stance: 'valid' }), 95).phase, 'release');
    assert.equal(events.length, 1);
    sample(pose({ stance: 'squat' }), 12);
    sample(pose({ stance: 'valid' }), 16);
    assert.equal(events.length, 1);
    assert.equal(sample(pose(), 14).phase, 'ready');
    sample(pose({ stance: 'valid', side: 'left' }), 17);
    assert.deepEqual(events.map((event) => [event.id, event.side]), [[1, 'right'], [2, 'left']]);
});

test('body-relative thresholds tolerate an off-center performer and distance change', () => {
    for (const [x, scale] of [[.19, .78], [.80, 1.06]]) {
        const { sample, events } = run();
        sample(pose({ x, scale }), 14);
        sample(pose({ x, scale, stance: 'valid' }), 18);
        assert.equal(events.length, 1);
        assert.ok(Math.abs(events[0].feet.x - x) < .01);
    }
});

test('standing reaches, squats without a high arm and uncalibrated poses stay silent', () => {
    const { sample, events } = run();
    sample(pose({ stance: 'valid' }), 30);
    sample(pose(), 14);
    sample(pose({ stance: 'reach' }), 20);
    sample(pose({ stance: 'squat' }), 20);
    assert.equal(events.length, 0);
});

test('diagnostics expose the actual failed gate for a squat without the arms', () => {
    const { sample, events } = run();
    assert.equal(sample(pose(), 1).checks, undefined);
    sample(pose(), 14);
    const { checks } = sample(pose({ stance: 'squat' }), 14);
    assert.equal(checks.feet.passed, true);
    assert.equal(checks.crouch.passed, true);
    assert.equal(checks.arms, false);
    assert.equal(checks.score, null);
    assert.equal(checks.hold.verifiedMs, 0);
    assert.equal(events.length, 0);
});

test('diagnostics hide old measurements during a gap and resume verified hold time', () => {
    const { sample, events } = run({ ...options, holdMs: 500 });
    sample(pose(), 14);
    const holding = sample(pose({ stance: 'valid' }), 8);
    assert.equal(holding.phase, 'hold');
    assert.equal(holding.checks.hold.targetMs, 500);
    assert.ok(holding.checks.hold.verifiedMs > 0);
    const missing = sample(pose({ stance: 'valid', hidden: joints.right.wrist }), 1);
    assert.equal(missing.checks, undefined);
    assert.equal(missing.progress, 0);
    const resumed = sample(pose({ stance: 'valid' }), 1);
    assert.equal(resumed.checks.hold.verifiedMs, holding.checks.hold.verifiedMs);
    assert.equal(events.length, 0);
});

test('missing observations and new track IDs cannot contribute to a hold', () => {
    const { sample, events } = run();
    sample(pose(), 14);
    sample(pose({ stance: 'valid' }), 5);
    sample(pose({ stance: 'valid', hidden: joints.right.wrist }), 8);
    assert.equal(events.length, 0);
    sample(pose({ stance: 'valid' }), 5);
    assert.equal(events.length, 0);
    assert.equal(sample(pose({ stance: 'valid' }), 16, 2).phase, 'acquire');
    assert.equal(events.length, 0);
    sample(pose(), 15, 2);
    sample(pose({ stance: 'valid' }), 18, 2);
    assert.equal(events.length, 1);
});

test('a long sampling gap while holding cannot complete the gesture', () => {
    const { sample, events } = run();
    sample(pose(), 14);
    sample(pose({ stance: 'valid' }), 5);
    assert.equal(sample(pose({ stance: 'valid' }), 1, 1, 950).phase, 'hold');
    assert.equal(events.length, 0);
});

function frame(time, ...poses) {
    return { time, poses, width, height };
}

test('off-center selection keeps the same performer as pose results are reordered', () => {
    const tracker = new PerformerTracker();
    const background = pose({ x: .55, scale: .72 });
    const first = tracker.select(frame(100, background, pose({ x: .35 })), 1);
    assert.equal(first.index, 1);
    for (let i = 1; i < 8; i++) {
        const next = tracker.update(frame(100 + i * 50, pose({ x: .35 - .022 * i }), background));
        assert.equal(next.index, 0);
        assert.equal(next.id, first.id);
    }
    const crouched = tracker.update(frame(520, background, pose({ x: .196, stance: 'valid' })));
    assert.equal(crouched.index, 1);
    assert.equal(crouched.id, first.id);
});

test('crossing tracks suspend selection instead of switching to a bystander', () => {
    const tracker = new PerformerTracker();
    const first = tracker.select(frame(100, pose({ x: .31 })), 0);
    const overlapping = tracker.update(frame(160, pose({ x: .318 }), pose({ x: .326 })));
    assert.equal(overlapping.state, 'ambiguous');
    assert.equal(overlapping.index, null);
    const separated = tracker.update(frame(230, pose({ x: .64 }), pose({ x: .32 })));
    assert.equal(separated.index, 1);
    assert.equal(separated.id, first.id);
    assert.equal(tracker.update(frame(290, pose({ x: .64 }))).state, 'lost');
});

test('automatic acquisition prefers an upright performer over a crouched bystander', () => {
    const tracker = new PerformerTracker();
    const crouched = pose({ x: .5, stance: 'squat' });
    const foreground = pose({ x: .24, scale: .87 });
    assert.equal(tracker.update(frame(100, crouched, foreground)).index, 1);
});
