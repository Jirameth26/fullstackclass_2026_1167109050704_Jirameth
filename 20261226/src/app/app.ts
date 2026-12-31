import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Calculation } from '../model/calculation';

interface DustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  colorIndex: number;
}

interface BurstSpark {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  decay: number;
}

@Component({
  imports: [FormsModule],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App implements AfterViewInit, OnDestroy {
  @ViewChild('dustCanvas') dustCanvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('doomYtFrame') doomYtFrameRef?: ElementRef<HTMLIFrameElement>;
  @ViewChild('ironmanYtFrame') ironmanYtFrameRef?: ElementRef<HTMLIFrameElement>;
  @ViewChild('bgVideo') bgVideoRef?: ElementRef<HTMLVideoElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly title = signal('angular-fundamental');

  num1: number = 0;
  operator: string = '+';
  num2: number = 0;
  readonly operators = ['+', '-', '*', '/'];

  latestList = signal<Calculation[]>([]);
  displayResult = signal<string>('0');
  copiedVisible = signal<boolean>(false);

  // Audio is always running (user can ONLY mute/unmute, never pause/stop)
  isMuted = signal<boolean>(false);

  // Phase 1: Doctor Doom (2:51) -> Phase 2: Iron Man (Back in Black)
  // audioPhase switches first; visual phase drops at 5.55s right on the AC/DC guitar riff!
  audioPhase = signal<'doom' | 'ironman'>('doom');
  phase = signal<'doom' | 'ironman'>('doom');
  isTransforming = signal<boolean>(false);
  repulsorPulse = signal<number[]>([]);
  songProgress = signal<number>(0);
  currentTimeSec = signal<number>(0);
  durationSec = signal<number>(171);
  easterEgg = signal<string | null>(null);

  readonly doomYoutubeUrl: SafeResourceUrl =
    this.sanitizer.bypassSecurityTrustResourceUrl(
      'https://www.youtube.com/embed/-j5BEmMk7Ro?autoplay=1&controls=0&enablejsapi=1'
    );

  readonly ironmanYoutubeUrl: SafeResourceUrl =
    this.sanitizer.bypassSecurityTrustResourceUrl(
      'https://www.youtube.com/embed/pAgnJDJN4VA?autoplay=0&loop=1&playlist=pAgnJDJN4VA&controls=0&enablejsapi=1'
    );

  private nextId = 1;
  private lastNumericResult = 0;
  private countFrameId: number | null = null;
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
  private transformTimer: ReturnType<typeof setTimeout> | null = null;
  private revealFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private crossfadeTimer: ReturnType<typeof setInterval> | null = null;
  private ytHandshakeTimer: ReturnType<typeof setInterval> | null = null;
  private ytDuration = 171;
  private ironmanDuration = 255;
  private isSeeking = false;
  private doomListeningConfirmed = false;
  private ironmanListeningConfirmed = false;

  // Ambient dust / Stark spark canvas engine
  private ctx: CanvasRenderingContext2D | null = null;
  private dust: DustParticle[] = [];
  private burstSparks: BurstSpark[] = [];
  private dustLoopId: number | null = null;
  private mouseX = -9999;
  private mouseY = -9999;

  private readonly doomPalette = ['#3ddc84', '#1eff00', '#adffc2', '#5f875a'];
  private readonly ironmanPalette = ['#00d4ff', '#70e8ff', '#ffd60a', '#ff453a'];

  private readonly handleResize = () => this.initDustCanvas();
  private readonly handleMouseMove = (e: MouseEvent) => {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
  };
  private readonly handleMouseLeave = () => {
    this.mouseX = -9999;
    this.mouseY = -9999;
  };

  private readonly handleWindowMessage = (event: MessageEvent) => {
    if (
      typeof event.origin !== 'string' ||
      (!event.origin.includes('youtube.com') &&
        !event.origin.includes('youtube-nocookie.com'))
    ) {
      return;
    }

    const doomWin = this.doomYtFrameRef?.nativeElement?.contentWindow;
    const ironmanWin = this.ironmanYtFrameRef?.nativeElement?.contentWindow;
    const isFromDoom = !!doomWin && event.source === doomWin;
    const isFromIronman = !!ironmanWin && event.source === ironmanWin;
    if (!isFromDoom && !isFromIronman) {
      return;
    }

    let data: {
      event?: string;
      info?: {
        playerState?: number;
        currentTime?: number;
        duration?: number;
      };
    };
    try {
      data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    } catch {
      return;
    }

    if (!data || !data.info) return;

    if (isFromDoom) this.doomListeningConfirmed = true;
    if (isFromIronman) this.ironmanListeningConfirmed = true;

    const { playerState, currentTime, duration } = data.info;

    if (isFromDoom && typeof duration === 'number' && duration > 10) {
      this.ytDuration = duration;
      if (this.audioPhase() === 'doom') {
        this.durationSec.set(duration);
      }
    } else if (isFromIronman && typeof duration === 'number' && duration > 10) {
      this.ironmanDuration = duration;
      if (this.audioPhase() === 'ironman') {
        this.durationSec.set(duration);
      }
    }

    if (isFromDoom && this.audioPhase() === 'doom') {
      if (typeof currentTime === 'number' && this.ytDuration > 0) {
        if (!this.isSeeking) {
          this.currentTimeSec.set(currentTime);
          this.songProgress.set(
            Math.min(100, Math.max(0, (currentTime / this.ytDuration) * 100))
          );
          this.syncVideoToYoutube(currentTime, this.ytDuration, playerState);
        }

        // Start blending into Iron Man / Back in Black at 2:40 (160s) of Track 1
        if (!this.isSeeking && currentTime >= 160) {
          this.songProgress.set(100);
          this.triggerIronManMode();
          return;
        }
      }

      if (playerState === 0) {
        this.triggerIronManMode();
      }
    } else if (isFromIronman && this.audioPhase() === 'ironman') {
      if (typeof currentTime === 'number' && this.ironmanDuration > 0 && !this.isSeeking) {
        this.currentTimeSec.set(currentTime);
        this.songProgress.set(
          Math.min(100, Math.max(0, (currentTime / this.ironmanDuration) * 100))
        );
      }

      // Sync Iron Man visual reveal to ~5.55s of AC/DC Back in Black (guitar riff drop!)
      if (
        this.phase() === 'doom' &&
        typeof currentTime === 'number' &&
        currentTime >= 5.55 &&
        currentTime < 15
      ) {
        this.revealIronManVisuals();
      }
    }
  };

  private readonly handleFirstInteraction = () => {
    const video = this.bgVideoRef?.nativeElement;
    if (video && video.paused && this.phase() === 'doom') {
      video.muted = true;
      video.play().catch(() => {});
    }
    this.sendYtCommand('playVideo');
    if (this.isMuted()) {
      this.sendYtCommand('mute');
    } else {
      this.sendYtCommand('unMute');
    }
    window.removeEventListener('pointerdown', this.handleFirstInteraction);
    window.removeEventListener('keydown', this.handleFirstInteraction);
  };

  // Secret keyboard shortcuts for previewing the transformation anytime:
  // Shift + I -> Transform to Iron Man | Shift + D -> Reset to Doctor Doom
  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.shiftKey && event.key.toLowerCase() === 'i') {
      this.triggerIronManMode();
    } else if (event.shiftKey && event.key.toLowerCase() === 'd') {
      this.resetToDoomMode();
    }
  };

  onBgVideoReady(event: Event) {
    const video = event.target as HTMLVideoElement;
    video.muted = true;
    video.defaultPlaybackRate = 1.0;
    video.playbackRate = 1.0;
    video.play().catch(() => {});
  }

  onYtFrameLoad() {
    this.startYtHandshake();
    if (this.isMuted()) {
      setTimeout(() => this.sendYtCommandToBoth('mute'), 250);
    }
  }

  ngAfterViewInit(): void {
    const video = this.bgVideoRef?.nativeElement;
    if (video) {
      video.muted = true;
      video.defaultPlaybackRate = 1.0;
      video.playbackRate = 1.0;
      video.play().catch(() => {});
    }
    this.initDustCanvas();
    this.startDustLoop();
    this.startYtHandshake();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('mousemove', this.handleMouseMove, { passive: true });
    window.addEventListener('mouseleave', this.handleMouseLeave);
    window.addEventListener('message', this.handleWindowMessage);
    window.addEventListener('pointerdown', this.handleFirstInteraction);
    window.addEventListener('keydown', this.handleFirstInteraction);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  formatTime(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds || 0));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  onSeekStart() {
    this.isSeeking = true;
  }

  onSeekInput(event: Event) {
    const target = event.target as HTMLInputElement;
    const sec = Number(target.value);
    const dur = this.durationSec() || 1;
    this.currentTimeSec.set(sec);
    this.songProgress.set(Math.min(100, Math.max(0, (sec / dur) * 100)));
  }

  onSeekCommit(event: Event) {
    const target = event.target as HTMLInputElement;
    const sec = Number(target.value);
    const dur = this.durationSec() || 1;
    this.currentTimeSec.set(sec);
    this.songProgress.set(Math.min(100, Math.max(0, (sec / dur) * 100)));

    if (this.audioPhase() === 'doom') {
      this.sendYtCommandTo(this.doomYtFrameRef, 'seekTo', [sec, true]);
      const video = this.bgVideoRef?.nativeElement;
      if (video && Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = Math.min((sec / this.ytDuration) * video.duration, video.duration - 0.05);
      }
    } else {
      this.sendYtCommandTo(this.ironmanYtFrameRef, 'seekTo', [sec, true]);
    }

    setTimeout(() => {
      this.isSeeking = false;
    }, 250);
  }

  toggleMute() {
    const nextMuted = !this.isMuted();
    this.isMuted.set(nextMuted);
    this.sendYtCommandToBoth(nextMuted ? 'mute' : 'unMute');
  }

  triggerIronManMode() {
    if (this.audioPhase() === 'ironman') return;
    // Smooth 4.5-second cinematic audio crossfade across the breach bridge
    this.audioPhase.set('ironman');
    this.currentTimeSec.set(0);
    this.durationSec.set(this.ironmanDuration);
    this.songProgress.set(0);

    this.sendYtCommandTo(this.ironmanYtFrameRef, 'seekTo', [0, true]);
    this.sendYtCommandTo(this.ironmanYtFrameRef, 'setVolume', [20]);
    this.sendYtCommandTo(this.ironmanYtFrameRef, this.isMuted() ? 'mute' : 'unMute');
    this.sendYtCommandTo(this.ironmanYtFrameRef, 'playVideo');

    if (this.crossfadeTimer) clearInterval(this.crossfadeTimer);
    const fadeDurationMs = 4500;
    const stepMs = 100;
    const totalSteps = fadeDurationMs / stepMs;
    let step = 0;

    this.crossfadeTimer = setInterval(() => {
      step++;
      const progress = Math.min(step / totalSteps, 1);
      // Smooth ease-out fade for Doom track (100 -> 0 over 4.5s)
      const doomVol = Math.round(100 * Math.pow(1 - progress, 1.6));
      // Smooth fade-in for AC/DC track (20 -> 100 over first 2.2s)
      const ironProgress = Math.min(progress * 2.0, 1);
      const ironVol = Math.round(20 + 80 * ironProgress);

      this.sendYtCommandTo(this.doomYtFrameRef, 'setVolume', [doomVol]);
      this.sendYtCommandTo(this.ironmanYtFrameRef, 'setVolume', [ironVol]);

      if (progress >= 1) {
        if (this.crossfadeTimer) {
          clearInterval(this.crossfadeTimer);
          this.crossfadeTimer = null;
        }
        this.sendYtCommandTo(this.doomYtFrameRef, 'pauseVideo');
      }
    }, stepMs);

    if (this.revealFallbackTimer) clearTimeout(this.revealFallbackTimer);
    this.revealFallbackTimer = setTimeout(() => {
      if (this.audioPhase() === 'ironman' && this.phase() === 'doom') {
        this.revealIronManVisuals();
      }
    }, 6500);
  }

  private revealIronManVisuals() {
    if (this.phase() === 'ironman') return;
    if (this.revealFallbackTimer) {
      clearTimeout(this.revealFallbackTimer);
      this.revealFallbackTimer = null;
    }
    if (this.crossfadeTimer) {
      clearInterval(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
    this.songProgress.set(100);
    this.isTransforming.set(true);
    this.phase.set('ironman');
    this.spawnTransformSupernova();
    document.title = 'STARK CALC // I AM IRON MAN';
    if (this.transformTimer) clearTimeout(this.transformTimer);
    this.transformTimer = setTimeout(() => {
      this.isTransforming.set(false);
    }, 950);
  }

  resetToDoomMode() {
    if (this.audioPhase() === 'doom' && this.phase() === 'doom') return;
    if (this.revealFallbackTimer) {
      clearTimeout(this.revealFallbackTimer);
      this.revealFallbackTimer = null;
    }
    if (this.crossfadeTimer) {
      clearInterval(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
    this.songProgress.set(0);
    this.currentTimeSec.set(0);
    this.durationSec.set(this.ytDuration);
    this.audioPhase.set('doom');
    this.phase.set('doom');
    this.isTransforming.set(false);
    document.title = 'DOOM CALC - Jirameth Juikumjorn';

    this.sendYtCommandTo(this.ironmanYtFrameRef, 'pauseVideo');
    this.sendYtCommandTo(this.doomYtFrameRef, 'seekTo', [0, true]);
    this.sendYtCommandTo(this.doomYtFrameRef, 'setVolume', [100]);
    this.sendYtCommandTo(this.doomYtFrameRef, this.isMuted() ? 'mute' : 'unMute');
    this.sendYtCommandTo(this.doomYtFrameRef, 'playVideo');

    setTimeout(() => {
      const video = this.bgVideoRef?.nativeElement;
      if (video) {
        video.currentTime = 0;
        video.muted = true;
        video.play().catch(() => {});
      }
    }, 50);
  }

  selectOperator(op: string) {
    this.operator = op;
  }

  calculate() {
    const a = Number(this.num1);
    const b = Number(this.num2);
    const op = this.operator.trim();
    let result: number | string;
    let isError = false;

    switch (op) {
      case '+':
        result = a + b;
        break;
      case '-':
        result = a - b;
        break;
      case '*':
        result = a * b;
        break;
      case '/':
        if (b !== 0) {
          result = a / b;
        } else {
          result = 'ERR: DIV BY 0';
          isError = true;
        }
        break;
      default:
        result = 'ERR: BAD OP';
        isError = true;
        break;
    }

    const id = this.nextId++;
    this.latestList.set([
      {
        id,
        num1: a,
        operator: op,
        num2: b,
        result,
        isError,
      },
    ]);

    if (this.phase() === 'ironman' && !isError) {
      this.repulsorPulse.set([id]);
    }

    if (isError || typeof result !== 'number' || !Number.isFinite(result)) {
      this.easterEgg.set(null);
      this.cancelCountUp();
      this.displayResult.set(String(result));
      return;
    }

    // Marvel Easter Egg Numbers
    if (result === 3000) {
      this.easterEgg.set('♥ I LOVE YOU 3000');
    } else if (result === 616) {
      this.easterEgg.set('✦ EARTH-616 DETECTED');
    } else if (result === 85) {
      this.easterEgg.set('⚡ MARK LXXXV READY');
    } else {
      this.easterEgg.set(null);
    }

    this.animateCountUp(this.lastNumericResult, result);
    this.lastNumericResult = result;
  }

  async copyResult(calc: Calculation) {
    if (calc.isError) return;
    try {
      await navigator.clipboard.writeText(String(calc.result));
      this.copiedVisible.set(true);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => {
        this.copiedVisible.set(false);
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  private syncVideoToYoutube(
    ytTime: number,
    ytDuration: number,
    playerState?: number
  ) {
    const video = this.bgVideoRef?.nativeElement;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return;
    }

    // Match exact ratio so video and song end together to the millisecond
    const idealRate = Math.min(
      Math.max(video.duration / ytDuration, 0.85),
      1.15
    );
    if (Math.abs(video.playbackRate - idealRate) > 0.01) {
      video.playbackRate = idealRate;
    }

    const targetTime = Math.min(
      (ytTime / ytDuration) * video.duration,
      video.duration - 0.05
    );
    if (Math.abs(video.currentTime - targetTime) > 0.45) {
      video.currentTime = targetTime;
    }

    if (playerState === 1 && video.paused) {
      video.muted = true;
      video.play().catch(() => {});
    }
  }

  private startYtHandshake() {
    if (this.ytHandshakeTimer) clearInterval(this.ytHandshakeTimer);
    let attempts = 0;
    this.ytHandshakeTimer = setInterval(() => {
      attempts++;
      const frames = [
        { ref: this.doomYtFrameRef, id: 1, done: this.doomListeningConfirmed },
        { ref: this.ironmanYtFrameRef, id: 2, done: this.ironmanListeningConfirmed },
      ];
      for (const f of frames) {
        if (f.done) continue;
        const win = f.ref?.nativeElement?.contentWindow;
        if (win) {
          win.postMessage(
            JSON.stringify({ event: 'listening', id: f.id, channel: 'widget' }),
            '*'
          );
          win.postMessage(
            JSON.stringify({
              event: 'command',
              func: 'addEventListener',
              args: ['onStateChange'],
            }),
            '*'
          );
        }
      }
      if (
        (this.doomListeningConfirmed && this.ironmanListeningConfirmed) ||
        attempts >= 25
      ) {
        if (this.ytHandshakeTimer) {
          clearInterval(this.ytHandshakeTimer);
          this.ytHandshakeTimer = null;
        }
      }
    }, 400);
  }

  private sendYtCommand(func: string, args: unknown[] = []) {
    const activeRef =
      this.audioPhase() === 'doom' ? this.doomYtFrameRef : this.ironmanYtFrameRef;
    this.sendYtCommandTo(activeRef, func, args);
  }

  private sendYtCommandToBoth(func: string, args: unknown[] = []) {
    this.sendYtCommandTo(this.doomYtFrameRef, func, args);
    this.sendYtCommandTo(this.ironmanYtFrameRef, func, args);
  }

  private sendYtCommandTo(
    ref: ElementRef<HTMLIFrameElement> | undefined,
    func: string,
    args: unknown[] = []
  ) {
    const win = ref?.nativeElement?.contentWindow;
    win?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  }

  private animateCountUp(from: number, to: number) {
    this.cancelCountUp();
    const duration = 320;
    const startTime = performance.now();
    const isInteger = Number.isInteger(to);

    const step = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = from + (to - from) * eased;

      if (progress < 1) {
        const displayNum = isInteger
          ? Math.round(current)
          : Number(current.toFixed(4));
        this.displayResult.set(this.formatNumber(displayNum));
        this.countFrameId = requestAnimationFrame(step);
      } else {
        this.displayResult.set(this.formatNumber(to));
        this.countFrameId = null;
      }
    };

    this.countFrameId = requestAnimationFrame(step);
  }

  private formatNumber(value: number): string {
    return value.toLocaleString('en-US', {
      maximumFractionDigits: 6,
    });
  }

  private cancelCountUp() {
    if (this.countFrameId !== null) {
      cancelAnimationFrame(this.countFrameId);
      this.countFrameId = null;
    }
  }

  private initDustCanvas() {
    const canvas = this.dustCanvasRef?.nativeElement;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    this.ctx = canvas.getContext('2d');
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const targetCount = 65;
    if (this.dust.length === 0) {
      for (let i = 0; i < targetCount; i++) {
        this.dust.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: 0.18 + Math.random() * 0.45,
          vy: -0.15 - Math.random() * 0.4,
          size: 1.5 + Math.random() * 2.5,
          alpha: 0.25 + Math.random() * 0.55,
          colorIndex: Math.floor(Math.random() * 4),
        });
      }
    }
  }

  private spawnTransformSupernova() {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const colors = ['#ffffff', '#b8f3ff', '#00d4ff', '#ffe08a', '#f8b84e'];

    for (let i = 0; i < 110; i++) {
      const angle = (Math.PI * 2 * i) / 110 + (Math.random() - 0.5) * 0.25;
      const speed = 6 + Math.random() * 18;
      this.burstSparks.push({
        x: cx,
        y: cy,
        prevX: cx,
        prevY: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.5 + Math.random() * 2.5,
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 1,
        decay: 0.014 + Math.random() * 0.016,
      });
    }
  }

  private startDustLoop() {
    const render = () => {
      if (!this.ctx) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.ctx.clearRect(0, 0, w, h);

      const isIronMan = this.phase() === 'ironman';
      const palette = isIronMan ? this.ironmanPalette : this.doomPalette;
      const glowColor = isIronMan ? '#00d4ff' : '#3ddc84';

      for (const p of this.dust) {
        const dx = p.x - this.mouseX;
        const dy = p.y - this.mouseY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0 && dist < 140) {
          const force = (140 - dist) / 140;
          p.x += (dx / dist) * force * 2.4;
          p.y += (dy / dist) * force * 2.4;
        }

        p.x += p.vx;
        p.y += p.vy;

        if (p.x > w + 10) p.x = -10;
        if (p.x < -10) p.x = w + 10;
        if (p.y < -10) p.y = h + 10;
        if (p.y > h + 10) p.y = -10;

        this.ctx.save();
        this.ctx.globalAlpha = p.alpha;
        this.ctx.fillStyle = palette[p.colorIndex];
        this.ctx.shadowColor = glowColor;
        this.ctx.shadowBlur = 8;
        this.ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
        this.ctx.restore();
      }

      // Render smooth radial light-streak sparks on transformation
      for (let i = this.burstSparks.length - 1; i >= 0; i--) {
        const s = this.burstSparks[i];
        s.prevX = s.x;
        s.prevY = s.y;
        s.x += s.vx;
        s.y += s.vy;
        s.vx *= 0.94;
        s.vy *= 0.94;
        s.alpha -= s.decay;

        if (s.alpha <= 0.01) {
          this.burstSparks.splice(i, 1);
          continue;
        }

        this.ctx.save();
        this.ctx.globalAlpha = Math.max(0, s.alpha);
        this.ctx.strokeStyle = s.color;
        this.ctx.lineWidth = s.size;
        this.ctx.lineCap = 'round';
        this.ctx.shadowColor = s.color;
        this.ctx.shadowBlur = 14;
        this.ctx.beginPath();
        this.ctx.moveTo(s.prevX, s.prevY);
        this.ctx.lineTo(s.x, s.y);
        this.ctx.stroke();
        this.ctx.restore();
      }

      this.dustLoopId = requestAnimationFrame(render);
    };

    this.dustLoopId = requestAnimationFrame(render);
  }

  ngOnDestroy(): void {
    this.cancelCountUp();
    if (this.dustLoopId !== null) cancelAnimationFrame(this.dustLoopId);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    if (this.transformTimer) clearTimeout(this.transformTimer);
    if (this.revealFallbackTimer) clearTimeout(this.revealFallbackTimer);
    if (this.crossfadeTimer) clearInterval(this.crossfadeTimer);
    if (this.ytHandshakeTimer) clearInterval(this.ytHandshakeTimer);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseleave', this.handleMouseLeave);
    window.removeEventListener('message', this.handleWindowMessage);
    window.removeEventListener('pointerdown', this.handleFirstInteraction);
    window.removeEventListener('keydown', this.handleFirstInteraction);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
