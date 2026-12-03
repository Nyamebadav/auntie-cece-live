/** Deep violet / indigo / teal field with drifting specks. No blur filter. */

export function startNebula(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = 0;
  let height = 0;
  let stars = [];
  let last = 0;

  function blob(x, y, radius, color) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.max(40, Math.round((width * height) / 11000));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.35 + 0.25,
      speed: 6 + Math.random() * 16,
      alpha: 0.3 + Math.random() * 0.7,
      gold: Math.random() < 0.16,
      sway: Math.random() * Math.PI * 2
    }));
  }

  function frame(time) {
    const dt = last ? Math.min(0.05, (time - last) / 1000) : 0.016;
    last = time;
    const sky = ctx.createLinearGradient(0, 0, width, height);
    sky.addColorStop(0, "#1a0b2e");
    sky.addColorStop(0.42, "#120824");
    sky.addColorStop(1, "#071018");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    blob(width * 0.12, height * 0.28, width * 0.42, "rgba(104, 42, 168, 0.55)");
    blob(width * 0.28, height * 0.72, width * 0.36, "rgba(86, 28, 130, 0.38)");
    blob(width * 0.78, height * 0.18, width * 0.34, "rgba(18, 78, 120, 0.42)");
    blob(width * 0.9, height * 0.58, width * 0.4, "rgba(24, 168, 176, 0.30)");
    blob(width * 0.62, height * 0.84, width * 0.28, "rgba(64, 36, 140, 0.28)");

    for (const star of stars) {
      if (motion) {
        star.y -= star.speed * dt;
        star.x += Math.sin(time / 1800 + star.sway) * 0.08;
        if (star.y < -4) {
          star.y = height + 4;
          star.x = Math.random() * width;
        }
      }
      ctx.globalAlpha = star.alpha;
      ctx.fillStyle = star.gold ? "#f3d48a" : "#ffffff";
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (motion) requestAnimationFrame(frame);
  }

  resize();
  requestAnimationFrame(frame);
  window.addEventListener("resize", () => {
    resize();
    if (!motion) requestAnimationFrame(frame);
  });
}
