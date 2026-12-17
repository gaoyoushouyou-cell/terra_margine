// Advance the calendar and the people together. Even a long absence can stop between
// any two steps without simulating tomorrow's daylight before tonight's homecoming.
export function runTime(world, clock, opts, seconds, step, deadline, signal) {
  let left = seconds;
  while (left > 1e-7 && performance.now() < deadline) {
    const toBoundary = opts.cycle ? clock.remaining(opts.dayLen) : Infinity;
    const max = clock.phase === 'night' && opts.cycle ? Infinity : step;
    const dt = Math.min(left, max, toBoundary);
    const { daylight, events } = clock.advance(dt, opts);
    if (!opts.cycle && events.length) world.wake();
    if (daylight > 0) world.step(daylight);
    for (const e of events) {
      if (e === 'dusk') world.dusk();
      else if (opts.cycle) world.wake();
      signal?.(e);
    }
    left -= dt;
  }
  return left < 1e-7 ? 0 : left;
}
