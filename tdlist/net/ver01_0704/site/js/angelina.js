// ArkMates 1015_aglna2, original Move and Interact clips sampled into 8-column sheets.
(() => {
  const assets = new URL("../assets/angelina/", document.currentScript.src);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const frameSize = 192;
  const walkFrames = 24, walkDuration = 1000;
  const greetFrames = 72, greetDuration = 3833;
  const walk = new Image();
  const greet = new Image();
  const voice = new Audio();
  voice.preload = "none";
  voice.src = new URL("greet.mp3", assets);
  voice.volume = 0.65;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "angelina";
  button.setAttribute("aria-label", "和予愿安洁莉娜打招呼");
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = frameSize;
  const ctx = sprite.getContext("2d");
  const bubble = document.createElement("span");
  bubble.setAttribute("role", "status");
  button.append(sprite, bubble);

  let x, limit, speed;
  let direction = -1;
  let walkTime = 0;
  let greetingStart = null;
  let lastTick = 0;
  let animation;
  let lastImage, lastFrame;

  function resize() {
    const size = sprite.offsetWidth;
    limit = Math.max(0, document.documentElement.clientWidth - size);
    x = Math.min(x ?? limit * 0.96, limit);
    speed = size * 0.32;
    place();
  }

  function place() {
    button.style.transform = `translate3d(${x}px, 0, 0) scaleX(${direction})`;
    bubble.style.transform = `translateX(-50%) scaleX(${direction})`;
  }

  function draw(image, frame) {
    if (image === lastImage && frame === lastFrame) return;
    lastImage = image;
    lastFrame = frame;
    ctx.clearRect(0, 0, frameSize, frameSize);
    ctx.drawImage(image, frame % 8 * frameSize, Math.floor(frame / 8) * frameSize,
      frameSize, frameSize, 0, 0, frameSize, frameSize);
  }

  function tick(now) {
    // A frame timestamp can slightly precede a click in the same frame.
    const elapsed = Math.max(0, Math.min(64, now - lastTick));
    lastTick = now;
    if (greetingStart !== null) {
      const progress = Math.max(0, now - greetingStart) / greetDuration;
      if (progress < 1) {
        if (greet.naturalWidth && greet.complete) {
          draw(greet, reducedMotion.matches ? 63 : Math.floor(progress * greetFrames));
        }
        animation = requestAnimationFrame(tick);
        return;
      }
      bubble.textContent = "";
      greetingStart = null;
    }
    if (reducedMotion.matches) {
      draw(walk, 0);
      return;
    }

    walkTime = (walkTime + elapsed) % walkDuration;
    x = Math.max(0, Math.min(limit, x + direction * speed * elapsed / 1000));
    if (x === 0) direction = 1;
    else if (x === limit) direction = -1;
    place();
    draw(walk, Math.floor(walkTime * walkFrames / walkDuration));
    animation = requestAnimationFrame(tick);
  }

  function resume() {
    cancelAnimationFrame(animation);
    lastTick = performance.now();
    tick(lastTick);
  }

  button.addEventListener("pointerdown", (event) => button.setPointerCapture(event.pointerId));
  button.addEventListener("click", () => {
    if (greetingStart !== null) return;
    greetingStart = performance.now();
    bubble.textContent = "你好呀，博士！";
    voice.play().catch(() => {}); // The visual greeting also works with sound blocked.
    resume();
  });

  walk.onload = () => {
    if (!ctx || document.querySelector(".angelina")) return;
    document.body.append(button);
    window.addEventListener("resize", resize);
    reducedMotion.addEventListener("change", resume);
    resize();
    resume();
    greet.fetchPriority = "low";
    greet.src = new URL("greet.webp", assets);
  };
  walk.src = new URL("walk.webp", assets);
})();
