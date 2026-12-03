export class EffectAudio {
    private context: AudioContext | null = null;

    constructor(public enabled = true) {}

    async unlock(): Promise<void> {
        if (!this.enabled) return;
        try {
            this.context ??= new AudioContext();
            if (this.context.state === 'suspended') await this.context.resume();
        } catch (error) {
            console.info('Audio is unavailable', error);
        }
    }

    play(): void {
        const ctx = this.context;
        if (!this.enabled || ctx?.state !== 'running') return;
        const t = ctx.currentTime + 0.012;
        const master = ctx.createGain();
        master.gain.value = 0.48;
        master.connect(ctx.destination);
        function tone(from: number, to: number, start: number, duration: number, level: number, shape: OscillatorType) {
            if (!ctx) return;
            const oscillator = ctx.createOscillator();
            const envelope = ctx.createGain();
            oscillator.type = shape;
            oscillator.frequency.setValueAtTime(from, start);
            oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
            envelope.gain.setValueAtTime(0.0001, start);
            envelope.gain.exponentialRampToValueAtTime(level, start + 0.035);
            envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
            oscillator.connect(envelope).connect(master);
            oscillator.start(start);
            oscillator.stop(start + duration);
        }
        tone(112, 37, t + .085, .58, .34, 'sine');
        tone(210, 395, t + .018, .175, .095, 'triangle');
        tone(1100, 860, t + .16, .46, .037, 'sine');
        tone(1710, 1370, t + .19, .65, .022, 'sine');
        const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.2), ctx.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        const noise = ctx.createBufferSource();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        noise.buffer = buffer;
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(500, t);
        filter.frequency.exponentialRampToValueAtTime(2350, t + 0.14);
        gain.gain.setValueAtTime(0.002, t);
        gain.gain.linearRampToValueAtTime(0.18, t + 0.105);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        noise.connect(filter).connect(gain).connect(master);
        noise.start(t);
        window.setTimeout(() => master.disconnect(), 1000);
    }
}
