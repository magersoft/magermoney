import { describe, expect, it } from 'vitest';
import { screenState, type ScreenSignals } from '../src/shared/query/screen-state.js';

/** Nothing arrived, nothing failed, nothing is on its way: the one state no screen used to name. */
const idle: ScreenSignals = {
  ready: false,
  failed: false,
  fetching: false,
  paused: false,
  error: 'none',
};

describe('screenState', () => {
  it('shows the screen once its data is there', () => {
    expect(screenState({ ...idle, ready: true })).toBe('ready');
  });

  /* A background refetch must not take a screen that has its numbers back to a skeleton. */
  it('keeps showing the data while it is being refreshed', () => {
    expect(screenState({ ...idle, ready: true, fetching: true })).toBe('ready');
  });

  it('waits while a request is still in flight', () => {
    expect(screenState({ ...idle, fetching: true })).toBe('loading');
  });

  /*
   * Offline with something else still in flight is not yet the end of the
   * road: that other request may be the one the screen is waiting for.
   */
  it('keeps waiting while one request is paused and another is still in flight', () => {
    expect(screenState({ ...idle, fetching: true, paused: true })).toBe('loading');
  });

  /*
   * The case the skeleton used to hide: a request with no cached answer made
   * after the connection dropped is paused, not failed — nothing is loading,
   * nothing has failed, and nothing will arrive until the connection does.
   */
  it('says the device is offline when a request with nothing cached is paused', () => {
    expect(screenState({ ...idle, paused: true })).toBe('offline');
  });

  /*
   * The other way a cold start offline ends: the query client starts out
   * believing it is online, so the retry goes out too and fails. A request
   * that never reached the API says nothing about the server.
   */
  it('says the device is offline when what the screen needs never reached the API', () => {
    expect(screenState({ ...idle, failed: true, error: 'network' })).toBe('offline');
  });

  it('says the numbers cannot be made when everything answered and they still are not there', () => {
    expect(screenState(idle)).toBe('missing');
  });

  it('reports a request the server refused', () => {
    expect(screenState({ ...idle, failed: true, error: 'server' })).toBe('failed');
  });

  /*
   * Home's rule, kept: its numbers are derived from every list at once, so a
   * list that failed makes them wrong even when the rest arrived.
   */
  it('puts a failure ahead of data that did arrive', () => {
    expect(screenState({ ...idle, ready: true, failed: true, error: 'server' })).toBe('failed');
  });

  it('puts a failure ahead of a request that is still in flight', () => {
    expect(screenState({ ...idle, failed: true, fetching: true, error: 'server' })).toBe('failed');
  });

  /*
   * A screen names the lists it is built from, not the ones under them — the
   * currency list behind the rates, say. When one of those failed, nothing
   * else is coming, and calling it "missing" would send the person to the
   * wrong fix.
   */
  describe('a request the screen does not name', () => {
    it('reports its failure once nothing else is on its way', () => {
      expect(screenState({ ...idle, error: 'server' })).toBe('failed');
    });

    it('says the device is offline when it never reached the API', () => {
      expect(screenState({ ...idle, error: 'network' })).toBe('offline');
    });

    it('does not cut short a screen that is still loading', () => {
      expect(screenState({ ...idle, fetching: true, error: 'server' })).toBe('loading');
    });

    it('does not take down a screen that has what it needs', () => {
      expect(screenState({ ...idle, ready: true, error: 'server' })).toBe('ready');
    });
  });
});
