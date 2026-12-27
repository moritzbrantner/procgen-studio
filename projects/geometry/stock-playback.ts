// Anchor each uninterrupted span once. Sampling never feeds a rounded value back into time.
export class Playhead {
  private seconds = 0;
  private started: number | undefined;
  private rate = 1;

  // A clip has a finite period. A wind field has only a repeating UI window.
  constructor(readonly duration?: number) {}

  get playing(): boolean {
    return this.started !== undefined;
  }

  at(now: number): number {
    if (this.started === undefined || now <= this.started) {
      return this.seconds;
    }
    const time = this.seconds + (now - this.started) * this.rate / 1000;
    if (this.duration === undefined) {
      return time;
    }
    const phase = time % this.duration;
    return phase < 0 ? phase + this.duration : phase;
  }

  play(now: number): void {
    this.started ??= now;
  }

  pause(now: number): void {
    this.seek(this.at(now));
  }

  seek(seconds: number): void {
    this.started = undefined;
    this.seconds = seconds;
  }

  changeRate(rate: number, now: number): void {
    if (this.playing) {
      this.seconds = this.at(now);
      this.started = now;
    }
    this.rate = rate;
  }
}

const windWindow = 10;
const step = 1 / 60;

// One transport lives for the selected asset, including while a replacement mesh loads.
export function playbackControls(panel: HTMLElement, sample: (time: number, duration?: number) => void, render: () => void) {
  const play = panel.querySelector<HTMLButtonElement>('.play')!;
  const slider = panel.querySelector<HTMLInputElement>('.position')!;
  const seconds = panel.querySelector<HTMLInputElement>('.time input')!;
  const limit = panel.querySelector('small')!;
  const speed = panel.querySelector<HTMLSelectElement>('.rate select')!;
  const reverse = panel.querySelector<HTMLInputElement>('.rate input')!;
  const end = panel.querySelector<HTMLButtonElement>('.end')!;
  let clock = new Playhead();
  let request: number | undefined;
  let windowStart = 0;

  function update(now: number) {
    const t = clock.at(now);
    // Keep the right endpoint accessible while dragging. Only the display window wraps.
    if (clock.duration === undefined && (clock.playing || t < windowStart || t > windowStart + windWindow)) {
      windowStart = Math.floor(t / windWindow) * windWindow;
    }
    slider.value = String(1000 * (t - windowStart) / (clock.duration ?? windWindow));
    seconds.value = String(clock.playing ? Number(t.toFixed(6)) : t);
    sample(t,clock.duration);
  }

  function draw(now: number) {
    update(now);
    render();
  }

  function tick(now: number) {
    draw(now);
    request = requestAnimationFrame(tick);
  }

  function pause() {
    if (request !== undefined) {
      cancelAnimationFrame(request);
      request = undefined;
    }
    clock.pause(performance.now());
    play.textContent = 'Play';
  }

  function seek(t: number) {
    pause();
    const duration = clock.duration;
    clock.seek(duration === undefined ? t : Math.min(duration, Math.max(0, t)));
    draw(performance.now());
  }

  function rate() {
    return Number(speed.value) * (reverse.checked ? -1 : 1);
  }

  function changeRate() {
    const now = performance.now();
    clock.changeRate(rate(), now);
    draw(now);
  }

  speed.onchange = changeRate;
  reverse.onchange = changeRate;
  play.onclick = () => {
    if (clock.playing) {
      pause();
      draw(performance.now());
    } else {
      clock.play(performance.now());
      play.textContent = 'Pause';
      request = requestAnimationFrame(tick);
    }
  };
  panel.querySelector<HTMLButtonElement>('.restart')!.onclick = () => seek(0);
  panel.querySelector<HTMLButtonElement>('.backward')!.onclick = () => seek(clock.at(performance.now()) - step);
  panel.querySelector<HTMLButtonElement>('.forward')!.onclick = () => seek(clock.at(performance.now()) + step);
  slider.oninput = () => seek(windowStart + slider.valueAsNumber / 1000 * (clock.duration ?? windWindow));

  seconds.onfocus = () => {
    if (clock.playing) {
      pause();
      draw(performance.now());
    }
  };
  seconds.onkeydown = event => {
    if (event.key === 'Escape') {
      seconds.value = String(clock.at(performance.now()));
      seconds.blur();
    } else if (event.key === 'Enter') {
      seconds.blur();
    }
  };
  seconds.onblur = () => {
    if (seconds.validity.valid) {
      seek(seconds.valueAsNumber);
    } else {
      seconds.value = String(clock.at(performance.now()));
    }
  };

  function visibility() {
    if (document.hidden && clock.playing) {
      pause();
      draw(performance.now());
    }
  }
  document.addEventListener('visibilitychange', visibility);

  return {
    select(duration?: number) {
      const now = performance.now();
      const playing = clock.playing;
      clock = new Playhead(duration);
      clock.changeRate(rate(), now);
      if (playing) {
        clock.play(now);
      }
      if (duration === undefined) {
        end.remove();
        limit.textContent = '10 s window';
      } else {
        end.onclick = () => seek(duration);
        seconds.min = '0';
        seconds.max = String(duration);
        limit.textContent = '/ ' + Number(duration.toFixed(6)) + ' s';
      }
      update(now);
    },
    seek,
    playing: () => clock.playing,
    currentTime: () => clock.at(performance.now()),
    freeze() {
      pause();
      update(performance.now());
    },
    dispose() {
      pause();
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
