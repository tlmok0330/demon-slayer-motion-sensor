export class VideoSource {
    private stream: MediaStream | null = null;
    private url: string | null = null;
    private generation = 0;

    constructor(private readonly video: HTMLVideoElement) {}

    async camera(): Promise<void> {
        this.stop();
        const generation = this.generation;
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('Camera access needs an HTTPS page or localhost.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
        });
        if (generation !== this.generation) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }
        this.stream = stream;
        this.video.loop = false;
        this.video.srcObject = stream;
        await this.video.play();
    }

    async clip(file: File): Promise<void> {
        this.stop();
        this.url = URL.createObjectURL(file);
        this.video.loop = true;
        this.video.src = this.url;
        await this.video.play();
    }

    stop(): void {
        this.generation++;
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
        this.video.pause();
        this.video.srcObject = null;
        if (this.url) {
            URL.revokeObjectURL(this.url);
            this.video.removeAttribute('src');
            this.video.load();
            this.url = null;
        }
    }
}
