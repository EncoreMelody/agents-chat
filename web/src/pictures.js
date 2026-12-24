// Everything that blinks or moves for as long as somebody works is shown in few pictures per second. The
// browser would draw 60: measured on a laptop, that took half a processor core, and 10 take 3 to 13 percent of one.
// The movements themselves stay in style.css. Those that end by themselves are left alone.
export const PICTURES = 10; // per second

export function fewPictures() {
  setInterval(() => {
    if (document.hidden) return;
    for (const a of document.getAnimations()) {
      if (a.effect?.getTiming().iterations !== Infinity) continue;
      if (a.playState === "running") a.pause();
      a.currentTime = performance.now();
    }
  }, 1000 / PICTURES);
}
