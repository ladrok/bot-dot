// Preloaded into scene.cjs's botdot server: its clock is the real one plus the milliseconds in the file SCENE_CLOCK
// names, so that the demo account can go through one day in a few seconds.
const fs = require('node:fs');
const Real = Date;
let offset = 0;
let readAt = 0;
const now = () => {
  const real = Real.now();
  if (real - readAt > 100) {
    readAt = real;
    offset = Number(fs.readFileSync(process.env.SCENE_CLOCK, 'utf8')) || 0;
  }
  return real + offset;
};
globalThis.Date = class Date extends Real {
  constructor(...args) { if (args.length) super(...args); else super(now()); }
  static now() { return now(); }
};
