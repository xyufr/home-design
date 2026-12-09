import { describe, expect, it, vi } from 'vitest';
import { pauseR3fEvents } from './planeDrag';

describe('pauseR3fEvents', () => {
  it('ref-counts overlapping pauses and restores events only when all resume', () => {
    const setEvents = vi.fn();
    const resumeA = pauseR3fEvents(setEvents);
    expect(setEvents).toHaveBeenCalledTimes(1);
    expect(setEvents).toHaveBeenLastCalledWith({ enabled: false });

    const resumeB = pauseR3fEvents(setEvents);
    // Already paused -> no redundant call
    expect(setEvents).toHaveBeenCalledTimes(1);

    resumeA();
    // Calling resumeA twice is a no-op and must not underflow
    resumeA();
    expect(setEvents).toHaveBeenCalledTimes(1);

    resumeB();
    expect(setEvents).toHaveBeenCalledTimes(2);
    expect(setEvents).toHaveBeenLastCalledWith({ enabled: true });

    // Calling resumeB again is also a no-op
    resumeB();
    expect(setEvents).toHaveBeenCalledTimes(2);
  });
});
